// Runs routines for real (T-08). When a routine is due (or you press Run now) its goal is sent to the buddy as a chat turn, in the
// buddy's own chat ("continue") or in a fresh one. The run is recorded: start, end, result (done, failed, waiting for you, skipped),
// the buddy's last message, the cost the agent reported. Two runs of one routine never overlap: the second is skipped (and the history says so)
// or kept for when the first ends, as the routine says. A card or a failure goes out through the notification policy; a success is silent.
// Cards are answered like any other (the buddy's level and the safety floor decide); nothing is ever allowed by the routine itself.
import type { AgentEvent, Routine, RoutineActivity, RoutineRun } from "@belay/protocol";
import type { Candidate } from "../notify/policy";
import type { Routines } from "./routines";
import type { RoutineRuns } from "./routine-runs";

export interface RunnerDeps {
  now(): Date;
  routines: Routines;
  runs: RoutineRuns;
  /** Give the buddy's chat a message (a normal send). */
  send(thread: string, text: string): Promise<{ ok: true } | { ok: false; why: string; full?: boolean }>;
  /** Is this chat in the middle of a turn? */
  busy(thread: string): boolean;
  /** Start a fresh chat for the buddy (the old one stays in its session list). */
  fresh(thread: string): { ok: boolean };
  lines(thread: string): number;
  sessionId(thread: string): string | null;
  /** The cost line the agent reported for the thread's latest turn, if any. */
  cost(thread: string): string | null;
  name(buddy: string): string;
  notify(c: Candidate): void;
  /** Tell the shells: routine state changed, or one run changed. */
  changed(): void;
  emit(run: RoutineRun): void;
}

type Active = { run: RoutineRun; text: string; open: Set<string>; costUsd: number | null };

const usd = (n: number) => "$" + n.toFixed(2);

export class RoutineRunner {
  private active = new Map<string, Active>(); // by thread
  private byRoutine = new Map<string, string>(); // routineId -> thread
  /** The run that just ended on each chat: the agent's cost line can arrive a moment after its end. */
  private recent = new Map<string, { id: string; at: number }>();
  private queued = new Map<string, { trigger: RoutineRun["trigger"]; scheduledFor: Date | null }>();
  constructor(private d: RunnerDeps) {}

  /** Does a routine run own this chat right now? Its cards and failures are announced by the routine, not by the chat. */
  owns(thread: string): boolean { return this.active.has(thread); }

  /** Called every tick: start what is due. */
  tick() {
    for (const due of this.d.routines.dueRuns()) void this.start(due.routine, due.catchUp ? "catch-up" : "schedule", due.scheduledFor);
    this.retryQueued();
  }

  /** "Run now": outside the schedule, the schedule itself is not touched. */
  runNow(id: string): Promise<RoutineRun | null> {
    const r = this.d.routines.get(id);
    return r ? this.start(r, "manual", null) : Promise.resolve(null);
  }

  private async start(r: Routine, trigger: RoutineRun["trigger"], scheduledFor: Date | null): Promise<RoutineRun | null> {
    const thread = r.buddy;
    // Budgets guard what runs by itself; Run now is your own call and is never blocked.
    if (trigger !== "manual") { const over = this.overBudget(r); if (over) return this.stopForBudget(r, trigger, scheduledFor, over); }
    const busyWhy = this.byRoutine.has(r.id) ? "the last run was still going" : this.d.busy(thread) ? `${this.d.name(r.buddy)} was busy with something else` : null;
    if (busyWhy) return this.hold(r, trigger, scheduledFor, busyWhy);
    if (r.mode === "fresh") this.d.fresh(thread);
    const now = this.d.now().toISOString();
    const run = this.d.runs.add({ routineId: r.id, buddy: r.buddy, goal: r.goal, trigger, scheduledFor: scheduledFor?.toISOString() ?? null, startedAt: now, endedAt: null, result: "running", why: null, message: null, cost: null, costUsd: null, thread, sessionId: null, lineStart: this.d.lines(thread), lineEnd: null });
    this.active.set(thread, { run, text: "", open: new Set(), costUsd: null });
    this.byRoutine.set(r.id, thread);
    this.show(run);
    const sent = await this.d.send(thread, r.goal);
    if (!sent.ok) {
      this.active.delete(thread); this.byRoutine.delete(r.id);
      // No room right now is the same as busy; anything else (signed out, buddy gone) is a failure to tell you about.
      if (sent.full) { this.d.runs.update(run.id, { result: "skipped", why: sent.why, endedAt: this.d.now().toISOString(), lineEnd: run.lineStart }); this.show(this.d.runs.get(run.id)!); return this.d.runs.get(run.id)!; }
      return this.finish(run.id, "failed", sent.why);
    }
    const sid = this.d.sessionId(thread);
    if (sid) this.show(this.d.runs.update(run.id, { sessionId: sid })!);
    return run;
  }

