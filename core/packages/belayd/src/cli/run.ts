// The `belay` command (docs/cli.md). It speaks protocol v1 over belayd's 0600 Unix socket and nothing else: no files of the agents,
// no environment dumps, no message text echoed back. When Belay is not running it says so and exits; it never hangs or starts the app.
import { existsSync, readFileSync } from "node:fs";
import { defaultStateRoot, dialBun } from "../transport";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { CoreReply, CliScriptName } from "@belay/protocol";
import { completion, schema } from "./commands";
import { launchdService, type ServiceEnv } from "../platform/darwin/launchd";
import { createPlatform, osId, pathsFor, type BackgroundService } from "../platform";
import { doctor, realBelayAnswers, realTcpOpen, render, type DoctorEnv } from "./doctor";
import { realDeps } from "../engines/detect";

export const EXIT = { ok: 0, error: 1, usage: 2, blocked: 3, timeout: 4, notRunning: 5, denied: 6 } as const;
export const VERSION = "0.1.0";

export interface Io { out(s: string): void; err(s: string): void; readStdin(): Promise<string>; env: Record<string, string | undefined>; /** launchd pieces, injected by tests */ service?: ServiceEnv; /** a background service, injected by tests on any OS */ background?: BackgroundService; /** pieces of `belay doctor`, injected by tests */ doctor?: Partial<DoctorEnv> }

const HELP = `belay: drive Belay from a terminal or another agent

  belay status                              is Belay running, and how busy is it
  belay agents list                         agents on this Mac, and the sessions in them
  belay workspaces list [--archived]
  belay workspaces create <project> <title> [--base <branch>]
  belay workspaces archive <workspace> [--remove-worktree]
  belay send <workspace> <text | ->         message the workspace's agent ("-" reads stdin)
  belay wait <workspace> --until settled|blocked [--timeout <seconds>]
  belay replies <workspace> [--last <n>]    the agent's last reply text (the one command that prints agent words)
  belay terminals list <workspace>
  belay terminals read <workspace> <terminal> [--lines <n>]
  belay terminals send <workspace> <terminal> <text> [--no-enter]
  belay ports <workspace>                   dev servers the workspace has running
  belay scripts run <workspace> setup|run|teardown
  belay workflow run <file> [--format json|markdown]   run a multi-step workflow file (steps survive a restart)
  belay workflow list | status <run> | cancel <run>
  belay orchestrate spawn <buddy> <prompt | -> [--level ask|edits|full]   start a buddy worker; prints its run id
  belay orchestrate wait <run...> [--timeout <seconds>]    hold until every run ends (never answers a card)
  belay orchestrate result <run>            a worker's output (the other command that prints agent words)
  belay service install [--yes] [--listen host:port] | uninstall | status    keep belayd --headless running (launchd)
  belay doctor                              check agents, providers, ports and saved data; says how to fix each problem
  belay pack import <file> [--yes]          install a team from one Markdown file (without --yes: only shows what it would add)
  belay pack export <file> [buddy...] [--name <team>]    write buddies, or the whole crew, to a team file (no secrets, no paths)
  belay completion zsh|bash|fish            print a completion script
  belay schema                              every command as JSON
  belay mcp                                 serve these same commands to another agent over MCP (stdio)

Options: --json (machine output), --socket <path> (default: BELAY_SOCKET, else Belay's own socket), --agent <id> (send), --help, --version
A <workspace> is an id (ws-abc123) or an exact title. A <project> is an id, a name or a path.
Anything that changes something (create, archive, send, terminals send, scripts run, workflow run, orchestrate spawn) asks the person in the Belay app first. No answer is a no.
Exit codes: 0 ok or settled, 1 error, 2 bad use, 3 blocked (waiting for a person), 4 timeout, 5 Belay not running, 6 not allowed.
`;

