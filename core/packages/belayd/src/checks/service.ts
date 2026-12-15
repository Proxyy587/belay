// The Checks panel's engine (T-42): detect a workspace's typecheck, lint and test commands, run them when asked (or a moment after files
// change, if the user turned that on), parse the output into failures that link to file:line, and tell the app after every change.
//
// Safety: only detected commands run (a client sends ids, never text); each runs as an argv array with no shell and no stdin; the project's
// policy can refuse a command (`blocked`, with its reason); nothing runs on its own until the user presses Run or turns on auto re-run.
import type { CheckRow } from "@belay/protocol";
import { watchTree, type Watching } from "../platform/fsutil";
import { detectChecks, type CheckDef } from "./detect";
import { parseOutput, tailOf } from "./parse";

export interface ExecResult { code: number; out: string; timedOut: boolean; /** The program could not be started (not installed). */ missing?: boolean }
export type CheckExec = (argv: string[], cwd: string, timeoutMs: number, signal: AbortSignal) => Promise<ExecResult>;

const OUT_CAP = 600_000;
export const realExec: CheckExec = async (argv, cwd, timeoutMs, signal) => {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" } });
  } catch (e) { return { code: 127, out: String(e instanceof Error ? e.message : e), timedOut: false, missing: true }; }
  let timedOut = false;
  const kill = () => { try { proc.kill(); } catch { /* already gone */ } };
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  signal.addEventListener("abort", kill, { once: true });
  try {
    const read = async (s: ReadableStream<Uint8Array> | number | null | undefined) => { const t = s && typeof s !== "number" ? await new Response(s).text() : ""; return t.length > OUT_CAP ? t.slice(-OUT_CAP) : t; };
    const [o, e, code] = await Promise.all([read(proc.stdout as ReadableStream<Uint8Array>), read(proc.stderr as ReadableStream<Uint8Array>), proc.exited]);
    return { code, out: `${o}\n${e}`.trim(), timedOut };
  } finally { clearTimeout(timer); signal.removeEventListener("abort", kill); }
};

const ORDER = { typecheck: 0, lint: 1, test: 2, build: 3 } as const;
const label = (d: CheckDef) => d.argv.join(" ");

/** Run one check and read its result. Never throws. */
export async function runCheck(def: CheckDef, wsRoot: string, exec: CheckExec, o: { timeoutMs?: number; refuse?: (command: string) => string | null; signal?: AbortSignal } = {}): Promise<CheckRow> {
  const base = { id: def.id, kind: def.kind, name: def.name, command: label(def).slice(0, 300), dir: def.dir, failures: [], more: 0, tail: "" } as const;
  const refused = o.refuse?.(label(def));
  if (refused) return { ...base, state: "blocked", note: refused.slice(0, 400) };
  const started = Date.now();
  const r = await exec(def.argv, def.cwd, o.timeoutMs ?? 300_000, o.signal ?? new AbortController().signal);
  const durationMs = Date.now() - started;
  if (r.missing) return { ...base, state: "blocked", startedAt: started, durationMs, note: `Could not start ${def.argv[0]}: ${tailOf(r.out, 1).slice(0, 200)}` };
  if (r.timedOut) return { ...base, state: "fail", startedAt: started, durationMs, tail: tailOf(r.out), note: "Stopped after five minutes." };
  if (r.code === 0) return { ...base, state: "pass", startedAt: started, durationMs, tail: "" };
  const parsed = parseOutput(r.out, wsRoot, def.cwd);
  return { ...base, state: "fail", startedAt: started, durationMs, failures: parsed.failures, more: parsed.more, tail: tailOf(r.out) };
}

export interface ChecksOptions {
  /** The workspace's folder, or null for an unknown or archived one. */
  folder: (workspaceId: string) => string | null;
  push: (type: string, data: object) => void;
  exec?: CheckExec;
  /** The project's policy: a reason when it refuses this command line. */
  refuse?: (command: string, cwd: string) => string | null;
  /** A cheap fingerprint of the tree (git status), used only where the OS has no recursive file watching. */
  fingerprint?: (cwd: string) => Promise<string>;
  debounceMs?: number;
  concurrency?: number;
  timeoutMs?: number;
  watcher?: typeof watchTree;
}

interface Slot {
  rows: Map<string, CheckRow>;
  watching: boolean;
  watch: Watching | null;
  timer: ReturnType<typeof setTimeout> | null;
  running: Map<string, AbortController>;
  /** Files changed while a run was going (other than the quiet moment after it). */
  stale: boolean;
  quietUntil: number;
}

export class ChecksService {
  private slots = new Map<string, Slot>();
  private exec: CheckExec;
  constructor(private o: ChecksOptions) { this.exec = o.exec ?? realExec; }