  /** A run that is due while the last one still goes (or the buddy is busy). */
  private hold(r: Routine, trigger: RoutineRun["trigger"], scheduledFor: Date | null, why: string): RoutineRun | null {
    if (r.overlap === "queue") {
      // One waiting run at most: more would pile up behind a slow one.
      if (!this.queued.has(r.id)) this.queued.set(r.id, { trigger, scheduledFor });
      return null;
    }
    const now = this.d.now().toISOString();
    const run = this.d.runs.add({ routineId: r.id, buddy: r.buddy, goal: r.goal, trigger, scheduledFor: scheduledFor?.toISOString() ?? null, startedAt: now, endedAt: now, result: "skipped", why: `Skipped: ${why}.`, message: null, cost: null, costUsd: null, thread: r.buddy, sessionId: null, lineStart: this.d.lines(r.buddy), lineEnd: this.d.lines(r.buddy) });
    this.show(run);
    return run;
  }

  private retryQueued() {
    for (const [id, q] of [...this.queued]) {
      const r = this.d.routines.get(id);
      if (!r) { this.queued.delete(id); continue; }
      if (this.byRoutine.has(id) || this.d.busy(r.buddy)) continue;
      this.queued.delete(id);
      void this.start(r, q.trigger, q.scheduledFor);
    }
  }

  /** An agent event of any chat; only the chat of a live run counts. */
  observe(thread: string, e: AgentEvent) {
    const a = this.active.get(thread);
    if (!a) {
      const rc = this.recent.get(thread);
      if (rc && e.kind === "usage" && typeof e.costUsd === "number" && this.d.now().getTime() - rc.at < 120_000) {
        const prev = this.d.runs.get(rc.id);
        const r = prev && this.d.runs.update(rc.id, { costUsd: (prev.costUsd ?? 0) + e.costUsd });
        if (r) { this.show(r); const rt = this.d.routines.get(r.routineId); if (rt) this.pauseIfOver(rt); }
      }
      if (rc && e.kind === "context" && e.cost && this.d.now().getTime() - rc.at < 120_000) { const r = this.d.runs.update(rc.id, { cost: e.cost.slice(0, 400) }); if (r) this.show(r); }
      return;
    }
    const id = a.run.id;
    if (e.kind === "usage" && typeof e.costUsd === "number") a.costUsd = (a.costUsd ?? 0) + e.costUsd;
    switch (e.kind) {
      case "started": if (e.sessionId) this.show(this.d.runs.update(id, { sessionId: e.sessionId })!); break;
      case "text": a.text = (a.text + e.text).slice(-2000); break;
      case "approval": {
        a.open.add(e.id);
        this.show(this.d.runs.update(id, { result: "waiting", why: e.title.slice(0, 300) })!);
        this.d.notify({ kind: "approval", title: `${this.d.name(a.run.buddy)} needs you`, body: e.title, buddy: a.run.buddy, link: { workspaceId: thread, routineRunId: id }, routineId: a.run.routineId });
        break;
      }
      case "approval.resolved": {
        a.open.delete(e.id);
        if (!a.open.size) this.show(this.d.runs.update(id, { result: "running", why: null })!);
        break;
      }
      case "done": {
        if (e.reason === "end") this.finish(id, "done", null);
        else if (e.reason === "cancelled") this.finish(id, "failed", "Stopped before it finished.", false);
        else this.finish(id, "failed", e.message ?? "The agent reported an error.");
        break;
      }
      default: break;
    }
  }

