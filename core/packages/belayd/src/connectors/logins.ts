// Provider logins (ADR 0053): one Connect button per service Belay already talks to. Each row is truthful: `connected` only after the
// provider confirmed it, `needs-setup` when a one-time owner step is missing (and which one), never a faked state.
//   GitHub    your own `gh auth login --web` (the engine already uses your gh); Belay shows the one-time code, reads no token.
//   Linear    OAuth in the browser with a client id from the config slot (env or oauth-clients.json); none configured: needs-setup.
//   Slack     OAuth in the browser with a client id and secret from the same slot; the bot token goes to the Slack bridge's private store.
//   Discord   no public flow without an app Belay's owner registers: the developer page opens, you paste the bot token you make there.
//   Telegram  `tg://resolve?domain=BotFather` opens; you paste the bot token BotFather gives you.
// Tokens live only in the secret store (keychain or a 0600 file), never in a reply, log or database.
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "bun";
import { join } from "node:path";
import type { BridgeRow, LoginId, LoginRow } from "@belay/protocol";
import { searchDirs } from "../engines/detect";
import { osId } from "../platform";
import { binaryNames } from "../platform/binaries";
import { SecretSlot, type SecretStore } from "../platform/secrets";
import type { Run } from "../workspaces/git";
import { OAuthError, refresh as refreshGrant, revoke as revokeGrant, signInWithClient, type Fetch, type Grant, type OpenUrl } from "./oauth";

interface Provider { name: string; authorize: string; token: string; revoke?: string; scope: string; needsSecret: boolean; step: string }
/** Where each OAuth provider's endpoints are. UNVERIFIED live: they follow each provider's public OAuth documentation. */
export const OAUTH_PROVIDERS: Record<"linear" | "slack", Provider> = {
  linear: { name: "Linear", authorize: "https://linear.app/oauth/authorize", token: "https://api.linear.app/oauth/token", revoke: "https://api.linear.app/oauth/revoke", scope: "read,issues:create,comments:create", needsSecret: false,
    step: "Register an OAuth app at linear.app/settings/api (redirect http://127.0.0.1) and put its client id in BELAY_LINEAR_CLIENT_ID, or in oauth-clients.json in Belay's folder." },
  slack: { name: "Slack", authorize: "https://slack.com/oauth/v2/authorize", token: "https://slack.com/api/oauth.v2.access", scope: "chat:write,im:write,im:history,reactions:read,reactions:write", needsSecret: true,
    step: "Create a Slack app at api.slack.com/apps (redirect http://127.0.0.1), then put its client id and secret in BELAY_SLACK_CLIENT_ID and BELAY_SLACK_CLIENT_SECRET, or in oauth-clients.json in Belay's folder." },
};
/** The owner fills these in once so every install can sign in with no setup. Empty until the owner registers the apps. */
export const BUNDLED_CLIENTS: Partial<Record<"linear" | "slack", { clientId: string; clientSecret?: string }>> = {};

export interface ClientSlot { clientId: string; clientSecret: string | null }
export function clientFor(id: "linear" | "slack", env: Record<string, string | undefined>, file: string): ClientSlot | null {
  const up = id.toUpperCase();
  let fileCfg: any = null;
  try { fileCfg = existsSync(file) ? JSON.parse(readFileSync(file, "utf8"))?.[id] : null; } catch { fileCfg = null; }
  const clientId = String(env[`BELAY_${up}_CLIENT_ID`] ?? fileCfg?.clientId ?? BUNDLED_CLIENTS[id]?.clientId ?? "").trim();
  const clientSecret = String(env[`BELAY_${up}_CLIENT_SECRET`] ?? fileCfg?.clientSecret ?? BUNDLED_CLIENTS[id]?.clientSecret ?? "").trim() || null;
  if (!clientId || !/^[\w.~-]{4,200}$/.test(clientId)) return null;
  if (OAUTH_PROVIDERS[id].needsSecret && !clientSecret) return null;
  return { clientId, clientSecret };
}