const defaultSocket = (env: Record<string, string | undefined>) => {
  if (env.BELAY_SOCKET) return env.BELAY_SOCKET;
  const paths = pathsFor(osId(), homedir(), process.env);
  const app = paths.belaydSocket;
  // No app running but the background service is: talk to that one.
  const headless = paths.headlessSocket;
  return !existsSync(app) && existsSync(headless) ? headless : app;
};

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
    dialBun(socket, {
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
    const { flags, rest } = parse(argv, ["socket", "base", "until", "timeout", "agent", "lines", "last", "listen", "name", "level", "format"], ["json", "archived", "remove-worktree", "no-enter", "yes"]);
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
    if (cmd === "doctor" && !sub) {
      const appDir = join(homedir(), "Library/Application Support/Belay");
      const checks = await doctor({ deps: realDeps(), socket, stateDir: dirname(socket), defaultStateDir: appDir, tcpOpen: realTcpOpen, belayAnswers: realBelayAnswers, env: io.env, ...io.doctor });
      const r = render(checks);
      if (json) io.out(JSON.stringify({ ok: r.failed === 0, failed: r.failed, warned: r.warned, checks }));
      else io.out(r.text.join("\n"));
      return r.failed ? EXIT.error : EXIT.ok;
    }
    if (cmd === "completion" && sub && !more.length) {
      const text = completion(sub);
      if (text === null) return fail(EXIT.usage, "completion is for zsh, bash or fish", "usage");
      io.out(text);
      return EXIT.ok;
    }
    if (cmd === "schema" && !sub) { io.out(JSON.stringify(schema(VERSION), null, json ? 0 : 2)); return EXIT.ok; }
    if (cmd === "service" && (sub === "install" || sub === "uninstall" || sub === "status") && !more.length) {
      const svc = io.background ?? (io.service ? launchdService(io.service) : createPlatform(osId(), { env: io.env }).service);
      if (sub === "status") {
        const st = await svc.status();
        show([!st.installed ? "Not installed. belay service install shows what it would write." : `Installed at ${st.path}${st.ours ? "" : " (not written by Belay)"}, ${st.loaded ? "loaded" : "not loaded"}.`], st);
        return EXIT.ok;
      }
      if (sub === "uninstall") {
        const r = await svc.uninstall();
        if (!r.ok) return fail(EXIT.error, r.why, "foreign");
        show([r.removed ? `Removed ${svc.path()}.` : "Nothing to remove."], { removed: r.removed });
        return EXIT.ok;
      }
      const listen = typeof flags.listen === "string" ? flags.listen : undefined;
      if (listen && !/^[^\s:]+:\d{1,5}$/.test(listen)) return fail(EXIT.usage, "--listen needs host:port, for example 127.0.0.1:7878", "usage");
      const plist = svc.definition(listen);
      if (flags.yes !== true) {
        show([`This would write ${svc.path()}:`, "", plist.trimEnd(), "", "Nothing was written. Read it, then run: belay service install --yes"], { written: false, path: svc.path(), plist });
        return EXIT.ok;
      }
      const r = await svc.install(listen);
      if (!r.ok) return fail(EXIT.error, r.why, "foreign");
      show([`Wrote ${r.path} (${r.note}). Remove it any time with: belay service uninstall`], { written: true, path: r.path, loaded: r.loaded, note: r.note });
      return r.loaded ? EXIT.ok : EXIT.error;
    }
    if (cmd === "pack" && sub === "import" && more.length === 1) {
      const path = resolve(more[0]!);
      const pv: any = await call(socket, "team.pack.preview", { path }, 15_000);
      if (pv.type === "team.pack.refused") return fail(EXIT.error, pv.why, "refused");
      if (flags.yes !== true) {
        show([`${pv.name}: this would add`, ...pv.diff, ...(pv.warnings.length ? ["", "Left out or changed:", ...pv.warnings.map((w: string) => `  ${w}`)] : []), "", `Nothing was installed. Read it, then run: belay pack import ${more[0]} --yes`], { installed: false, name: pv.name, diff: pv.diff, warnings: pv.warnings });
        return EXIT.ok;
      }
      const d: any = await call(socket, "team.pack.install", { path, hash: pv.hash }, 15_000);
      if (d.type === "team.pack.refused") return fail(EXIT.error, d.why, "refused");
      show([`Installed ${plural(d.buddies, "buddy")}, ${plural(d.routines, "routine")}, ${plural(d.notes, "suggestion")}. They start careful: every plan still waits for your OK.`, ...d.skipped.map((x: string) => `skipped: ${x}`)], { installed: true, buddies: d.buddies, routines: d.routines, notes: d.notes, skipped: d.skipped });
      return EXIT.ok;
    }
    if (cmd === "pack" && sub === "export" && more.length >= 1) {
      const d: any = await call(socket, "team.pack.export", { path: resolve(more[0]!), buddies: more.slice(1), ...(typeof flags.name === "string" ? { name: flags.name } : {}) }, 15_000);
      if (d.type === "team.pack.refused") return fail(EXIT.error, d.why, "refused");
      show([`Wrote ${plural(d.buddies, "buddy")} and ${plural(d.routines, "routine")} to ${more[0]}. Secrets and paths were left out.`], { written: true, buddies: d.buddies, routines: d.routines });
      return EXIT.ok;
    }
    if (cmd === "replies" && sub && !more.length) {
      const n = flags.last === undefined ? 1 : Number(flags.last);
      if (!Number.isInteger(n) || n < 1 || n > 50) return fail(EXIT.usage, "--last is a whole number, 1 to 50", "usage");
      const m: any = await call(socket, "cli.replies", { workspace: sub, last: n }, 10_000);
      if (m.type === "cli.refused") return refusal(m);
      show(m.replies.length ? [m.replies.join("\n\n---\n\n")] : ["No reply yet."], { workspaceId: m.workspaceId, replies: m.replies });
      return EXIT.ok;
    }
    if (cmd === "terminals" && sub === "list" && more.length === 1) {
      const m: any = await call(socket, "cli.terminals", { workspace: more[0] }, 10_000);
      if (m.type === "cli.refused") return refusal(m);
      show(m.terminals.length ? m.terminals.map((t: any) => `${t.id.padEnd(10)} ${(t.exit === null ? "open" : `exit ${t.exit}`).padEnd(8)} ${t.name}  (${t.cwd})`) : ["No terminals open."], { workspaceId: m.workspaceId, terminals: m.terminals });
      return EXIT.ok;
    }
    if (cmd === "terminals" && sub === "read" && more.length === 2) {
      const n = flags.lines === undefined ? 120 : Number(flags.lines);
      if (!Number.isInteger(n) || n < 1 || n > 400) return fail(EXIT.usage, "--lines is a whole number, 1 to 400", "usage");
      const m: any = await call(socket, "cli.terminal.read", { workspace: more[0], id: more[1], lines: n }, 10_000);
      if (m.type === "cli.refused") return refusal(m);
      show([m.text, ...(m.exit !== null ? [`(ended, exit ${m.exit})`] : [])], { id: m.id, text: m.text, exit: m.exit });
      return EXIT.ok;
    }
    if (cmd === "terminals" && sub === "send" && more.length >= 3) {
      const text = more.length === 3 && more[2] === "-" ? (await io.readStdin()).replace(/\n$/, "") : more.slice(2).join(" ");
      if (!text) return fail(EXIT.usage, "nothing to type", "usage");
      const m: any = await call(socket, "cli.terminal.send", { workspace: more[0], id: more[1], text, enter: flags["no-enter"] !== true }, 11 * 60_000);
      if (m.type === "cli.refused") return refusal(m);
      show([`Typed into ${m.id}. belay terminals read to see the result.`], { id: m.id });
      return EXIT.ok;
    }
    if (cmd === "ports" && sub && !more.length) {
      const m: any = await call(socket, "cli.ports", { workspace: sub }, 15_000);
      if (m.type === "cli.refused") return refusal(m);
      show(m.ports.length ? m.ports.map((p: any) => `${String(p.port).padEnd(6)} ${p.process}  pid ${p.pid}${p.label ? `  ${p.label}` : ""}`) : ["No dev servers running."], { workspaceId: m.workspaceId, ports: m.ports });
      return EXIT.ok;
    }
    if (cmd === "scripts" && sub === "run" && more.length === 2) {
      const name = CliScriptName.safeParse(more[1]);
      if (!name.success) return fail(EXIT.usage, "the script is setup, run or teardown", "usage");
      const m: any = await call(socket, "cli.script.run", { workspace: more[0], name: name.data }, 11 * 60_000);
      if (m.type === "cli.refused") return refusal(m);
      show([`Started ${m.name} in terminal ${m.terminalId}. belay terminals read ${m.workspaceId} ${m.terminalId} to watch it.`], { workspaceId: m.workspaceId, name: m.name, terminalId: m.terminalId });
      return EXIT.ok;
    }
    // ---- workflows and orchestrate workers (ADR 0048) ----
    const runRow = (r: any) => `${r.id}  ${r.status.padEnd(9)} ${r.name}${r.why ? `  (${r.why})` : ""}`;
    const stepLines = (r: any) => (r.def.steps as any[]).flatMap((st) => [st, ...(st.type === "parallel" ? st.steps : [])]).map((st) => `  ${st.id.padEnd(12)} ${(r.steps[st.id]?.status ?? "pending").padEnd(8)} ${st.type}`);
    if (cmd === "workflow" && sub === "run" && more.length === 1) {
      const file = resolve(more[0]!);
      if (!existsSync(file)) return fail(EXIT.usage, `no such file: ${more[0]}`, "usage");
      const format = flags.format === undefined ? (extname(file).toLowerCase() === ".json" ? "json" : "markdown") : flags.format;
      if (format !== "json" && format !== "markdown") return fail(EXIT.usage, "--format is json or markdown", "usage");
      const m: any = await call(socket, "workflow.start", { text: readFileSync(file, "utf8"), format }, 11 * 60_000);
      if (m.type === "workflow.refused") return refusal(m);
      show([`Started ${m.runs[0].id}: ${m.runs[0].name}. belay workflow status ${m.runs[0].id} to follow it.`], { runs: m.runs.map((r: any) => ({ id: r.id, name: r.name, status: r.status })) });
      return EXIT.ok;
    }
    if (cmd === "workflow" && sub === "list" && !more.length) {
      const m: any = await call(socket, "workflow.list", {}, 10_000);
      show(m.runs.length ? m.runs.map(runRow) : ["No workflow runs yet."], { runs: m.runs.map((r: any) => ({ id: r.id, name: r.name, source: r.source, status: r.status, cursor: r.cursor, why: r.why })) });
      return EXIT.ok;
    }
    if (cmd === "workflow" && (sub === "status" || sub === "cancel") && more.length === 1) {
      const m: any = await call(socket, sub === "status" ? "workflow.get" : "workflow.cancel", { id: more[0] }, 15_000);
      if (m.type === "workflow.refused") return refusal(m);
      const r = m.run;
      show([runRow(r), ...stepLines(r), "", ...r.log.slice(-12).map((l: any) => `${l.at.slice(11, 19)} ${l.step ?? "-"} ${l.text}`)], { run: r });
      return EXIT.ok;
    }
    if (cmd === "orchestrate" && sub === "spawn" && more.length >= 2) {
      const [buddy, ...p] = more;
      const prompt = p.length === 1 && p[0] === "-" ? (await io.readStdin()).trim() : p.join(" ");
      if (!prompt) return fail(EXIT.usage, "nothing to ask the worker", "usage");
      if (flags.level !== undefined && !["ask", "edits", "full"].includes(String(flags.level))) return fail(EXIT.usage, "--level is ask, edits or full", "usage");
      const m: any = await call(socket, "orchestrate.spawn", { workers: [{ buddy, prompt, ...(flags.level ? { level: flags.level } : {}) }] }, 11 * 60_000);
      if (m.type === "workflow.refused") return refusal(m);
      show([`Started ${m.runs[0].id}. belay orchestrate wait ${m.runs[0].id}, then belay orchestrate result ${m.runs[0].id}.`], { run: m.runs[0].id, runs: m.runs.map((r: any) => r.id) });
      return EXIT.ok;
    }
    if (cmd === "orchestrate" && sub === "wait" && more.length >= 1) {
      const secs = flags.timeout === undefined ? 600 : Number(flags.timeout);
      if (!Number.isFinite(secs) || secs < 1 || secs > 86_400) return fail(EXIT.usage, "--timeout is a number of seconds, 1 to 86400", "usage");
      const m: any = await call(socket, "workflow.wait", { ids: more, timeoutSeconds: secs }, secs * 1000 + 20_000);
      if (m.type === "workflow.refused") return refusal(m);
      const bad = m.runs.some((r: any) => r.status === "failed" || r.status === "cancelled");
      const waiting = m.runs.filter((r: any) => r.status === "waiting").length;
      show([...m.runs.map(runRow), ...(m.timedOut ? [`Still going after ${secs}s${waiting ? `; ${waiting} waiting for a person` : ""}.`] : [])], { timedOut: m.timedOut, runs: m.runs.map((r: any) => ({ id: r.id, status: r.status, why: r.why })) });
      return m.timedOut ? EXIT.timeout : bad ? EXIT.error : EXIT.ok;
    }
    if (cmd === "orchestrate" && sub === "result" && more.length === 1) {
      const m: any = await call(socket, "workflow.get", { id: more[0] }, 15_000);
      if (m.type === "workflow.refused") return refusal(m);
      const r = m.run;
      const out = (r.def.steps as any[]).flatMap((st) => (st.type === "parallel" ? st.steps : [st])).filter((st) => st.type === "buddy").map((st) => r.steps[st.id]?.output).filter(Boolean).join("\n\n---\n\n");
      show([r.status === "running" || r.status === "waiting" ? `Not finished yet (${r.status}).` : out || (r.why ? `No output: ${r.why}` : "No output.")], { id: r.id, status: r.status, output: out || null, why: r.why });
      return r.status === "failed" || r.status === "cancelled" ? EXIT.error : EXIT.ok;
    }
    return usage();
  } catch (e) {
    if (e instanceof Usage) return fail(EXIT.usage, e.message, "usage");
    if (e instanceof Down) return fail(EXIT.notRunning, "Belay is not running. Open the Belay app, then try again.", "not-running");
    const msg = e instanceof Error ? e.message : String(e);
    return fail(/did not answer/.test(msg) ? EXIT.timeout : EXIT.error, msg, "error");
  }
}
