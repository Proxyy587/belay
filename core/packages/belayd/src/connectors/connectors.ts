// Connectors: MCP servers the user adds (a command to run, or a URL), switched on per buddy. Belay stores the name and command in
// connectors.json and the environment (API keys and the like) in a separate 0600 file; env values are never returned, logged or put in
// an error. Nothing is installed or started by Belay on its own: a server starts when the user probes it or when an enabled buddy's
// agent session starts, and every tool call it offers is treated as outward and untrusted (see claude.ts and the manager).
import { SecretSlot, type SecretStore } from "../platform/secrets";
import { ConnectorAuth, type AuthFailure } from "./auth";
import type { OpenUrl } from "./oauth";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Connector, ConnectorTemplate, ProbeResult } from "@belay/protocol";
import { splitCommand } from "../agents/custom";
import { realSpawn, type Proc, type Spawn } from "../agents/process";
import { childPath } from "../engines/detect";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_CONNECTORS = 32;

interface Stored { id: string; name: string; transport: "stdio" | "http"; command: string[]; url: string | null; buddies: string[]; /** The server answered 401 with a sign-in challenge (or the catalog says it signs in): show Sign in, not a token field. */ signIn?: boolean }
/** What an agent session is given for one connector. `env` holds secrets: it goes only into the agent's own start-up config. */
export interface McpServerSpec { name: string; transport: "stdio" | "http"; command: string[]; url: string | null; env: Record<string, string> }

export const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

/** Well-known open-source MCP servers, as TEMPLATES ONLY: the user reads the command line, confirms it, and nothing is installed by Belay.
 * `verified` is false because none was run by us (UNVERIFIED): package names and arguments are from memory of each project's README. */
export const CATALOG: ConnectorTemplate[] = [
  { id: "filesystem", name: "Files", command: "npx -y @modelcontextprotocol/server-filesystem /path/to/folder", note: "Reads and writes inside the folders you list. UNVERIFIED: not run by Belay.", verified: false },
  { id: "fetch", name: "Fetch", command: "uvx mcp-server-fetch", note: "Fetches web pages for the agent. Its output is untrusted. UNVERIFIED: not run by Belay.", verified: false },
  { id: "memory", name: "Knowledge graph memory", command: "npx -y @modelcontextprotocol/server-memory", note: "A small memory store the agent can query. UNVERIFIED: not run by Belay.", verified: false },
  { id: "git", name: "Git", command: "uvx mcp-server-git --repository /path/to/repo", note: "Reads a repository's history and status. UNVERIFIED: not run by Belay.", verified: false },
  { id: "sqlite", name: "SQLite", command: "uvx mcp-server-sqlite --db-path /path/to/file.db", note: "Queries a local SQLite file. UNVERIFIED: not run by Belay.", verified: false },
];

/** Hosted MCP servers that sign you in through your browser (ADR 0053). One click adds the address and opens the sign-in page; nothing is
 * pasted. Addresses are from each service's public MCP documentation as remembered (UNVERIFIED, though Linear's was seen answering a 401
 * with a sign-in challenge). A server that does not accept Belay as an app says so after the click instead of pretending. */
export const REMOTE_CATALOG: ConnectorTemplate[] = [
  { id: "linear", name: "Linear", command: "", url: "https://mcp.linear.app/mcp", auth: "oauth", note: "Issues, projects and cycles. Signs in with your browser.", verified: false },
  { id: "notion", name: "Notion", command: "", url: "https://mcp.notion.com/mcp", auth: "oauth", note: "Search and edit pages and databases. Signs in with your browser.", verified: false },
  { id: "sentry", name: "Sentry", command: "", url: "https://mcp.sentry.dev/mcp", auth: "oauth", note: "Errors and releases. Signs in with your browser.", verified: false },
  { id: "stripe", name: "Stripe", command: "", url: "https://mcp.stripe.com", auth: "oauth", note: "Payments data. Every tool asks first. Signs in with your browser.", verified: false },
  { id: "asana", name: "Asana", command: "", url: "https://mcp.asana.com/v2/mcp", auth: "oauth", note: "Tasks and projects. Signs in with your browser.", verified: false },
  { id: "deepwiki", name: "DeepWiki", command: "", url: "https://mcp.deepwiki.com/mcp", auth: "none", note: "Questions about public GitHub repositories. No sign-in.", verified: false },
];
export const ALL_TEMPLATES = (): ConnectorTemplate[] => [...REMOTE_CATALOG, ...CATALOG];

