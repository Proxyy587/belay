// `belayd --hook <agent> <event>`: the `belay-hook` shim an agent's hook runs (ADR 0006, 0005).
// Reads the hook's JSON on stdin, forwards it as ONE newline-terminated line over Belay's 0600 hook socket, and prints
// the reply (if any) for the agent. Shape and rules follow Paradev's notify hook (MIT, third_party/paradev/):
//  - fail open: Belay not running, slow, or answering garbage means print nothing and exit 0 (no decision);
//  - the socket path is worked out at call time, never baked into the agent's settings;
//  - an event from a foreign harness is dropped (Cursor replays Claude's hooks; Codex run inside Claude's Bash tool).
// Belay talks over a Unix socket and gates on no environment variable, because these agents start in your own terminal.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultStateRoot, dialBun } from "../transport";

export const HOOK_AGENTS = ["claude", "codex"] as const;
export type HookAgentName = (typeof HOOK_AGENTS)[number];

/** Where Belay's hook socket lives by default. */
export function defaultHookSocket(home = homedir()): string {
  return join(defaultStateRoot(home), "agent-hooks.sock");
}

/** Sockets to try, in order, worked out now: an env override first (it can be stale after a restart), then the default. */
export function socketCandidates(env: Record<string, string | undefined>, home = homedir()): string[] {
  const out: string[] = [];
  for (const p of [env.BELAY_HOOK_SOCKET, defaultHookSocket(home)]) if (p && !out.includes(p)) out.push(p);
  return out;
}

/** True when this event belongs to another harness and must not be reported. */
export function foreignHarness(agent: string, env: Record<string, string | undefined>): boolean {
  // Belay's own chat sessions already report through the engine; the hooks must not add a second row for them.
  if (env.BELAY_MANAGED_SESSION === "1") return true;
  // A Belay launcher may name the agent it started; a different harness's config firing inside it is not that session.
  if (env.BELAY_AGENT && env.BELAY_AGENT !== agent) return true;
  // cursor-agent stamps these into its env and replays Claude's settings.json.
  if (agent === "claude" && (env.CURSOR_AGENT || env.CURSOR_CLI || env.CURSOR_VERSION)) return true;
  // Codex run from Claude Code's Bash tool is a child process of that session. UNVERIFIED that CLAUDECODE is set there.
  if (agent === "codex" && env.CLAUDECODE === "1") return true;
  return false;
}

export interface HookRun {
  agent: string;
  event: string;
  /** The hook's stdin, already read. */
  stdin: string;
  env: Record<string, string | undefined>;
  home?: string;
  /** Longest wait for the reply. Default: 4 s, or 650 s for a Claude permission question Belay may hold. */
  waitMs?: number;
}

/** Sends the event; returns what to print (empty = nothing). Never throws. */
export async function runHook(run: HookRun): Promise<string> {
  try {
    if (!(HOOK_AGENTS as readonly string[]).includes(run.agent) || !/^[A-Za-z_-]{1,64}$/.test(run.event)) return "";
    if (foreignHarness(run.agent, run.env)) return "";
    let payload: unknown;
    try { payload = JSON.parse(run.stdin); } catch { return ""; }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
    const line = JSON.stringify({
      v: 1, agent: run.agent, event: run.event,
      env: { termProgram: run.env.TERM_PROGRAM, bundleId: run.env.__CFBundleIdentifier },
      payload,
    }) + "\n"; // JSON.stringify never emits a raw newline, so this is exactly one line
    const holdable = run.agent === "claude" && run.event === "PermissionRequest";
    const wait = run.waitMs ?? (holdable ? 650_000 : 4_000);
    for (const path of socketCandidates(run.env, run.home)) {
      if (!existsSync(path)) continue; // cheap exit when Belay is not running
      const reply = await exchange(path, line, wait);
      if (reply === null) continue; // could not connect: try the next candidate
      const t = reply.trim();
      if (!t) return "";
      try { const j = JSON.parse(t); return j && typeof j === "object" ? t + "\n" : ""; } catch { return ""; }
    }
  } catch { /* fail open */ }
  return "";
}

/** One request, one reply. null: could not connect. "" : connected but nothing usable came back in time. */
function exchange(path: string, line: string, waitMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "", done = false, connected = false;
    const finish = (v: string | null) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => finish(connected ? "" : null), waitMs);
    dialBun(path, {
        // Newline framing: Bun closes the whole socket on a half-close, so we never half-close (A0 spike).
        open(s) { connected = true; s.write(line); },
        data(_s, chunk) { out += chunk.toString(); },
        close() { finish(connected ? out : null); },
        error() { finish(connected ? out : null); },
        connectError() { finish(null); },
    }).catch(() => finish(null));
  });
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  return Promise.race([Bun.stdin.text(), new Promise<string>((r) => setTimeout(() => r(""), 3000))]);
}

/** Entry for `belayd --hook <agent> <event> [json]`. Always exits 0. */
export async function hookMain(args: string[]): Promise<never> {
  const [agent = "", event = "", inline] = args;
  let stdin = await readStdin();
  if (!stdin.trim() && inline) stdin = inline; // Codex's legacy notify passes its JSON as an argument
  const out = await runHook({ agent, event, stdin, env: process.env });
  if (out) process.stdout.write(out);
  process.exit(0);
}
