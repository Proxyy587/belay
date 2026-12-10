// PR watching (B-070 part 4d). A workspace can "watch" its pull request. belayd looks at it through the user's own `gh`
// (ADR 0004: it never reads gh's credentials) at a calm pace that slows when the app is in the background or nothing is changing,
// and hands each change worth a notice to the notification policy, which applies quiet hours, mutes and focus (see notify/policy.ts).
// It never acts on what it sees: no sending to an agent, no merging (ADR 0005). Those stay behind your press and your card.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PrInfo } from "@belay/protocol";
import type { Candidate } from "../notify/policy";
import type { Result } from "./service";

const MAX_WATCHED = 50;
const MAX_DELAY_MS = 10 * 60_000;

/** The wait before the next look: `base` in front, 4x that in the background, doubling at 3 and again at 6 unchanged looks, capped. */
export function nextDelay(base: number, s: { background: boolean; unchanged: number }): number {
  const idle = s.unchanged >= 6 ? 4 : s.unchanged >= 3 ? 2 : 1;
  return Math.min(base * (s.background ? 4 : 1) * idle, Math.max(base, MAX_DELAY_MS));
}

interface Snap { checks: PrInfo["checksState"]; failing: string; review: PrInfo["review"]; state: PrInfo["state"] }
const snapOf = (p: PrInfo): Snap => ({ checks: p.checksState, failing: p.checks.filter((c) => c.state === "fail").map((c) => c.name).sort().join("\n"), review: p.review, state: p.state });

export interface PrWatcherOptions {
  /** Where the watched set and what was last seen are kept, so a restart repeats no notice. null: memory only. */
  file: string | null;
  status: (id: string) => Promise<Result<{ pr: PrInfo | null }>>;
  workspace: (id: string) => { id: string; title: string; buddy: string } | null;
  notify: (c: Candidate) => void;
  baseMs: number;
  /** True when the shell says the app is not in front. */
  background: () => boolean;
}

export class PrWatcher {
  private ids = new Set<string>();
  private last = new Map<string, Snap>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unchanged = 0;
  private running = false;
  /** Called when the watched set changes, so the shell's toggle follows. */
  onChange: () => void = () => {};

  constructor(private o: PrWatcherOptions) { this.load(); }

  list(): string[] { return [...this.ids]; }

  set(id: string, on: boolean): boolean {
    if (on) {
      if (this.ids.size >= MAX_WATCHED && !this.ids.has(id)) return false;
      this.ids.add(id);
      this.unchanged = 0;
    } else { this.ids.delete(id); this.last.delete(id); }
    this.save(); this.onChange();
    return true;
  }

  private load() {
    if (!this.o.file) return;
    try {
      const j = JSON.parse(readFileSync(this.o.file, "utf8"));
      for (const id of Array.isArray(j?.ids) ? j.ids : []) if (typeof id === "string" && /^ws-[a-z0-9]{6}$/.test(id) && this.ids.size < MAX_WATCHED) this.ids.add(id);
      for (const [id, s] of Object.entries(j?.last ?? {})) if (this.ids.has(id) && s && typeof s === "object") this.last.set(id, s as Snap);
    } catch { /* nothing watched */ }
  }
  private save() {
    if (!this.o.file) return;
    try {
      mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.o.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, ids: [...this.ids], last: Object.fromEntries(this.last) }), { mode: 0o600 });
      renameSync(tmp, this.o.file);
      chmodSync(this.o.file, 0o600);
    } catch { /* stays in memory */ }
  }

  /** One look at every watched PR. Returns true if anything changed. */
  async tick(): Promise<boolean> {
    let changed = false;
    for (const id of [...this.ids]) {
      const w = this.o.workspace(id);
      if (!w) { this.ids.delete(id); this.last.delete(id); changed = true; continue; }
      const r = await this.o.status(id).catch(() => null);
      if (!r || !r.ok || !r.value.pr) continue; // offline, gh missing, or no PR yet: look again later
      const p = r.value.pr, cur = snapOf(p), prev = this.last.get(id);
      if (prev && JSON.stringify(prev) === JSON.stringify(cur)) continue;
      changed = true;
      this.last.set(id, cur);
      if (prev) this.offer(w, p, prev, cur);
      if (cur.state !== "open") { this.ids.delete(id); this.last.delete(id); }
    }
    if (changed) { this.save(); this.onChange(); }
    return changed;
  }

  private offer(w: { id: string; title: string; buddy: string }, p: PrInfo, prev: Snap, cur: Snap) {
    const base = { buddy: w.buddy || null, link: { workspaceId: w.id } };
    const n = `#${p.number}`;
    if (cur.state === "merged" && prev.state !== "merged") {
      this.o.notify({ ...base, kind: "finished", title: `${n} was merged`, body: p.title, result: "Merged" });
      return;
    }
    if (cur.state !== "open") return;
    if (cur.checks === "fail" && cur.failing && cur.failing !== prev.failing) {
      const names = cur.failing.split("\n");
      this.o.notify({ ...base, kind: "failed", title: `Checks failed on ${n}`, body: `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} failed on "${p.title}".` });
    }
    if (cur.review === "changes-requested" && prev.review !== "changes-requested") {
      this.o.notify({ ...base, kind: "question", title: `Changes requested on ${n}`, body: `A reviewer asked for changes on "${p.title}".` });
    }
  }

  /** Start looking at the calm pace. Safe to call twice. */
  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      const wait = nextDelay(this.o.baseMs, { background: this.o.background(), unchanged: this.unchanged });
      this.timer = setTimeout(async () => {
        if (!this.running) return;
        if (this.ids.size > 0) this.unchanged = (await this.tick().catch(() => false)) ? 0 : this.unchanged + 1;
        if (this.running) loop();
      }, wait);
      (this.timer as { unref?: () => void }).unref?.();
    };
    loop();
  }
  stop() { this.running = false; if (this.timer) clearTimeout(this.timer); this.timer = null; }
}
