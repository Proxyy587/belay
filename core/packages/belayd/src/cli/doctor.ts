// `belay doctor`: why is Belay not working? It looks at the three things that usually break (the agents and providers, the ports and
// socket, the saved data) and for each problem says the command that fixes it. It works when Belay is not running, reads nothing of
// the agents' own files (it asks each CLI for its own status, ADR 0025) and never prints a secret.
import { existsSync, readdirSync, readFileSync, statSync, accessSync, constants } from "node:fs";
import { connect } from "node:net";
import { basename, join } from "node:path";
import { detectAll, type Deps } from "../engines/detect";
import { pickStore, serviceFor, type SecretStore } from "../platform/secrets";

export type Level = "ok" | "warn" | "fail";
export interface Check { group: "agents" | "providers" | "ports" | "data"; level: Level; what: string; fix?: string }

export interface DoctorEnv {
  deps: Deps;
  /** belayd's socket and the folder it keeps its data in. */
  socket: string;
  stateDir: string;
  /** The app's own data folder; any other state folder has its own keychain service. */
  defaultStateDir: string;
  /** Is anything listening on host:port. */
  tcpOpen(host: string, port: number): Promise<boolean>;
  /** Does belayd answer on the socket. */
  belayAnswers(socket: string): Promise<boolean>;
  fetch?: (url: string, init: { signal: AbortSignal }) => Promise<Response>;
  secrets?: SecretStore | null;
  env: Record<string, string | undefined>;
}

const readJson = (f: string): { ok: true; value: any } | { ok: false; why: string } | null => {
  if (!existsSync(f)) return null;
  try { return { ok: true, value: JSON.parse(readFileSync(f, "utf8")) }; } catch (e) { return { ok: false, why: (e as Error).message.slice(0, 100) }; }
};