export interface ConnectorDeps {
  file: string;
  /** Holds the environment values, mode 0600. */
  envFile: string;
  /** The OS keychain when there is one (T-15); otherwise envFile stays the home of the values. */
  secrets?: SecretStore | null;
  env: Record<string, string | undefined>;
  home: string;
  spawn?: Spawn;
  /** For URL connectors; tests pass a fake. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  probeDir: string;
  /** Sign-in: where the tokens live (0600 file, or the keychain through `secrets`), how the browser is opened, and what to do when a sign-in ends. */
  authFile?: string;
  open?: OpenUrl;
  authTimeoutMs?: number;
  now?: () => number;
  authChanged?: (id: string, failure: AuthFailure | null) => void;
}

export class Connectors {
  private list: Stored[] = [];
  private secrets: Record<string, Record<string, string>> = {};
  private slot: SecretSlot;
  readonly auth: ConnectorAuth;

  constructor(private d: ConnectorDeps) {
    this.list = readJson<Stored[]>(d.file, []).filter((c) => c && typeof c.id === "string" && Array.isArray(c.command)).slice(0, MAX_CONNECTORS);
    this.slot = new SecretSlot(d.secrets ?? null, "connectors-env", d.envFile);
    try { const t = this.slot.read(); if (t) this.secrets = JSON.parse(t); } catch { this.secrets = {}; }
    this.auth = new ConnectorAuth({
      file: d.authFile ?? `${d.envFile}.oauth`, secrets: d.secrets ?? null, fetch: d.fetch, open: d.open ?? (async () => false), now: d.now, timeoutMs: d.authTimeoutMs,
      urlOf: (id) => { const c = this.get(id); return c?.transport === "http" ? c.url : null; },
      changed: (id, f) => d.authChanged?.(id, f),
    });
  }

  private save() {
    mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
    atomic(this.d.file, JSON.stringify(this.list, null, 1), 0o600);
    this.slot.write(JSON.stringify(this.secrets));
  }

  /** The connectors as the shell may see them: the names of the environment variables, never their values. */
  view(): Connector[] {
    return this.list.map((c) => {
      const st = c.transport === "http" ? this.auth.state(c.id) : "none";
      const f = this.auth.failure(c.id);
      return { id: c.id, name: c.name, transport: c.transport, command: c.command, url: c.url, envKeys: Object.keys(this.secrets[c.id] ?? {}), buddies: c.buddies,
        auth: st === "none" && c.signIn ? "needs-signin" as const : st, account: this.auth.account(c.id), authError: f ? f.message : null, authErrorKind: f ? f.kind : null };
    });
  }

  get(id: string) { return this.list.find((c) => c.id === id); }