/** Runs `gh auth login --web` and reports the one-time code. Injected by tests. `onCode` gets the code as soon as gh prints it. */
export type GhLogin = (onCode: (code: string) => void) => Promise<{ ok: boolean; why: string }>;
export function realGhLogin(env: Record<string, string | undefined>, home: string, dirs?: string[], timeoutMs = 5 * 60_000): GhLogin {
  return async (onCode) => {
    const bin = (dirs ?? searchDirs(env, home)).flatMap((d) => binaryNames(osId(), "gh").map((f) => join(d, f))).find((p) => existsSync(p));
    if (!bin) return { ok: false, why: "The GitHub command line (gh) is not installed. Install it from cli.github.com, then press Connect again." };
    const p = spawn([bin, "auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"], { stdout: "pipe", stderr: "pipe", stdin: "pipe", env: { ...env, GH_PROMPT_DISABLED: "", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" } });
    const timer = setTimeout(() => p.kill(), timeoutMs);
    let seen = false;
    const scan = async (s: ReadableStream<Uint8Array>) => {
      let buf = "";
      for await (const chunk of s as unknown as AsyncIterable<Uint8Array>) {
        buf += new TextDecoder().decode(chunk);
        const m = !seen ? /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(buf) : null;
        if (m) { seen = true; onCode(m[1]!.toUpperCase()); try { p.stdin.write("\n"); p.stdin.flush(); } catch { /* gh does not read it */ } }
        buf = buf.slice(-300);
      }
    };
    try {
      await Promise.all([scan(p.stdout), scan(p.stderr)]);
      const code = await p.exited;
      return code === 0 ? { ok: true, why: "" } : { ok: false, why: "GitHub sign-in did not finish. Press Connect to try again." };
    } catch { return { ok: false, why: "GitHub sign-in could not be started." }; } finally { clearTimeout(timer); }
  };
}

export interface LoginsDeps {
  dir: string;
  env: Record<string, string | undefined>;
  secrets?: SecretStore | null;
  fetch?: Fetch;
  open: OpenUrl;
  gh: Run;
  ghLogin: GhLogin;
  /** The chat bridges: Discord, Telegram and Slack tokens end up here, in their own private store. */
  bridges: { state(): { bridges: BridgeRow[] }; configure(kind: "telegram" | "discord" | "slack", enabled: boolean, token: string | undefined, allow: string[]): void; clearToken(kind: "telegram" | "discord" | "slack"): void };
  linear: { connected: boolean; set(key: string): void; clear(): void };
  changed: () => void;
  now?: () => number;
  timeoutMs?: number;
}


export class Logins {
  private grants: Record<string, Grant> = {};
  private slot: SecretSlot;
  private signing = new Map<string, () => void>();
  private errors = new Map<string, string>();
  private ghCode: string | null = null;
  private ghAccount: string | null = null;
  private ghChecked = false;
  private ghUp = false;
  private gotAccount: Record<string, string> = {};
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private d: LoginsDeps) {
    this.slot = new SecretSlot(d.secrets ?? null, "logins-oauth", join(d.dir, "logins-oauth.json"));
    try { const t = this.slot.read(); if (t) this.grants = JSON.parse(t); } catch { this.grants = {}; }
  }
  private f(): Fetch { return this.d.fetch ?? ((u, i) => fetch(u, i)); }
  private now() { return (this.d.now ?? Date.now)(); }
  private save() { this.slot.write(JSON.stringify(this.grants)); }
  private clientFile() { return join(this.d.dir, "oauth-clients.json"); }

  startTimer(everyMs = 60_000) { if (!this.timer) { this.timer = setInterval(() => { void this.sweep(); }, everyMs); (this.timer as { unref?: () => void }).unref?.(); } }
  stopTimer() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  /** Renews provider tokens that run out within five minutes, and passes the new one on to where it is used. */
  async sweep(): Promise<void> {
    for (const [id, g] of Object.entries(this.grants)) {
      if (g.expiresAt === null || g.expiresAt - 5 * 60_000 > this.now()) continue;
      try { this.grants[id] = await refreshGrant(g, this.f(), () => this.now()); this.save(); this.deliver(id as "linear" | "slack", this.grants[id]!); this.errors.delete(id); }
      catch (e) { if (e instanceof OAuthError && e.kind === "expired") { delete this.grants[id]; this.errors.set(id, "The sign-in ran out. Connect again."); try { this.save(); } catch { /* kept */ } this.d.changed(); } }
    }
  }

  /** Hands a token to the code that uses it. Linear: the issues key (OAuth tokens are sent as Bearer). Slack: the bridge's token. */
  private deliver(id: "linear" | "slack", g: Grant) {
    if (id === "linear") this.d.linear.set(`Bearer ${g.accessToken}`);
    else { const row = this.d.bridges.state().bridges.find((b) => b.kind === "slack"); this.d.bridges.configure("slack", row?.enabled ?? false, g.accessToken, row?.allow ?? []); }
  }

  async list(): Promise<LoginRow[]> {
    if (!this.ghChecked || !this.signing.has("github")) await this.checkGh();
    return (["github", "linear", "slack", "discord", "telegram"] as LoginId[]).map((id) => this.row(id));
  }

  private async checkGh() {
    const r = await this.d.gh(["auth", "status"], this.d.dir);
    this.ghChecked = true; this.ghUp = r.code === 0;
    this.ghAccount = r.code === 0 ? (/account\s+([A-Za-z0-9-]+)/.exec(r.stdout + r.stderr)?.[1] ?? null) : null;
    this.ghMissing = r.code === 127;
  }
  private ghMissing = false;

  private row(id: LoginId): LoginRow {
    const base = { id, account: null as string | null, note: null as string | null, setup: null as string | null, code: null as string | null, canDisconnect: true };
    const err = this.errors.get(id) ?? null;
    const signing = this.signing.has(id);
    const bridge = (k: "telegram" | "discord" | "slack") => this.d.bridges.state().bridges.find((b) => b.kind === k);
    switch (id) {
      case "github": {
        const r: LoginRow = { ...base, name: "GitHub", how: "cli", state: "signin", canDisconnect: false, code: signing ? this.ghCode : null };
        if (this.ghUp) return { ...r, state: "connected", account: this.ghAccount, note: "Uses your own gh sign-in. To sign out, run gh auth logout in a terminal." };
        if (signing) return { ...r, state: "signing-in", note: this.ghCode ? "Enter this code on the GitHub page that opened." : "Waiting for GitHub to give a code." };
        if (this.ghMissing) return { ...r, state: "needs-setup", setup: "Install the GitHub command line (gh) from cli.github.com." };
        return { ...r, state: err ? "error" : "signin", note: err };
      }
      case "linear": case "slack": {
        const p = OAUTH_PROVIDERS[id], r: LoginRow = { ...base, name: p.name, how: "browser", state: "signin" };
        const connected = id === "linear" ? this.d.linear.connected : !!bridge("slack")?.hasToken;
        if (signing) return { ...r, state: "signing-in", note: "Finish signing in in your browser." };
        if (connected) { const b = bridge("slack"); return { ...r, state: err ? "error" : "connected", account: this.gotAccount[id] ?? (id === "slack" ? b?.botName ?? null : null), note: err ?? (id === "linear" && !this.grants.linear ? "Connected with a personal API key (Settings, Issues)." : null) }; }
        if (!clientFor(id, this.d.env, this.clientFile())) return { ...r, state: "needs-setup", setup: p.step };
        return { ...r, state: err ? "error" : "signin", note: err };
      }
      case "discord": case "telegram": {
        const b = bridge(id);
        const r: LoginRow = { ...base, name: id === "discord" ? "Discord" : "Telegram", how: "token", state: "signin" };
        if (b?.hasToken) return { ...r, state: b.error ? "error" : "connected", account: b.botName, note: b.error ?? null };
        return { ...r, state: err ? "error" : "signin", note: err ?? (id === "telegram" ? "Opens BotFather. Send /newbot there, then paste the token it gives you." : "Opens the Discord developer page. Make a bot there, then paste its token.") };
      }
    }
  }

  /** Press Connect. Returns at once; the result arrives through `changed`. */
  async connect(id: LoginId): Promise<{ ok: true } | { ok: false; why: string }> {
    if (this.signing.has(id)) return { ok: true };
    this.errors.delete(id);
    if (id === "github") {
      this.ghCode = null; this.signing.set(id, () => {});
      void this.d.ghLogin((c) => { this.ghCode = c; this.d.changed(); }).then(async (r) => {
        this.signing.delete(id); this.ghCode = null;
        await this.checkGh();
        if (!r.ok && !this.ghUp) this.errors.set(id, r.why);
        this.d.changed();
      });
      this.d.changed();
      return { ok: true };
    }
    if (id === "discord" || id === "telegram") {
      const ok = await this.d.open(id === "telegram" ? "tg://resolve?domain=BotFather" : "https://discord.com/developers/applications");
      return ok ? { ok: true } : { ok: false, why: id === "telegram" ? "Could not open Telegram. Open @BotFather in Telegram yourself, send /newbot, then paste the token." : "Could not open your browser. Open discord.com/developers/applications yourself." };
    }
    const c = clientFor(id, this.d.env, this.clientFile());
    if (!c) return { ok: false, why: OAUTH_PROVIDERS[id].step };
    const p = OAUTH_PROVIDERS[id];
    let cancel: () => void = () => {};
    this.signing.set(id, () => cancel());
    void (async () => {
      try {
        const g = await signInWithClient({ fetch: this.f(), open: this.d.open, authorizeEndpoint: p.authorize, tokenEndpoint: p.token, ...(p.revoke ? { revocationEndpoint: p.revoke } : {}), clientId: c.clientId, clientSecret: c.clientSecret, scope: p.scope, timeoutMs: this.d.timeoutMs, now: () => this.now(), onCancel: (x) => { cancel = x; } });
        this.grants[id] = g;
        try { this.save(); } catch { delete this.grants[id]; throw new OAuthError("server", "The OS keychain refused to keep the sign-in. Nothing was saved."); }
        this.deliver(id, g);
        if (g.account) this.gotAccount[id] = g.account;
      } catch (e) { this.errors.set(id, e instanceof OAuthError ? e.message : "Sign-in failed."); }
      this.signing.delete(id);
      this.d.changed();
    })();
    this.d.changed();
    return { ok: true };
  }

  /** Pasted bot token (Discord, Telegram). Stored through the bridge's own private store. */
  token(id: "discord" | "telegram", token: string) {
    const row = this.d.bridges.state().bridges.find((b) => b.kind === id);
    this.d.bridges.configure(id, row?.enabled ?? false, token.trim(), row?.allow ?? []);
    this.errors.delete(id);
    this.d.changed();
  }

  async disconnect(id: LoginId): Promise<{ ok: true } | { ok: false; why: string }> {
    if (id === "github") return { ok: false, why: "GitHub uses your own gh sign-in. Run gh auth logout in a terminal to sign out." };
    this.signing.get(id)?.();
    const g = this.grants[id];
    if (g) { delete this.grants[id]; try { this.save(); } catch { /* kept */ } await revokeGrant(g, this.f()); }
    delete this.gotAccount[id];
    if (id === "linear") this.d.linear.clear(); else this.d.bridges.clearToken(id);
    this.errors.delete(id);
    this.d.changed();
    return { ok: true };
  }
}