  private finish(id: string, result: "done" | "failed", why: string | null, tell = true): RoutineRun {
    const run0 = this.d.runs.get(id)!;
    const a = this.active.get(run0.thread);
    const text = (a?.text ?? "").replace(/\s+/g, " ").trim();
    const run = this.d.runs.update(id, { result, why, endedAt: this.d.now().toISOString(), message: text ? text.slice(-400) : null, cost: this.d.cost(run0.thread), costUsd: a?.costUsd ?? null, lineEnd: this.d.lines(run0.thread) })!;
    this.active.delete(run0.thread);
    this.byRoutine.delete(run0.routineId);
    this.recent.set(run0.thread, { id, at: this.d.now().getTime() });
    this.show(run);
    if (result === "failed" && tell) this.d.notify({ kind: "failed", title: `${this.d.name(run.buddy)}'s routine failed`, body: `${run.goal.slice(0, 120)}: ${why ?? "it did not finish"}`, buddy: run.buddy, link: { workspaceId: run.thread, routineRunId: run.id }, routineId: run.routineId });
    const rt = this.d.routines.get(run.routineId);
    if (rt) this.pauseIfOver(rt);
    this.retryQueued();
    return run;
  }

  /** What this routine's runs have used since local midnight (skipped runs cost nothing and do not count). */
  private today(routineId: string): { runs: number; usd: number } {
    const start = new Date(this.d.now()); start.setHours(0, 0, 0, 0);
    const mine = this.d.runs.list(routineId, 10_000).filter((x) => x.result !== "skipped" && Date.parse(x.startedAt) >= start.getTime());
    return { runs: mine.length, usd: mine.reduce((n, x) => n + (x.costUsd ?? 0), 0) };
  }
  private overBudget(r: Routine): string | null {
    const t = this.today(r.id);
    if (r.maxRunsPerDay && t.runs >= r.maxRunsPerDay) return `Used its daily budget of ${r.maxRunsPerDay} run${r.maxRunsPerDay === 1 ? "" : "s"} (${t.runs} today).`;
    if (r.costCapUsd && t.usd >= r.costCapUsd) return `Spent ${usd(t.usd)} today, at or over its ${usd(r.costCapUsd)} daily cost cap.`;
    return null;
  }
  /** After a run: stop the next one if the cost cap is now spent (the run count is checked as a run starts). */
  private pauseIfOver(r: Routine) {
    if (r.paused || !r.costCapUsd) return;
    const t = this.today(r.id);
    if (t.usd >= r.costCapUsd) this.pauseForBudget(r, `Spent ${usd(t.usd)} today, at or over its ${usd(r.costCapUsd)} daily cost cap.`);
  }
  private pauseForBudget(r: Routine, why: string) {
    if (!this.d.routines.pauseFor(r.id, why)) return;
    this.queued.delete(r.id);
    this.d.notify({ kind: "failed", title: `${this.d.name(r.buddy)}'s routine paused`, body: `${r.goal.slice(0, 120)}: ${why}`, buddy: r.buddy, link: { workspaceId: r.buddy }, routineId: r.id });
    this.d.changed();
  }
  /** A run was due but the budget is spent: record it as skipped with the reason, and pause the routine until you resume it. */
  private stopForBudget(r: Routine, trigger: RoutineRun["trigger"], scheduledFor: Date | null, why: string): RoutineRun {
    const now = this.d.now().toISOString();
    const run = this.d.runs.add({ routineId: r.id, buddy: r.buddy, goal: r.goal, trigger, scheduledFor: scheduledFor?.toISOString() ?? null, startedAt: now, endedAt: now, result: "skipped", why: `Paused: ${why}`, message: null, cost: null, costUsd: null, thread: r.buddy, sessionId: null, lineStart: this.d.lines(r.buddy), lineEnd: this.d.lines(r.buddy) });
    this.pauseForBudget(r, why);
    this.show(run);
    return run;
  }

  /** The routine was deleted: nothing queued for it runs, a run in flight is left to end on its own. */
  forget(routineId: string) { this.queued.delete(routineId); }

  /** Busy now, or a run is due within 5 minutes: the app keeps the Mac awake for this (T-19F). */
  activity(): RoutineActivity {
    const now = this.d.now().getTime();
    const times = this.d.routines.all.map((r) => this.d.routines.next(r)).filter((t): t is Date => !!t).map((t) => t.getTime());
    const next = times.length ? Math.min(...times) : null;
    const soon = next !== null && next - now <= 5 * 60_000;
    return { busy: this.active.size > 0 || this.queued.size > 0 || soon, running: this.active.size, nextRunAt: next === null ? null : new Date(next).toISOString(), soon };
  }

  private show(run: RoutineRun) { this.d.emit(run); this.d.changed(); }
}
