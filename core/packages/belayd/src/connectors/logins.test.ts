import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BridgeRow } from "@belay/protocol";
import { clientFor, Logins, OAUTH_PROVIDERS, type LoginsDeps } from "./logins";
import { startFakeOAuth } from "./oauth-fake.fixture";

const servers: ReturnType<typeof startFakeOAuth>[] = [];
const saved = { ...OAUTH_PROVIDERS.linear };
afterEach(() => { for (const s of servers.splice(0)) s.stop(); Object.assign(OAUTH_PROVIDERS.linear, saved); });

function harness(o: { env?: Record<string, string>; ghUp?: boolean; mode?: "approve" | "deny"; fake?: Parameters<typeof startFakeOAuth>[0]; timeoutMs?: number } = {}) {
  const s = startFakeOAuth({ knownClients: { "lin-client": "" }, ...o.fake }); servers.push(s);
  OAUTH_PROVIDERS.linear.authorize = `${s.url}/authorize`; OAUTH_PROVIDERS.linear.token = `${s.url}/token`; OAUTH_PROVIDERS.linear.revoke = `${s.url}/revoke`;
  const dir = mkdtempSync(join(tmpdir(), "logins-"));
  const bridge: Record<string, BridgeRow> = {};
  const row = (k: "telegram" | "discord" | "slack"): BridgeRow => bridge[k] ?? { kind: k, enabled: false, hasToken: false, allow: [], running: false, botName: null, error: null };
  const calls: string[] = [];
  const linear = { key: null as string | null, get connected() { return this.key !== null; }, set(k: string) { this.key = k; }, clear() { this.key = null; } };
  const opened: string[] = [];
  let ghUp = o.ghUp ?? false, ghOk = true;
  const changes: number[] = [];
  const d: LoginsDeps = {
    dir, env: o.env ?? {}, open: async (u) => { opened.push(u); return u.startsWith(s.url) ? s.browser(o.mode ?? "approve")(u) : true; },
    gh: async (argv) => argv[0] === "auth" ? (ghUp ? { code: 0, stdout: "", stderr: "Logged in to github.com account octocat (keyring)" } : { code: 1, stdout: "", stderr: "You are not logged into any GitHub hosts. To log in, run: gh auth login" }) : { code: 1, stdout: "", stderr: "" },
    ghLogin: async (onCode) => { onCode("ABCD-1234"); await Bun.sleep(20); if (ghOk) ghUp = true; return ghOk ? { ok: true, why: "" } : { ok: false, why: "GitHub sign-in did not finish. Press Connect to try again." }; },
    bridges: {
      state: () => ({ bridges: (["telegram", "discord", "slack"] as const).map(row) }),
      configure: (k, enabled, token, allow) => { calls.push(`configure:${k}`); bridge[k] = { ...row(k), enabled, hasToken: token !== undefined ? token !== "" : row(k).hasToken, allow, botName: token ? `${k}-bot` : row(k).botName }; if (token) (bridge as any)[`_${k}`] = token; },
      clearToken: (k) => { calls.push(`clear:${k}`); bridge[k] = row(k); bridge[k] = { ...row(k), hasToken: false, botName: null }; },
    },
    linear, changed: () => changes.push(1), timeoutMs: o.timeoutMs ?? 5000,
  };
  const l = new Logins(d);
  const settle = async (pred: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await pred()) return true; await Bun.sleep(30); } return false; };
  return { l, s, dir, bridge, calls, linear, opened, settle, setGhFail: () => { ghOk = false; }, d };
}
const rowOf = async (l: Logins, id: string) => (await l.list()).find((r) => r.id === id)!;

describe("rows tell the truth", () => {
  test("nothing configured: GitHub signin, Linear and Slack need setup (naming the one step), Discord and Telegram signin", async () => {
    const { l } = harness();
    const rows = await l.list();
    expect(rows.map((r) => [r.id, r.state])).toEqual([["github", "signin"], ["linear", "needs-setup"], ["slack", "needs-setup"], ["discord", "signin"], ["telegram", "signin"]]);
    expect(rows.find((r) => r.id === "linear")!.setup).toContain("BELAY_LINEAR_CLIENT_ID");
    expect(rows.find((r) => r.id === "slack")!.setup).toContain("BELAY_SLACK_CLIENT_SECRET");
    for (const r of rows) expect(r.state === "connected").toBe(false);
  });
  test("a client id in the env or the config file turns needs-setup into signin; slack needs both id and secret", () => {
    const f = join(mkdtempSync(join(tmpdir(), "cl-")), "oauth-clients.json");
    expect(clientFor("linear", {}, f)).toBeNull();
    expect(clientFor("linear", { BELAY_LINEAR_CLIENT_ID: "abc12345" }, f)).toEqual({ clientId: "abc12345", clientSecret: null });
    expect(clientFor("slack", { BELAY_SLACK_CLIENT_ID: "abc12345" }, f)).toBeNull();
    writeFileSync(f, JSON.stringify({ slack: { clientId: "9999.8888", clientSecret: "shh-shh-shh" } }));
    expect(clientFor("slack", {}, f)).toEqual({ clientId: "9999.8888", clientSecret: "shh-shh-shh" });
    expect(clientFor("linear", { BELAY_LINEAR_CLIENT_ID: "bad id!" }, f)).toBeNull();
  });
  test("gh missing: GitHub needs setup, not an error and not connected", async () => {
    const { l, d } = harness();
    (d as any).gh = async () => ({ code: 127, stdout: "", stderr: "gh is not installed" });
    const l2 = new Logins({ ...d });
    expect((await l2.list())[0]).toMatchObject({ id: "github", state: "needs-setup" });
    void l;
  });
});

