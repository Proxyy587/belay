// The `belay` command (docs/cli.md). It speaks protocol v1 over belayd's 0600 Unix socket and nothing else: no files of the agents,
// no environment dumps, no message text echoed back. When Belay is not running it says so and exits; it never hangs or starts the app.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CoreReply } from "@belay/protocol";

export const EXIT = { ok: 0, error: 1, usage: 2, blocked: 3, timeout: 4, notRunning: 5, denied: 6 } as const;
export const VERSION = "0.1.0";

export interface Io { out(s: string): void; err(s: string): void; readStdin(): Promise<string>; env: Record<string, string | undefined> }

const HELP = `belay: drive Belay from a terminal or another agent

  belay status                              is Belay running, and how busy is it
  belay agents list                         agents on this Mac, and the sessions in them
  belay workspaces list [--archived]
  belay workspaces create <project> <title> [--base <branch>]
  belay workspaces archive <workspace> [--remove-worktree]
  belay send <workspace> <text | ->         message the workspace's agent ("-" reads stdin)
  belay wait <workspace> --until settled|blocked [--timeout <seconds>]
  belay mcp                                 serve these same commands to another agent over MCP (stdio)

Options: --json (machine output), --socket <path> (default: BELAY_SOCKET, else Belay's own socket), --agent <id> (send), --help, --version
A <workspace> is an id (ws-abc123) or an exact title. A <project> is an id, a name or a path.
Anything that changes something (create, archive, send) asks the person in the Belay app first. No answer is a no.
Exit codes: 0 ok or settled, 1 error, 2 bad use, 3 blocked (waiting for a person), 4 timeout, 5 Belay not running, 6 not allowed.
`;

const defaultSocket = (env: Record<string, string | undefined>) => env.BELAY_SOCKET || join(homedir(), "Library/Application Support/Belay/belayd.sock");

class Down extends Error {}
class Usage extends Error {}

/** One request, one answer (the reply that carries our id; pushes to other clients are ignored). */
async function call(socket: string, type: string, data: object, waitMs: number): Promise<{ type: string; [k: string]: unknown }> {
  if (!existsSync(socket)) throw new Down();
  const id = `cli-${process.pid}-${Date.now() % 1e6}`;
  return new Promise((resolve, reject) => {
    let buf = "";
    let finished = false;
    const done = (f: () => void, s?: { end(): void }) => { if (finished) return; finished = true; clearTimeout(timer); try { s?.end(); } catch { /* closing */ } f(); };
    const timer = setTimeout(() => done(() => reject(new Error("Belay did not answer in time"))), waitMs);
    Bun.connect({
      unix: socket,
      socket: {
        open(s) { s.write(JSON.stringify({ v: 1, id, type, data }) + "\n"); },
        data(s, chunk) {
          buf += chunk.toString();
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
            let m: any;
            try { m = JSON.parse(line); } catch { continue; }
            if (m?.id !== id) continue;
            const parsed = CoreReply.safeParse(m.data);
            done(() => (parsed.success ? resolve(parsed.data as any) : reject(new Error("unexpected reply from Belay"))), s);
          }
        },
        close() { done(() => reject(new Error("Belay closed the connection"))); },
        error(_s, e) { done(() => reject(e)); },
      },
    }).catch((e) => done(() => reject(/ENOENT|ECONNREFUSED|connect/i.test(String(e)) ? new Down() : e)));
  });
}