  add(name: string, command: string | undefined, url: string | undefined, env: Record<string, string> = {}, opts: { signIn?: boolean } = {}): Result<Connector> {
    const nm = name.trim();
    const slug = slugOf(nm);
    if (!slug) return { ok: false, why: "Give the connector a name." };
    if (this.list.length >= MAX_CONNECTORS) return { ok: false, why: `That is the most connectors (${MAX_CONNECTORS}).` };
    const id = `c-${slug}`;
    if (this.get(id) || slug === "belay") return { ok: false, why: `There is already a connector called ${slug}.` };
    const badEnv = Object.entries(env).find(([k, v]) => !(url?.trim() ? /^[A-Za-z0-9-]{1,64}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,63}$/).test(k) || /[\0\r\n]/.test(v));
    if (badEnv) return { ok: false, why: url?.trim() ? "Environment names for a URL are header names (letters, digits, hyphens), one NAME=value each." : "Environment names are letters, digits and underscores, such as API_KEY=value." };
    let parts: string[] = [], link: string | null = null;
    if (url?.trim()) {
      try {
        const u = new URL(url.trim());
        if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) return { ok: false, why: "A URL must be https (http only for this Mac)." };
        link = u.toString();
      } catch { return { ok: false, why: "That is not a URL." }; }
    } else {
      const p = splitCommand(command ?? "");
      if (!p.ok) return p;
      parts = p.value;
    }
    this.list.push({ id, name: nm.slice(0, 40), transport: link ? "http" : "stdio", command: parts, url: link, buddies: [], ...(link && opts.signIn ? { signIn: true } : {}) });
    if (Object.keys(env).length) this.secrets[id] = { ...env };
    try { this.save(); } catch {
      this.list = this.list.filter((c) => c.id !== id); delete this.secrets[id];
      return { ok: false, why: "Could not save the connector: the OS keychain is locked or refused, or the folder is not writable. Nothing was added." };
    }
    return { ok: true, value: this.view().find((c) => c.id === id)! };
  }

  setEnv(id: string, env: Record<string, string>): boolean {
    if (!this.get(id)) return false;
    if (Object.keys(env).length) this.secrets[id] = { ...env }; else delete this.secrets[id];
    this.save();
    return true;
  }

  /** One click from the catalog: adds the server (once) and opens the browser sign-in when it needs one. */
  connectTemplate(tid: string): Result<Connector> {
    const t = REMOTE_CATALOG.find((x) => x.id === tid);
    if (!t || !t.url) return { ok: false, why: "That is not a hosted server Belay knows." };
    const have = this.list.find((c) => c.url === t.url);
    const r = have ? { ok: true as const, value: this.view().find((c) => c.id === have.id)! } : this.add(t.name, undefined, t.url, {}, { signIn: t.auth === "oauth" });
    if (r.ok && t.auth === "oauth") this.signIn(r.value.id);
    return r;
  }

  /** Opens the browser sign-in for a URL connector. False when it is not one or a sign-in is already waiting. */
  signIn(id: string): boolean { const c = this.get(id); if (!c || c.transport !== "http") return false; if (!c.signIn) { c.signIn = true; try { this.save(); } catch { /* flag only */ } } return this.auth.begin(id); }
  cancelSignIn(id: string) { return this.auth.cancel(id); }
  async signOut(id: string) { await this.auth.signOut(id); }

  remove(id: string) {
    void this.auth.signOut(id); // the server is told to revoke; failing to reach it never keeps the connector
    this.list = this.list.filter((c) => c.id !== id);
    delete this.secrets[id];
    this.save();
  }

  enable(id: string, buddy: string, on: boolean): boolean {
    const c = this.get(id);
    if (!c) return false;
    c.buddies = on ? [...new Set([...c.buddies, buddy])] : c.buddies.filter((b) => b !== buddy);
    this.save();
    return true;
  }

  forgetBuddy(buddy: string) {
    for (const c of this.list) c.buddies = c.buddies.filter((b) => b !== buddy);
    this.save();
  }

  /** The servers one buddy's agent session is given besides Belay's own. */
  forBuddy(buddy: string): McpServerSpec[] {
    return this.list.filter((c) => c.buddies.includes(buddy)).map((c) => {
      const bearer = c.transport === "http" ? this.auth.bearer(c.id) : null;
      return { name: slugOf(c.name), transport: c.transport, command: c.command, url: c.url, env: { ...(this.secrets[c.id] ?? {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) } };
    });
  }

  /** Start the server (or call the URL), ask it who it is and which tools it has, and stop it. Never throws and never puts a secret in the answer. */
  async probe(id: string, timeoutMs = 10_000): Promise<ProbeResult> {
    const c = this.get(id);
    const bearer = c?.transport === "http" ? await this.auth.fresh(id) : null;
    const secrets = [...Object.values(this.secrets[id] ?? {}), ...(bearer ? [bearer] : [])].filter((v) => v.length >= 4);
    const clean = (t: string) => secrets.reduce((acc, v) => acc.split(v).join("[hidden]"), t);
    const fail = (error: string): ProbeResult => ({ id: id as ProbeResult["id"], ok: false, serverName: null, tools: [], error: clean(error), needsSignIn: false });
    if (!c) return fail("That connector is gone.");
    let r: Probed;
    if (c.transport === "http") {
      r = await probeHttp(c.url ?? "", { ...(this.secrets[id] ?? {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, this.d.fetch ?? ((u, i) => fetch(u, i)), timeoutMs);
      if (!r.ok && r.challenge && Object.keys(this.secrets[id] ?? {}).length === 0) {
        // A 401 with nothing of ours configured: this server signs in through the browser. Show Sign in, not a token field.
        this.auth.noteChallenge(id, r.challenge.www);
        if (!c.signIn) { c.signIn = true; try { this.save(); } catch { /* flag only */ } }
        return { id: c.id as ProbeResult["id"], ok: false, serverName: null, tools: [], error: bearer ? "The sign-in was not accepted. Sign in again." : "This server needs you to sign in.", needsSignIn: true };
      }
    } else {
      mkdirSync(this.d.probeDir, { recursive: true, mode: 0o700 });
      const env = { PATH: childPath(null, this.d.env, this.d.home), HOME: this.d.home, ...(this.secrets[id] ?? {}) };
      r = await probeStdio(c.command, env, this.d.probeDir, this.d.spawn ?? realSpawn, timeoutMs);
    }
    return r.ok ? { id: c.id as ProbeResult["id"], ok: true, serverName: r.serverName, tools: r.tools, error: null, needsSignIn: false } : fail(r.error);
  }
}

type Probed = { ok: true; serverName: string | null; tools: { name: string; description: string }[] } | { ok: false; error: string; /** Set when the server answered 401: its WWW-Authenticate header. */ challenge?: { www: string | null } };

const shapeTools = (raw: unknown) => (Array.isArray(raw) ? raw : []).slice(0, 300)
  .map((t: any) => ({ name: String(t?.name ?? "").slice(0, 200), description: String(t?.description ?? "").replace(/\s+/g, " ").slice(0, 600) }))
  .filter((t: { name: string }) => t.name);

/** The first JSON-RPC message with this id in a streamable-HTTP body: plain JSON, or a text/event-stream of `data:` lines. */
function rpcFrom(text: string, contentType: string, id: number): any {
  if (/event-stream/i.test(contentType)) {
    for (const block of text.split(/\n\n+/)) {
      const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      try { const m = JSON.parse(data); if (m && m.id === id) return m; } catch { /* not a message */ }
    }
    return null;
  }
  try { const m = JSON.parse(text); return Array.isArray(m) ? m.find((x) => x?.id === id) ?? null : m; } catch { return null; }
}

/** Talk MCP to a remote server over streamable HTTP: initialize, the initialized notification, tools/list. `headers` are the connector's environment. */
export async function probeHttp(url: string, headers: Record<string, string>, f: (url: string, init: RequestInit) => Promise<Response>, timeoutMs: number): Promise<Probed> {
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs);
  let session: string | null = null;
  let challenge: { www: string | null } | undefined;
  const post = async (body: object, id: number | null) => {
    const res = await f(url, { method: "POST", signal: ac.signal, redirect: "error", headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2024-11-05", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify(body) });
    if (res.status === 401) challenge = { www: res.headers.get("www-authenticate") };
    if (res.status === 401 || res.status === 403) throw new Error(`The server refused the credentials (${res.status}). Check the token under Environment.`);
    if (res.status === 404) throw new Error("Nothing answers at that address (404). Check the URL.");
    if (!res.ok) throw new Error(`The server answered ${res.status}.`);
    session = res.headers.get("mcp-session-id") ?? session;
    if (id === null) return null;
    const m = rpcFrom((await res.text()).slice(0, 2_000_000), res.headers.get("content-type") ?? "", id);
    if (!m) throw new Error("The server's answer was not an MCP message. Is this the MCP address?");
    if (m.error) throw new Error(String(m.error.message ?? "The server refused the request.").slice(0, 200));
    return m;
  };
  try {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "belay", version: "1" } } }, 1);
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }, null);
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, 2);
    const sn = init.result?.serverInfo?.name;
    return { ok: true, serverName: typeof sn === "string" ? sn.slice(0, 120) : null, tools: shapeTools(list.result?.tools) };
  } catch (e) {
    if (timedOut) return { ok: false, error: `It did not answer within ${Math.round(timeoutMs / 1000) || 1} seconds.` };
    const msg = e instanceof Error ? e.message : "";
    // A network failure has no useful sentence of its own; ours says what to check. Sentences thrown above are already plain.
    return { ok: false, error: /^(The server|Nothing answers|It did)/.test(msg) ? msg : "Could not reach it. Check the address and that the server is running.", ...(challenge ? { challenge } : {}) };
  } finally { clearTimeout(timer); }
}

