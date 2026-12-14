// Routines (docs/buddies.md §7): a goal on a schedule. This file keeps the list and says which are due; RoutineRunner (routine-runner.ts)
// sends the goal to the buddy and records what happened. A Mac that was asleep through several runs makes one run, not a pile:
// missed runs are collapsed, never replayed.
import type { Routine, Schedule } from "@belay/protocol";
import { describe, nextRun } from "./schedule";
import type { Result } from "./registry";
import { readJson, writeJson } from "../persist/jsonfile";

export const MAX_ROUTINES = 20;
/** A run that starts this much after its time is a catch-up (the Mac slept or belayd was off). */
export const LATE_MS = 90_000;

/** A cap must be a positive amount; a run budget a whole number of at least 1. null clears. */
function budgetWhy(o: { costCapUsd?: number | null; maxRunsPerDay?: number | null }): string | null {
  if (o.costCapUsd != null && !(o.costCapUsd > 0 && o.costCapUsd <= 100_000)) return "the cost cap must be more than $0";
  if (o.maxRunsPerDay != null && !(Number.isInteger(o.maxRunsPerDay) && o.maxRunsPerDay >= 1 && o.maxRunsPerDay <= 10_000)) return "the daily run budget must be a whole number of at least 1";
  return null;
}

export class Routines {
  private list: Routine[] = [];
  /** When each routine was made: the point its first run counts from. */
  private born = new Map<string, Date>();
  private n = 0;
  /** Called with the id of every routine that goes away (deleted, its buddy removed, a one-time run finished), so what other parts kept for it can go too. */
  onRemove?: (id: string) => void;
  /** `file`: where routines are kept (0600), so they survive a restart. Absent: memory only (tests). */
  constructor(private now: () => Date = () => new Date(), private file?: string) {
    if (!file) return;
    const saved = readJson(file)?.value as { n?: number; routines?: (Routine & { born?: string })[] } | undefined;
    if (!saved || !Array.isArray(saved.routines)) return;
    for (const r of saved.routines) {
      if (!r || typeof r.id !== "string" || typeof r.buddy !== "string" || typeof r.goal !== "string" || !r.schedule) continue;
      const { born, ...routine } = r;
      this.list.push({ ...routine, paused: !!routine.paused, lastRunAt: routine.lastRunAt ?? null, mode: routine.mode === "fresh" ? "fresh" : "continue", overlap: routine.overlap === "queue" ? "queue" : "skip",
        costCapUsd: typeof routine.costCapUsd === "number" && routine.costCapUsd > 0 ? routine.costCapUsd : null,
        maxRunsPerDay: Number.isInteger(routine.maxRunsPerDay) && (routine.maxRunsPerDay as number) >= 1 ? routine.maxRunsPerDay! : null,
        pausedWhy: routine.paused && typeof routine.pausedWhy === "string" ? routine.pausedWhy : null });
      const when = born ? new Date(born) : null;
      this.born.set(r.id, when && !Number.isNaN(when.getTime()) ? when : this.now());
    }
    const top = this.list.reduce((m, r) => Math.max(m, Number(/^r(\d+)$/.exec(r.id)?.[1] ?? 0)), 0);
    this.n = Math.max(top, Number(saved.n) || 0);
  }
  private save() {
    if (this.file) writeJson(this.file, { n: this.n, routines: this.list.map((r) => ({ ...r, born: this.born.get(r.id)?.toISOString() })) });
  }

  get all(): readonly Routine[] { return this.list; }
  get(id: string): Routine | undefined { return this.list.find((r) => r.id === id); }

  create(buddy: string, goal: string, schedule: Schedule, opts: { mode?: Routine["mode"]; overlap?: Routine["overlap"]; costCapUsd?: number | null; maxRunsPerDay?: number | null } = {}): Result<Routine> {
    if (!goal.trim()) return { ok: false, why: "say what the routine is for" };
    if (this.list.length >= MAX_ROUTINES) return { ok: false, why: `that's ${MAX_ROUTINES} routines; remove one first` };
    if (schedule.kind === "every" && schedule.minutes < 1) return { ok: false, why: "a routine can run at most every minute" };
    if (schedule.kind === "once" && Date.parse(schedule.at) <= this.now().getTime()) return { ok: false, why: "that time has already passed" };
    const bad = budgetWhy(opts);
    if (bad) return { ok: false, why: bad };
    const r: Routine = { id: `r${++this.n}`, buddy, goal: goal.trim(), schedule, paused: false, lastRunAt: null, mode: opts.mode ?? "continue", overlap: opts.overlap ?? "skip", costCapUsd: opts.costCapUsd ?? null, maxRunsPerDay: opts.maxRunsPerDay ?? null, pausedWhy: null };
    this.list.push(r);
    this.born.set(r.id, this.now());
    this.save();
    return { ok: true, value: r };
  }