export async function doctor(e: DoctorEnv): Promise<Check[]> {
  const out: Check[] = [];
  const add = (c: Check) => { out.push(c); };

  // 1. Agents.
  const found = await detectAll(e.deps);
  if (!found.some((s) => s.installed)) add({ group: "agents", level: "fail", what: "no coding agent is installed", fix: "npm install -g @anthropic-ai/claude-code   (or: npm install -g @openai/codex)" });
  for (const s of found) {
    // Only Claude Code and Codex are worth a warning when missing; other agents are listed only if they are there.
    if (!s.installed && s.id !== "claude" && s.id !== "codex") continue;
    if (!s.installed) { add({ group: "agents", level: "warn", what: `${s.name} is not installed (optional)`, fix: s.id === "claude" ? "npm install -g @anthropic-ai/claude-code" : s.id === "codex" ? "npm install -g @openai/codex" : `install ${s.name} and make sure it is on your PATH` }); continue; }
    if (s.auth === "signed-out") add({ group: "agents", level: "fail", what: `${s.name} is installed but signed out`, fix: `run ${basename(s.path ?? s.id)} in a terminal and sign in (Belay never touches your login)` });
    else if (s.auth === "unknown") add({ group: "agents", level: "warn", what: `${s.name} ${s.version ?? ""} is installed; its sign-in could not be checked`, fix: `run ${basename(s.path ?? s.id)} once in a terminal to see if it asks you to sign in` });
    else add({ group: "agents", level: "ok", what: `${s.name} ${(s.version ?? "").replace(/\s*\(.*\)$/, "")} is installed and signed in${s.plan ? ` (${s.plan})` : ""}`.replace(/\s+/g, " ") });
  }

  // 2. Providers (endpoints you added: Ollama, LM Studio, custom).
  const pj = readJson(join(e.stateDir, "providers.json"));
  if (pj && pj.ok && Array.isArray(pj.value) && pj.value.length) {
    const f = e.fetch ?? ((url, init) => fetch(url, init));
    for (const p of pj.value as { name?: string; baseUrl?: string; id?: string }[]) {
      if (!p || typeof p.baseUrl !== "string") continue;
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 3000);
      try {
        const r = await f(`${p.baseUrl}/models`, { signal: ac.signal });
        if (r.status === 401 || r.status === 403) add({ group: "providers", level: "fail", what: `${p.name} (${p.baseUrl}) refused the key`, fix: "open Belay, Settings, Providers, remove it and add it again with a current key" });
        else if (!r.ok) add({ group: "providers", level: "fail", what: `${p.name} (${p.baseUrl}) answered ${r.status}`, fix: "check the address ends in /v1 and the server is healthy" });
        else add({ group: "providers", level: "ok", what: `${p.name} answers at ${p.baseUrl}` });
      } catch {
        const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(p.baseUrl);
        add({ group: "providers", level: "fail", what: `${p.name}: nothing answered at ${p.baseUrl}`, fix: /11434/.test(p.baseUrl) ? "start it: ollama serve" : local ? "start that server (LM Studio: Developer tab, Start Server)" : "check your network and the address" });
      } finally { clearTimeout(t); }
    }
  } else if (pj && !pj.ok) add({ group: "providers", level: "fail", what: `providers.json is damaged (${pj.why})`, fix: `move ${join(e.stateDir, "providers.json")} aside and add your providers again` });
  else add({ group: "providers", level: "ok", what: "no extra providers added (Claude Code and Codex use their own sign-in)" });

  // 3. Ports and socket.
  const running = await e.belayAnswers(e.socket);
  if (running) add({ group: "ports", level: "ok", what: `Belay answers on ${e.socket}` });
  else if (existsSync(e.socket)) add({ group: "ports", level: "fail", what: `a socket file exists at ${e.socket} but Belay does not answer (left by a crash)`, fix: `open the Belay app (it clears it), or: rm "${e.socket}"` });
  else add({ group: "ports", level: "warn", what: "Belay is not running", fix: "open the Belay app, or for a headless Mac: belay service install --yes" });
  const rj = readJson(join(e.stateDir, "remote.json"));
  const remote = rj && rj.ok && rj.value && typeof rj.value === "object" ? { enabled: !!rj.value.enabled, host: String(rj.value.host ?? "127.0.0.1"), port: Number(rj.value.port ?? 7878) } : null;
  if (remote?.enabled && Number.isInteger(remote.port)) {
    const open = await e.tcpOpen(remote.host === "0.0.0.0" ? "127.0.0.1" : remote.host, remote.port);
    if (open && running) add({ group: "ports", level: "ok", what: `phone access is listening on ${remote.host}:${remote.port}` });
    else if (open) add({ group: "ports", level: "fail", what: `port ${remote.port} (phone access) is taken by another program`, fix: `find it: lsof -nP -iTCP:${remote.port} -sTCP:LISTEN   then stop it, or pick another port in Settings, Remote` });
    else if (running) add({ group: "ports", level: "fail", what: `phone access is on but nothing listens on ${remote.host}:${remote.port}`, fix: "turn phone access off and on again in Settings, Remote; the app shows the reason" });
  } else add({ group: "ports", level: "ok", what: "phone access is off (no network port in use)" });

  // 4. Saved data and secrets.
  if (!existsSync(e.stateDir)) add({ group: "data", level: running ? "fail" : "warn", what: `no data folder yet at ${e.stateDir}`, fix: "it is created the first time Belay runs" });
  else {
    try { accessSync(e.stateDir, constants.W_OK); add({ group: "data", level: "ok", what: `data folder ${e.stateDir} is writable` }); }
    catch { add({ group: "data", level: "fail", what: `data folder ${e.stateDir} is not writable`, fix: `chmod u+rwx "${e.stateDir}"` }); }
    let names: string[] = [];
    try { names = readdirSync(e.stateDir).filter((n) => n.endsWith(".json")); } catch { /* reported above */ }
    const bad: string[] = [];
    for (const n of names) { const r = readJson(join(e.stateDir, n)); if (r && !r.ok) bad.push(n); }
    if (bad.length) add({ group: "data", level: "fail", what: `unreadable data file${bad.length > 1 ? "s" : ""}: ${bad.join(", ")}`, fix: `quit Belay, then move ${bad.length > 1 ? "them" : "it"} aside (mv "${join(e.stateDir, bad[0]!)}" "${join(e.stateDir, bad[0]!)}.bad"); Belay starts that part fresh. Backups: Settings, Backup` });
    else add({ group: "data", level: "ok", what: `${names.length} data file${names.length === 1 ? "" : "s"} read cleanly` });
    const stale = (() => { try { return readdirSync(e.stateDir).filter((n) => n.endsWith(".tmp") && Date.now() - statSync(join(e.stateDir, n)).mtimeMs > 3600_000); } catch { return []; } })();
    if (stale.length) add({ group: "data", level: "warn", what: `${stale.length} leftover temporary file${stale.length === 1 ? "" : "s"} from an interrupted save`, fix: `rm ${stale.map((n) => `"${join(e.stateDir, n)}"`).join(" ")}` });
    // Secrets: where do they live?
    const plain = ["providers-keys.json", "connectors-env.json", "vault.key"].filter((n) => existsSync(join(e.stateDir, n)));
    const store = e.secrets === undefined ? pickStore({ service: e.stateDir === e.defaultStateDir ? "Belay" : serviceFor(e.stateDir, ""), env: e.env }) : e.secrets;
    if (!store) add({ group: "data", level: plain.length ? "warn" : "ok", what: `secrets are kept in private files (0600) here: this system has no keychain Belay can use${plain.length ? `: ${plain.join(", ")}` : ""}`, ...(e.env.BELAY_SECRETS === "file" ? { fix: "BELAY_SECRETS=file is set; unset it to use the keychain" } : process.platform === "linux" ? { fix: "install a Secret Service client: sudo apt install libsecret-tools (needs GNOME Keyring or KWallet running)" } : {}) });
    else if (plain.length) add({ group: "data", level: "warn", what: `secrets still in files (${plain.join(", ")}) although a keychain is available`, fix: "restart Belay: it moves them into the keychain and deletes the files, after checking each copy" });
    else add({ group: "data", level: "ok", what: `secrets are kept in the system keychain (${store.kind.replace(/-/g, " ")}), not in files` });
  }
  return out;
}