/** Take `--name value` and `--flag` out of args; what remains is positional. */
function parse(args: string[], valued: string[], bools: string[]) {
  const flags: Record<string, string | true> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--") { rest.push(...args.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const name = a.slice(2);
      if (valued.includes(name)) { const v = args[++i]; if (v === undefined) throw new Usage(`--${name} needs a value`); flags[name] = v; }
      else if (bools.includes(name)) flags[name] = true;
      else throw new Usage(`unknown option ${a}`);
    } else rest.push(a);
  }
  return { flags, rest };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export async function run(argv: string[], io: Io): Promise<number> {
  const json = argv.includes("--json");
  const fail = (code: number, message: string, kind: string): number => {
    if (json) io.out(JSON.stringify({ ok: false, error: { kind, message } }));
    else io.err(`belay: ${message}`);
    return code;
  };
  try {
    if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) { io.out(HELP.trimEnd()); return EXIT.ok; }
    if (argv.includes("--version")) { io.out(json ? JSON.stringify({ version: VERSION, protocol: 1 }) : `belay ${VERSION} (protocol 1)`); return EXIT.ok; }
    const { flags, rest } = parse(argv, ["socket", "base", "until", "timeout", "agent"], ["json", "archived", "remove-worktree"]);
    const socket = typeof flags.socket === "string" ? flags.socket : defaultSocket(io.env);
    const [cmd, sub, ...more] = rest;
    const usage = () => fail(EXIT.usage, "unknown or incomplete command. belay --help lists them.", "usage");
    const show = (human: string[], data: object) => io.out(json ? JSON.stringify({ ok: true, ...data }) : human.join("\n"));
    const refusal = (m: any) => fail(m.code === "denied" ? EXIT.denied : m.code === "missing" || m.code === "invalid" ? EXIT.usage : EXIT.error, m.why, m.code);
    const row = (w: any) => `${w.id}  ${w.state.padEnd(7)}  ${w.title}  (${w.project}, ${w.branch})${w.archived ? "  archived" : ""}${w.waiting ? `\n         waiting: ${w.waiting}` : ""}`;

    if (cmd === "status" && !sub) {
      const m: any = await call(socket, "cli.status", {}, 10_000);
      show([`Belay is running (protocol ${m.protocol}).`, `${plural(m.projects, "project")}, ${plural(m.workspaces, "open workspace")}: ${m.working} working, ${m.blocked} waiting for a person. Up to ${m.maxRunning} at once.`],
        { running: true, protocol: m.protocol, projects: m.projects, workspaces: m.workspaces, working: m.working, blocked: m.blocked, maxRunning: m.maxRunning });
      return EXIT.ok;
    }
    if (cmd === "agents" && sub === "list") {
      const m: any = await call(socket, "cli.agents", {}, 15_000);
      const lines = [...m.agents.map((a: any) => `${a.id.padEnd(12)} ${a.installed ? `installed${a.version ? ` ${a.version}` : ""}, ${a.auth}` : "not installed"}`)];
      if (m.sessions.length) lines.push("", "Sessions:", ...m.sessions.map((x: any) => `${x.workspaceId}  ${x.state.padEnd(7)}  ${x.engine ?? "-"}  ${x.title}${x.waiting ? `  (waiting: ${x.waiting})` : ""}`));
      show(lines, { agents: m.agents, sessions: m.sessions });
      return EXIT.ok;
    }
    if (cmd === "workspaces" && sub === "list" && !more.length) {
      const m: any = await call(socket, "cli.workspaces", { archived: flags.archived === true }, 10_000);
      show(m.workspaces.length ? m.workspaces.map(row) : ["No workspaces. Start one: belay workspaces create <project> <title>"], { workspaces: m.workspaces });
      return EXIT.ok;
    }
    if (cmd === "workspaces" && sub === "create" && more.length === 2) {
      const m: any = await call(socket, "cli.workspace.create", { project: more[0], title: more[1], ...(typeof flags.base === "string" ? { base: flags.base } : {}) }, 11 * 60_000);
      if (m.type === "cli.refused") return refusal(m);
      show([`Started ${m.workspace.id} on branch ${m.workspace.branch}.`], { workspace: m.workspace });
      return EXIT.ok;
    }
    if (cmd === "send" && sub && more.length) {
      const text = more.length === 1 && more[0] === "-" ? (await io.readStdin()).trim() : more.join(" ");
      if (!text) return fail(EXIT.usage, "nothing to send", "usage");
      const m: any = await call(socket, "cli.send", { workspace: sub, text, ...(typeof flags.agent === "string" ? { agent: flags.agent } : {}) }, 11 * 60_000);
      if (m.type === "cli.refused") return refusal(m);
      show([`Sent to ${m.workspaceId}. It is ${m.state}. belay wait ${m.workspaceId} --until settled to join it.`], { workspaceId: m.workspaceId, state: m.state });
      return EXIT.ok;
    }
    if (cmd === "wait" && sub && !more.length) {
      const until = flags.until;
      if (until !== "settled" && until !== "blocked") return fail(EXIT.usage, "wait needs --until settled or --until blocked", "usage");
      const secs = flags.timeout === undefined ? 600 : Number(flags.timeout);
      if (!Number.isFinite(secs) || secs < 1 || secs > 86_400) return fail(EXIT.usage, "--timeout is a number of seconds, 1 to 86400", "usage");
      const m: any = await call(socket, "cli.wait", { workspace: sub, until, timeoutSeconds: secs }, secs * 1000 + 20_000);
      if (m.type === "cli.refused") return refusal(m);
      const head = m.outcome === "settled" ? `${m.workspaceId} settled: its turn is finished.` : m.outcome === "blocked" ? `${m.workspaceId} is blocked, waiting for a person: ${m.waiting ?? "a question"}.` : `${m.workspaceId} is still ${m.state} after ${secs}s.`;
      show([head, `${plural(m.changed, "file")} changed.`], { workspaceId: m.workspaceId, outcome: m.outcome, state: m.state, waiting: m.waiting, changed: m.changed, until });
      return m.outcome === "settled" ? EXIT.ok : m.outcome === "blocked" ? EXIT.blocked : EXIT.timeout;
    }
    if (cmd === "workspaces" && sub === "archive" && more.length === 1) {
      const m: any = await call(socket, "cli.workspace.archive", { workspace: more[0], removeWorktree: flags["remove-worktree"] === true }, 11 * 60_000);
      if (m.type === "cli.refused") return refusal(m);
      show([`Archived ${m.workspace.id}.`], { workspace: m.workspace });
      return EXIT.ok;
    }
    return usage();
  } catch (e) {
    if (e instanceof Usage) return fail(EXIT.usage, e.message, "usage");
    if (e instanceof Down) return fail(EXIT.notRunning, "Belay is not running. Open the Belay app, then try again.", "not-running");
    const msg = e instanceof Error ? e.message : String(e);
    return fail(/did not answer/.test(msg) ? EXIT.timeout : EXIT.error, msg, "error");
  }
}