  private slot(id: string): Slot {
    let s = this.slots.get(id);
    if (!s) { s = { rows: new Map(), watching: false, watch: null, timer: null, running: new Map(), stale: false, quietUntil: 0 }; this.slots.set(id, s); }
    return s;
  }

  /** What the panel shows: every detected check, with its last result (or idle). */
  state(id: string): { watching: boolean; rows: CheckRow[] } | null {
    const dir = this.o.folder(id);
    if (!dir) return null;
    const s = this.slot(id);
    const defs = detectChecks(dir);
    const rows = defs.map((d): CheckRow => {
      const prev = s.rows.get(d.id);
      return prev ? { ...prev, name: d.name, command: label(d).slice(0, 300) } : { id: d.id, kind: d.kind, name: d.name, command: label(d).slice(0, 300), dir: d.dir, state: "idle", failures: [], more: 0, tail: "" };
    }).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    return { watching: s.watching, rows };
  }

  private publish(id: string) {
    const st = this.state(id);
    if (st) this.o.push("checks.state.result", { workspaceId: id, watching: st.watching, rows: st.rows });
  }

  /** Run these checks (default: all) and wait for them. A check already running is stopped and started again. */
  async run(id: string, ids?: string[]): Promise<{ ok: true } | { ok: false; why: string }> {
    const dir = this.o.folder(id);
    if (!dir) return { ok: false, why: "no such workspace" };
    const s = this.slot(id);
    const defs = detectChecks(dir).filter((d) => !ids || ids.includes(d.id));
    if (!defs.length) { this.publish(id); return { ok: false, why: "This folder has no checks Belay recognises (no typecheck, lint or test script, Cargo, Swift, Go or Python project)." }; }
    s.stale = false;
    for (const d of defs) {
      s.running.get(d.id)?.abort();
      const prev = s.rows.get(d.id);
      s.rows.set(d.id, { id: d.id, kind: d.kind, name: d.name, command: label(d).slice(0, 300), dir: d.dir, state: "running", startedAt: Date.now(), failures: prev?.failures ?? [], more: prev?.more ?? 0, tail: prev?.tail ?? "" });
    }
    this.publish(id);
    const queue = [...defs];
    const worker = async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        const ac = new AbortController();
        s.running.set(d.id, ac);
        const row = await runCheck(d, dir, this.exec, { timeoutMs: this.o.timeoutMs, signal: ac.signal, refuse: this.o.refuse ? (c) => this.o.refuse!(c, dir) : undefined });
        // Stopped by a newer run of the same check: that run owns the row now.
        if (ac.signal.aborted && s.running.get(d.id) !== ac) continue;
        if (s.running.get(d.id) === ac) s.running.delete(d.id);
        if (ac.signal.aborted) continue;
        s.rows.set(d.id, row);
        this.publish(id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.o.concurrency ?? 3, queue.length) }, worker));
    s.quietUntil = Date.now() + 800;
    // Something real changed while it ran: the result is out of date, so go round once more.
    if (s.watching && s.stale) this.schedule(id);
    return { ok: true };
  }

  watch(id: string, on: boolean): { ok: true } | { ok: false; why: string } {
    const dir = this.o.folder(id);
    if (!dir) return { ok: false, why: "no such workspace" };
    const s = this.slot(id);
    if (on === s.watching) { this.publish(id); return { ok: true }; }
    s.watching = on;
    if (on) {
      const w = this.o.watcher ?? watchTree;
      s.watch = w(dir, () => this.changed(id), this.o.fingerprint ? () => this.o.fingerprint!(dir) : undefined);
    } else { s.watch?.close(); s.watch = null; if (s.timer) clearTimeout(s.timer); s.timer = null; }
    this.publish(id);
    return { ok: true };
  }

  private changed(id: string) {
    const s = this.slots.get(id);
    if (!s || !s.watching) return;
    if (s.running.size) { s.stale = true; return; }
    if (Date.now() < s.quietUntil) return;
    this.schedule(id);
  }

  private schedule(id: string) {
    const s = this.slots.get(id);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => { s.timer = null; if (s.watching) void this.run(id).catch(() => {}); }, this.o.debounceMs ?? 1500);
  }

  /** Let go of a workspace (archived): stop its watcher, timer and running checks. */
  forget(id: string) {
    const s = this.slots.get(id);
    if (!s) return;
    s.watch?.close();
    if (s.timer) clearTimeout(s.timer);
    for (const ac of s.running.values()) ac.abort();
    this.slots.delete(id);
  }

  close() { for (const id of [...this.slots.keys()]) this.forget(id); }
}