/** Talk MCP to a stdio server: initialize, the initialized notification, tools/list. */
export async function probeStdio(command: string[], env: Record<string, string | undefined>, cwd: string, spawn: Spawn, timeoutMs: number):
  Promise<{ ok: true; serverName: string | null; tools: { name: string; description: string }[] } | { ok: false; error: string }> {
  let proc: Proc;
  try { proc = spawn(command, { cwd, env }); } catch (e) {
    const prog = String(command[0] ?? "").slice(0, 80), code = (e as { code?: string } | null)?.code;
    return { ok: false, error: code === "EACCES" ? `\`${prog}\` is not allowed to run. Check that it is executable.` : `\`${prog}\` was not found, so it could not be started. Install it, or give its full path.` };
  }
  const waiting = new Map<number, (m: any) => void>();
  let ended = false;
  void (async () => {
    try {
      for await (const line of proc.lines) {
        let m: any;
        try { m = JSON.parse(line); } catch { continue; }
        if (!m || typeof m !== "object") continue;
        // A message with a method is the server talking (a ping, a log notice), not an answer to us, even when its id matches one of ours.
        if (typeof m.method === "string") { if (m.id !== undefined) proc.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(m.method === "ping" ? { result: {} } : { error: { code: -32601, message: "not supported" } }) })); continue; }
        if (typeof m.id === "number") waiting.get(m.id)?.(m);
      }
    } catch { /* ended */ }
    ended = true;
    for (const w of waiting.values()) w({ error: { message: "The server stopped before it answered." } });
  })();
  const ask = (id: number, method: string, params: object) => new Promise<any>((resolve) => {
    waiting.set(id, resolve);
    proc.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("timeout")), timeoutMs); });
  try {
    const run = (async () => {
      const init = await ask(1, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "belay", version: "1" } });
      if (init.error) return { ok: false as const, error: String(init.error.message ?? "It did not accept initialize.").slice(0, 200) };
      proc.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
      const list = await ask(2, "tools/list", {});
      if (list.error) return { ok: false as const, error: String(list.error.message ?? "It did not list its tools.").slice(0, 200) };
      const tools = shapeTools(list.result?.tools);
      const sn = init.result?.serverInfo?.name;
      return { ok: true as const, serverName: typeof sn === "string" ? sn.slice(0, 120) : null, tools };
    })();
    return await Promise.race([run, timeout]);
  } catch {
    return { ok: false, error: ended ? "The server stopped before it answered." : `It did not answer within ${Math.round(timeoutMs / 1000)} seconds.` };
  } finally {
    if (timer) clearTimeout(timer);
    proc.kill();
  }
}