  /** Change what you can change about a routine. Only the fields given. A new schedule counts from now. */
  update(id: string, p: { goal?: string; schedule?: Schedule; mode?: Routine["mode"]; overlap?: Routine["overlap"]; costCapUsd?: number | null; maxRunsPerDay?: number | null }): Result<Routine> {
    const r = this.get(id);
    if (!r) return { ok: false, why: "that routine is gone" };
    if (p.goal !== undefined && !p.goal.trim()) return { ok: false, why: "say what the routine is for" };
    if (p.schedule?.kind === "once" && Date.parse(p.schedule.at) <= this.now().getTime()) return { ok: false, why: "that time has already passed" };
    const bad = budgetWhy(p);
    if (bad) return { ok: false, why: bad };
    if (p.goal !== undefined) r.goal = p.goal.trim();
    if (p.costCapUsd !== undefined) r.costCapUsd = p.costCapUsd;
    if (p.maxRunsPerDay !== undefined) r.maxRunsPerDay = p.maxRunsPerDay;
    if (p.schedule) { r.schedule = p.schedule; r.lastRunAt = null; this.born.set(id, this.now()); }
    if (p.mode) r.mode = p.mode;
    if (p.overlap) r.overlap = p.overlap;
    this.save();
    return { ok: true, value: r };
  }

  remove(id: string): boolean {
    const had = this.list.some((r) => r.id === id);
    this.list = this.list.filter((r) => r.id !== id);
    this.born.delete(id);
    if (had) { this.save(); this.onRemove?.(id); }
    return had;
  }

  /** A removed buddy takes its routines with it. */
  removeFor(buddy: string): string[] {
    const gone = this.list.filter((r) => r.buddy === buddy).map((r) => r.id);
    gone.forEach((id) => this.remove(id));
    return gone;
  }

  setPaused(id: string, paused: boolean): boolean {
    const r = this.get(id);
    if (!r) return false;
    r.paused = paused;
    r.pausedWhy = null; // you pausing or resuming it replaces whatever belayd said
    // Resuming doesn't owe the time spent paused: count from now.
    if (!paused) this.born.set(id, this.now());
    this.save();
    return true;
  }

  /** Belay pauses it because a budget is spent. The reason stays until you resume. */
  pauseFor(id: string, why: string): boolean {
    const r = this.get(id);
    if (!r) return false;
    r.paused = true;
    r.pausedWhy = why.slice(0, 400);
    this.save();
    return true;
  }

  next(r: Routine): Date | null {
    if (r.paused) return null;
    const from = r.lastRunAt ? new Date(r.lastRunAt) : (this.born.get(r.id) ?? this.now());
    // Counting from the last run (or from when it was made) finds the first run after it: if that is already past, it is due.
    return nextRun(r.schedule, from, r.lastRunAt ? new Date(r.lastRunAt) : null);
  }

  words(r: Routine): string { return describe(r.schedule); }

  /** Routines whose time has come, with the time each was due and whether it is late (a catch-up). Each is marked as run now, so however many runs
   *  were missed it is due once. */
  dueRuns(): { routine: Routine; scheduledFor: Date; catchUp: boolean }[] {
    const now = this.now();
    const out: { routine: Routine; scheduledFor: Date; catchUp: boolean }[] = [];
    for (const r of this.list) {
      const t = this.next(r);
      if (t && t.getTime() <= now.getTime()) { r.lastRunAt = now.toISOString(); out.push({ routine: r, scheduledFor: t, catchUp: now.getTime() - t.getTime() > LATE_MS }); }
    }
    for (const o of out) if (o.routine.schedule.kind === "once") this.remove(o.routine.id);
    if (out.length) this.save();
    return out;
  }

  /** Routines whose time has come. Each is marked as run now, so however many runs were missed it is due once. */
  due(): Routine[] {
    const now = this.now();
    const out: Routine[] = [];
    for (const r of this.list) {
      const t = this.next(r);
      if (t && t.getTime() <= now.getTime()) { r.lastRunAt = now.toISOString(); out.push(r); }
    }
    // A one-off is done once it has run.
    for (const r of out) if (r.schedule.kind === "once") this.remove(r.id);
    if (out.length) this.save();
    return out;
  }

  /** "Run now": a run outside the schedule; the schedule itself is not touched. */
  runNow(id: string): Routine | undefined { return this.get(id); }
}
