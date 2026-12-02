// Event sources that live on this Mac: a folder-change watcher (debounced) and a cheap poll of a repository's refs.
import { statSync, watch as fsWatch } from "node:fs";
import type { Run } from "../workspaces/git";

/** Paths the watcher never reports: git's own folder, installed packages, and Finder's litter. */
export function ignored(rel: string): boolean {
  return rel.split(/[\\/]/).some((seg) => seg === ".git" || seg === "node_modules" || seg === ".DS_Store");
}

export interface Timers { set(f: () => void, ms: number): unknown; clear(t: unknown): void }
const realTimers: Timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

/** Many changes in a burst become one call, `ms` after the last one (and never later than `maxWaitMs` after the first). */
export class Debounce {
  private timer: unknown = null;
  private first = 0;
  private paths = new Set<string>();
  constructor(private ms: number, private fire: (paths: string[]) => void, private now: () => number = Date.now, private timers: Timers = realTimers, private maxWaitMs = 60_000) {}

  poke(path: string) {
    if (this.paths.size < 50) this.paths.add(path);
    const t = this.now();
    if (this.timer === null) this.first = t;
    else this.timers.clear(this.timer);
    const wait = Math.max(0, Math.min(this.ms, this.first + this.maxWaitMs - t));
    this.timer = this.timers.set(() => {
      this.timer = null;
      const out = [...this.paths];
      this.paths.clear();
      this.fire(out);
    }, wait);
  }

  cancel() { if (this.timer !== null) this.timers.clear(this.timer); this.timer = null; this.paths.clear(); }
}

export type WatchFn = (dir: string, onChange: (rel: string) => void) => { close(): void };

/** The real watcher: FSEvents through `fs.watch`, recursive on macOS. */
export const realWatch: WatchFn = (dir, onChange) => {
  const w = fsWatch(dir, { recursive: true }, (_e, name) => { if (name) onChange(String(name)); });
  w.on("error", () => { /* the folder went away: the next sync reports it */ });
  return { close: () => w.close() };
};

export function pathProblem(p: string): string | null {
  try { statSync(p); return null; } catch { return "that folder or file does not exist"; }
}

// ---------------------------------------------------------------- git

export type Refs = Map<string, string>;
export interface GitEvent { on: "commit" | "tag"; ref: string; sha: string; previous: string | null }

/** `refs/heads/*` and `refs/tags/*` with their commits: one cheap command. */
export async function snapshot(run: Run, repo: string): Promise<Refs | null> {
  const r = await run(["for-each-ref", "--format=%(refname)%09%(objectname)", "refs/heads", "refs/tags"], repo);
  if (r.code !== 0) return null;
  const m: Refs = new Map();
  for (const line of r.stdout.split("\n")) { const [ref, sha] = line.split("\t"); if (ref && sha) m.set(ref, sha); }
  return m;
}

/** What is new since `prev`: a branch that moved (or appeared) for `commit`, a tag that appeared for `tag`. The first look is the baseline. */
export function newGitEvents(prev: Refs, next: Refs, on: "commit" | "tag", branch?: string): GitEvent[] {
  const out: GitEvent[] = [];
  for (const [ref, sha] of next) {
    const before = prev.get(ref) ?? null;
    if (before === sha) continue;
    if (on === "tag" && ref.startsWith("refs/tags/") && before === null) out.push({ on, ref: ref.slice(10), sha, previous: null });
    if (on === "commit" && ref.startsWith("refs/heads/") && (!branch || ref === `refs/heads/${branch}`)) out.push({ on, ref: ref.slice(11), sha, previous: before });
  }
  return out;
}

/** The subject line of a commit, as untrusted text. */
export async function subjectOf(run: Run, repo: string, sha: string): Promise<string> {
  const r = await run(["log", "-1", "--format=%s", sha], repo);
  return r.code === 0 ? r.stdout.trim().slice(0, 200) : "";
}