export function render(checks: Check[]): { text: string[]; failed: number; warned: number } {
  const titles = { agents: "Agents", providers: "Providers", ports: "Ports", data: "Saved data" } as const;
  const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" } as const;
  const text: string[] = [];
  for (const g of ["agents", "providers", "ports", "data"] as const) {
    const rows = checks.filter((c) => c.group === g);
    if (!rows.length) continue;
    text.push(titles[g]);
    for (const c of rows) { text.push(`  ${mark[c.level]}  ${c.what}`); if (c.fix) text.push(`        fix: ${c.fix}`); }
    text.push("");
  }
  const failed = checks.filter((c) => c.level === "fail").length, warned = checks.filter((c) => c.level === "warn").length;
  text.push(failed ? `${failed} problem${failed === 1 ? "" : "s"} to fix${warned ? `, ${warned} to look at` : ""}.` : warned ? `Nothing is broken. ${warned} thing${warned === 1 ? "" : "s"} to look at.` : "Everything checks out.");
  return { text, failed, warned };
}

export const realTcpOpen = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = connect({ host, port });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(1500, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });

export const realBelayAnswers = (socket: string): Promise<boolean> =>
  new Promise((resolve) => {
    if (!existsSync(socket)) return resolve(false);
    const s = connect({ path: socket });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(1500, () => done(false));
    s.once("connect", () => done(true));
    s.once("error", () => done(false));
  });