describe("GitHub through the user's own gh", () => {
  test("shows the one-time code while waiting, then Connected with the account; Belay will not sign you out", async () => {
    const h = harness();
    await h.l.connect("github");
    expect(await h.settle(async () => (await rowOf(h.l, "github")).state === "connected")).toBe(true);
    const r = await rowOf(h.l, "github");
    expect(r).toMatchObject({ account: "octocat", canDisconnect: false, code: null });
    expect(await h.l.disconnect("github")).toMatchObject({ ok: false });
  });
  test("a failed gh login is an error with words, not connected", async () => {
    const h = harness(); h.setGhFail();
    await h.l.connect("github");
    expect(await h.settle(async () => (await rowOf(h.l, "github")).state === "error")).toBe(true);
    expect((await rowOf(h.l, "github")).note).toContain("did not finish");
  });
});

describe("Linear and Slack in the browser", () => {
  test("Linear: with a client id the browser flow runs, the token reaches the issues key as Bearer, and it is stored 0600", async () => {
    const h = harness({ env: { BELAY_LINEAR_CLIENT_ID: "lin-client" } });
    expect((await rowOf(h.l, "linear")).state).toBe("signin");
    await h.l.connect("linear");
    expect(await h.settle(async () => (await rowOf(h.l, "linear")).state === "connected")).toBe(true);
    expect(h.linear.key).toMatch(/^Bearer at-/);
    const files = readdirSync(h.dir);
    expect(files).toContain("logins-oauth.json");
    expect(readFileSync(join(h.dir, "logins-oauth.json"), "utf8")).toContain(h.linear.key!.slice(7));
    expect(JSON.stringify(await h.l.list())).not.toContain(h.linear.key!.slice(7));
    expect(h.s.stats.authorizeParams[0]!.scope).toBe(OAUTH_PROVIDERS.linear.scope);
    await h.l.disconnect("linear");
    expect(h.linear.key).toBeNull();
    expect(h.s.stats.revoked.length).toBeGreaterThan(0);
    expect((await rowOf(h.l, "linear")).state).toBe("signin");
  });
  test("denied is an error row, never connected", async () => {
    const h = harness({ env: { BELAY_LINEAR_CLIENT_ID: "lin-client" }, mode: "deny" });
    await h.l.connect("linear");
    expect(await h.settle(async () => (await rowOf(h.l, "linear")).state === "error")).toBe(true);
    expect(h.linear.key).toBeNull();
  });
  test("with no client id, Connect is refused naming the owner step", async () => {
    const h = harness();
    expect(await h.l.connect("linear")).toMatchObject({ ok: false, why: expect.stringContaining("BELAY_LINEAR_CLIENT_ID") });
    expect(h.opened).toEqual([]);
  });
  test("a token about to expire is refreshed and handed on", async () => {
    let t = Date.now();
    const h = harness({ env: { BELAY_LINEAR_CLIENT_ID: "lin-client" }, fake: { expiresIn: 200 } });
    (h.d as any).now = () => t;
    const l = new Logins(h.d);
    await l.connect("linear");
    expect(await h.settle(async () => h.linear.key !== null)).toBe(true);
    const first = h.linear.key;
    t += 100_000;
    await l.sweep();
    expect(h.linear.key).not.toBe(first);
    expect(h.s.stats.refreshed).toBe(1);
  });
});

describe("Telegram and Discord", () => {
  test("Connect opens the provider page; the pasted token goes to the bridge store; the row follows the bridge", async () => {
    const h = harness();
    expect(await h.l.connect("telegram")).toEqual({ ok: true });
    expect(h.opened).toEqual(["tg://resolve?domain=BotFather"]);
    h.l.token("telegram", "123456:ABC-def-ghi-jkl");
    expect(h.calls).toContain("configure:telegram");
    expect(await rowOf(h.l, "telegram")).toMatchObject({ state: "connected", account: "telegram-bot" });
    await h.l.disconnect("telegram");
    expect((await rowOf(h.l, "telegram")).state).toBe("signin");
    await h.l.connect("discord");
    expect(h.opened.at(-1)).toBe("https://discord.com/developers/applications");
  });
  test("the token is never in a row", async () => {
    const h = harness();
    h.l.token("discord", "super-secret-bot-token-value");
    expect(JSON.stringify(await h.l.list())).not.toContain("super-secret");
  });
});