/** The `--mcp-config` JSON Claude Code takes, for Belay's own server and the connectors. */
export interface OwnMcp { name: string; command: string; args: string[]; env: Record<string, string> }

export function claudeMcpConfig(own: OwnMcp | null, servers: McpServerSpec[]): string {
  const mcpServers: Record<string, object> = {};
  if (own) mcpServers[own.name] = { command: own.command, args: own.args, env: own.env };
  for (const s of servers) {
    mcpServers[s.name] = s.transport === "http"
      ? { type: "http", url: s.url, ...(Object.keys(s.env).length ? { headers: s.env } : {}) }
      : { command: s.command[0], args: s.command.slice(1), env: s.env };
  }
  return JSON.stringify({ mcpServers });
}

/** The `config` of Codex's `thread/start`: the same shape as `[mcp_servers.<name>]` in its config.toml, as JSON. Belay's own tools and the
 * user's connectors are lent to this one thread and nothing is written to `~/.codex`. UNVERIFIED live (no Codex here): the nested shape
 * and the `http_headers` key follow Codex's documented config.toml; the first live run must confirm `thread/start` accepts them. */
export function codexMcpConfig(own: OwnMcp | null, servers: McpServerSpec[]): { mcp_servers: Record<string, object> } | null {
  const mcp_servers: Record<string, object> = {};
  if (own) mcp_servers[own.name] = { command: own.command, args: own.args, env: own.env };
  for (const s of servers) {
    mcp_servers[s.name] = s.transport === "http"
      ? { url: s.url, ...(Object.keys(s.env).length ? { http_headers: s.env } : {}) }
      : { command: s.command[0], args: s.command.slice(1), ...(Object.keys(s.env).length ? { env: s.env } : {}) };
  }
  return Object.keys(mcp_servers).length ? { mcp_servers } : null;
}

/** The `mcpServers` array of ACP's session/new. */
export function acpMcpServers(own: OwnMcp | null, servers: McpServerSpec[]): object[] {
  const pairs = (e: Record<string, string>) => Object.entries(e).map(([name, value]) => ({ name, value }));
  const out: object[] = [];
  if (own) out.push({ name: own.name, command: own.command, args: own.args, env: pairs(own.env) });
  for (const s of servers) out.push(s.transport === "http" ? { type: "http", name: s.name, url: s.url, headers: pairs(s.env) } : { name: s.name, command: s.command[0], args: s.command.slice(1), env: pairs(s.env) });
  return out;
}

function readJson<T>(file: string, fallback: T): T {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : fallback; } catch { return fallback; }
}
function atomic(file: string, text: string, mode: number) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, file);
  chmodSync(file, mode);
}
