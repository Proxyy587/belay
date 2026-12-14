// Workflows (ADR 0048): a durable multi-step run. Steps are a buddy prompt, an approval by the user, a condition, or a parallel fan-out.
// The run is saved after every change (atomic, 0600), so after belayd restarts `resume()` carries on from the step it was on.
// Approvals fail closed (ADR 0047): a no, a timeout or no one there ends the run; nothing is ever allowed on a timer. Each buddy worker
// runs in its own thread at its buddy's own level, which a step may lower and nothing may raise.
import type { AgentEvent, StepResult, WorkflowDef, WorkflowRun, WorkflowStep, BuddyStep } from "@belay/protocol";
import { readJson, writeJson } from "../persist/jsonfile";
import { parseWorkflow } from "./parse";

export type Level = "ask" | "edits" | "full";
const ORDER: Level[] = ["ask", "edits", "full"];
/** The lower of two levels. A worker never gets more freedom than its buddy has, and a step can only take freedom away. */
export const lowest = (a: Level, b: Level): Level => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

export const MAX_ACTIVE = 20;
export const MAX_KEPT = 100;
const OUTPUT_CHARS = 20_000;
const SUBST_CHARS = 6000;

export type Result<T> = { ok: true; value: T } | { ok: false; code: "denied" | "invalid" | "missing"; why: string };

export interface WorkflowDeps {
  file?: string;
  now?: () => Date;
  buddy(id: string): { name: string; level: Level | undefined } | null;
  /** Start a turn for a worker's own thread (the `agent.send` path, so the limits, sign-in checks and approval cards all apply). */
  send(thread: string, buddy: string, text: string): Promise<{ ok: true } | { ok: false; why: string }>;
  stop(thread: string): void;
  /** A normal approval card for the user. `by` says how it ended: you, timeout, belayd-restarted. Never throws; no answer is a no. */
  ask(title: string, detail: string, signal?: AbortSignal): Promise<{ allow: boolean; by: string }>;
  push(type: string, data: object): void;
  /** How long one buddy step may take. */
  stepTimeoutMs?: number;
}

type Turn = { text: string; open: Set<string>; settle(r: { ok: boolean; text: string; why: string | null }): void };

export const threadFor = (runId: string, stepId: string) => `wf-${runId}-${stepId}`;

export class Workflows {
  private runs: WorkflowRun[] = [];
  private turns = new Map<string, Turn>();
  private cards = new Map<string, AbortController>();
  private driving = new Set<string>();
  private waiters = new Set<() => void>();
  private n = 0;
  private closed = false;

  constructor(private d: WorkflowDeps) {
    const saved = d.file ? readJson(d.file) : null;
    const list = saved && typeof saved.value === "object" && saved.value ? (saved.value as { runs?: unknown }).runs : null;
    if (Array.isArray(list)) this.runs = list.filter((r): r is WorkflowRun => !!r && typeof r === "object" && typeof (r as WorkflowRun).id === "string" && !!(r as WorkflowRun).def).slice(-MAX_KEPT);
  }

  private now() { return (this.d.now ?? (() => new Date()))().toISOString(); }
  private save() { if (this.d.file) writeJson(this.d.file, { runs: this.runs }); }
  private changed(run: WorkflowRun) { this.save(); this.d.push("workflow.updated", { run }); for (const w of [...this.waiters]) w(); }
  private log(run: WorkflowRun, step: string | null, text: string) { run.log.push({ at: this.now(), step, text: text.slice(0, 600) }); if (run.log.length > 500) run.log.splice(0, run.log.length - 500); }

  list(): WorkflowRun[] { return this.runs; }
  get(id: string): WorkflowRun | undefined { return this.runs.find((r) => r.id === id); }
  private live(r: WorkflowRun) { return r.status === "running" || r.status === "waiting"; }

  /** Is this agent thread a workflow worker's? Used to find its buddy and home folder. Works after a restart because the runs are saved. */
  threadInfo(thread: string): { runId: string; stepId: string; buddy: string; cap: Level | undefined } | null {
    if (!thread.startsWith("wf-")) return null;
    for (const r of this.runs) {
      if (!thread.startsWith(`wf-${r.id}-`)) continue;
      const stepId = thread.slice(`wf-${r.id}-`.length);
      const s = r.def.steps.flatMap((x) => (x.type === "parallel" ? x.steps : [x])).find((x) => x.id === stepId);
      if (s?.type === "buddy") return { runId: r.id, stepId, buddy: s.buddy, cap: s.level };
    }
    return null;
  }

  /** The level a worker thread runs at: its buddy's own, lowered by the step if the step asks. Other threads: unchanged. */
  levelFor(thread: string, buddyLevel: Level | undefined): Level | undefined {
    const info = this.threadInfo(thread);
    if (!info?.cap) return buddyLevel;
    return lowest(buddyLevel ?? "ask", info.cap);
  }

  // ---- starting ----
  start(text: string, format: "json" | "markdown", source: WorkflowRun["source"] = "workflow"): Result<WorkflowRun> {
    const p = parseWorkflow(text, format);
    if (!p.ok) return { ok: false, code: "invalid", why: p.why };
    return this.begin(p.def, source);
  }

  /** `belay orchestrate`: each worker is a one-step run, so it is saved, resumable and logged like any other. */
  spawn(workers: { buddy: string; prompt: string; level?: Level }[]): Result<WorkflowRun[]> {
    for (const w of workers) if (!this.d.buddy(w.buddy)) return { ok: false, code: "missing", why: `${w.buddy} is not on your crew` };
    if (this.runs.filter((r) => this.live(r)).length + workers.length > MAX_ACTIVE) return { ok: false, code: "invalid", why: `at most ${MAX_ACTIVE} workflows run at once` };
    const made: WorkflowRun[] = [];
    for (const w of workers) {
      const r = this.begin({ name: `${this.d.buddy(w.buddy)!.name}: ${w.prompt.replace(/\s+/g, " ").slice(0, 50)}`, steps: [{ id: "worker", type: "buddy", buddy: w.buddy, prompt: w.prompt, optional: false, ...(w.level ? { level: w.level } : {}) }] }, "orchestrate");
      if (!r.ok) return r as Result<never>;
      made.push(r.value);
    }
    return { ok: true, value: made };
  }

  private begin(def: WorkflowDef, source: WorkflowRun["source"]): Result<WorkflowRun> {
    const all = def.steps.flatMap((s) => (s.type === "parallel" ? s.steps : s.type === "buddy" ? [s] : []));
    const missing = all.find((s) => !this.d.buddy(s.buddy));
    if (missing) return { ok: false, code: "missing", why: `step ${missing.id}: ${missing.buddy} is not on your crew` };
    if (this.runs.filter((r) => this.live(r)).length >= MAX_ACTIVE) return { ok: false, code: "invalid", why: `at most ${MAX_ACTIVE} workflows run at once` };
    const steps: Record<string, StepResult> = {};
    const blank = (): StepResult => ({ status: "pending", output: null, why: null, startedAt: null, endedAt: null, by: null });
    for (const s of def.steps) { steps[s.id] = blank(); if (s.type === "parallel") for (const k of s.steps) steps[k.id] = blank(); }
    const run: WorkflowRun = { id: `wf${this.now().replace(/\D/g, "").slice(-7)}${(++this.n).toString(36)}`, name: def.name, source, def, status: "running", cursor: 0, steps, log: [], startedAt: this.now(), endedAt: null, why: null };
    this.log(run, null, `Started "${def.name}" with ${def.steps.length} step${def.steps.length === 1 ? "" : "s"}.`);
    this.runs.push(run);
    if (this.runs.length > MAX_KEPT) { const gone = this.runs.find((r) => !this.live(r)); if (gone) this.runs = this.runs.filter((r) => r !== gone); }
    this.changed(run);
    void this.drive(run);
    return { ok: true, value: run };
  }

  // ---- after a restart ----
  /** Carry on every run that was unfinished when belayd stopped. A step that was running starts again; an approval that was waiting is asked again. */
  resume() {
    for (const run of this.runs) {
      if (!this.live(run)) continue;
      for (const [id, r] of Object.entries(run.steps)) {
        if (r.status === "running") { run.steps[id] = { ...r, status: "pending", startedAt: null }; this.log(run, id, "belayd restarted: this step starts again."); }
        else if (r.status === "waiting") { run.steps[id] = { ...r, status: "pending", startedAt: null }; this.log(run, id, "belayd restarted: the old approval card was refused. Asking again."); }
      }
      run.status = "running";
      this.changed(run);
      void this.drive(run);
    }
  }

  /** belayd is quitting: nothing more is written, so every unfinished run is carried on by `resume()` next time. */
  close() { this.closed = true; for (const w of [...this.waiters]) w(); }

  cancel(id: string): Result<WorkflowRun> {
    const run = this.get(id);
    if (!run) return { ok: false, code: "missing", why: "no such workflow run" };
    if (!this.live(run)) return { ok: false, code: "invalid", why: "that run has already ended" };
    this.cards.get(run.id)?.abort();
    for (const [stepId, r] of Object.entries(run.steps)) if (r.status === "running" || r.status === "waiting") { run.steps[stepId] = { ...r, status: "failed", why: "cancelled", endedAt: this.now() }; const t = threadFor(run.id, stepId); this.turns.get(t)?.settle({ ok: false, text: "", why: "cancelled" }); this.d.stop(t); }
    run.status = "cancelled"; run.endedAt = this.now(); run.why = "You cancelled it.";
    this.log(run, null, "Cancelled.");
    this.changed(run);
    return { ok: true, value: run };
  }

  /** Resolves when every run has ended (or the time is up). */
  async wait(ids: string[], timeoutMs: number): Promise<{ runs: WorkflowRun[]; timedOut: boolean }> {
    const pick = () => ids.map((i) => this.get(i)).filter((r): r is WorkflowRun => !!r);
    const done = () => pick().every((r) => !this.live(r));
    if (done()) return { runs: pick(), timedOut: false };
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const check = () => { if (done() || this.closed) { clearTimeout(timer); this.waiters.delete(check); resolve({ runs: pick(), timedOut: !done() }); } };
      timer = setTimeout(() => { this.waiters.delete(check); resolve({ runs: pick(), timedOut: true }); }, timeoutMs);
      timer.unref?.();
      this.waiters.add(check);
    });
  }

  // ---- running ----
  private async drive(run: WorkflowRun) {
    if (this.driving.has(run.id)) return;
    this.driving.add(run.id);
    try {
      while (!this.closed && this.live(run)) {
        const step = run.def.steps[run.cursor];
        if (!step) return this.finish(run, "done", null);
        const out = await this.exec(run, step);
        if (this.closed || !this.live(run)) return;
        if (out.kind === "fail") return this.finish(run, "failed", out.why);
        if (out.kind === "stop") return this.finish(run, "done", out.why);
        run.cursor += 1 + (out.kind === "skip" ? out.n : 0);
        if (out.kind === "skip") for (const s of run.def.steps.slice(run.cursor - out.n, run.cursor)) this.mark(run, s.id, { status: "skipped" });
        run.status = "running";
        this.changed(run);
      }
    } finally { this.driving.delete(run.id); }
  }

  private finish(run: WorkflowRun, status: "done" | "failed", why: string | null) {
    if (this.closed) return;
    run.status = status; run.endedAt = this.now(); run.why = why;
    this.log(run, null, status === "done" ? `Finished${why ? `: ${why}` : "."}` : `Failed: ${why}`);
    this.changed(run);
  }

  private mark(run: WorkflowRun, id: string, patch: Partial<StepResult>) {
    const cur = run.steps[id] ?? { status: "pending", output: null, why: null, startedAt: null, endedAt: null, by: null };
    run.steps[id] = { ...cur, ...patch };
  }

  private async exec(run: WorkflowRun, step: WorkflowStep): Promise<{ kind: "next" } | { kind: "skip"; n: number } | { kind: "stop"; why: string } | { kind: "fail"; why: string }> {
    if (run.steps[step.id]?.status === "done") return { kind: "next" }; // finished before a restart
    if (step.type === "buddy") {
      const r = await this.runBuddy(run, step);
      return r.ok || step.optional ? { kind: "next" } : { kind: "fail", why: `step ${step.id} failed: ${r.why}` };
    }
    if (step.type === "parallel") {
      this.mark(run, step.id, { status: "running", startedAt: this.now() }); this.log(run, step.id, `Fan-out to ${step.steps.length} buddies.`); this.changed(run);
      const rs = await Promise.all(step.steps.map((k) => (run.steps[k.id]?.status === "done" ? Promise.resolve({ ok: true, why: null as string | null }) : this.runBuddy(run, k))));
      if (this.closed) return { kind: "next" };
      const bad = step.steps.find((k, i) => !rs[i]!.ok && !k.optional);
      const output = step.steps.map((k) => `${k.id}: ${run.steps[k.id]?.output ?? ""}`).join("\n\n").slice(0, OUTPUT_CHARS);
      this.mark(run, step.id, { status: bad ? "failed" : "done", output, why: bad ? `${bad.id} failed` : null, endedAt: this.now() });
      return bad ? { kind: "fail", why: `step ${bad.id} failed: ${rs[step.steps.indexOf(bad)]!.why}` } : { kind: "next" };
    }
    if (step.type === "condition") {
      const t = run.steps[step.step];
      const out = t?.output ?? "";
      const pass = step.test === "ok" ? t?.status === "done" : step.test === "failed" ? t?.status === "failed" : step.test === "equals" ? out.trim() === (step.value ?? "").trim() : out.toLowerCase().includes((step.value ?? "").toLowerCase());
      this.mark(run, step.id, { status: "done", output: pass ? "true" : "false", startedAt: this.now(), endedAt: this.now() });
      this.log(run, step.id, `${step.step} ${step.test}${step.value ? ` "${step.value.slice(0, 60)}"` : ""}: ${pass ? "yes" : "no"}.`);
      if (pass) return { kind: "next" };
      return step.otherwise === "skip" ? { kind: "skip", n: step.skip } : { kind: "stop", why: `condition ${step.id} was false, so the run stopped here` };
    }
    // approval
    this.mark(run, step.id, { status: "waiting", startedAt: this.now() });
    run.status = "waiting";
    this.log(run, step.id, `Waiting for you: ${step.title}`);
    this.changed(run);
    const ctl = new AbortController();
    this.cards.set(run.id, ctl);
    const a = await this.d.ask(`Workflow "${run.name.slice(0, 60)}" asks: ${step.title}`, (step.detail ?? "").slice(0, 600), ctl.signal);
    if (this.cards.get(run.id) === ctl) this.cards.delete(run.id);
    // You cancelled the run while its card was open: the cancel already wrote the step and the run; leave them alone.
    if (!this.live(run)) return { kind: "fail", why: "cancelled" };
    // belayd is quitting: the card was refused by the shutdown, not by you. Leave the step waiting so resume() asks again.
    if (this.closed) return { kind: "next" };
    this.mark(run, step.id, { status: a.allow ? "done" : "failed", by: a.by, endedAt: this.now(), why: a.allow ? null : `refused (${a.by})`, output: a.allow ? "allowed" : "refused" });
    this.log(run, step.id, a.allow ? "You allowed it." : `Refused (${a.by}).`);
    run.status = "running";
    return a.allow ? { kind: "next" } : { kind: "fail", why: `approval "${step.title}" was refused (${a.by})` };
  }

  private fill(run: WorkflowRun, prompt: string): { ok: true; text: string } | { ok: false; why: string } {
    let bad: string | null = null;
    const text = prompt.replace(/\{\{([a-z][a-z0-9-]{0,23})\}\}/g, (_, id: string) => {
      const r = run.steps[id];
      if (!r || (r.status !== "done" && r.status !== "failed")) { bad = `{{${id}}} has no result yet`; return ""; }
      return (r.output ?? "").slice(0, SUBST_CHARS);
    });
    return bad ? { ok: false, why: bad } : { ok: true, text };
  }

  private async runBuddy(run: WorkflowRun, step: BuddyStep): Promise<{ ok: boolean; why: string | null }> {
    const thread = threadFor(run.id, step.id);
    const prompt = this.fill(run, step.prompt);
    const end = (ok: boolean, output: string | null, why: string | null) => {
      if (this.closed) return { ok, why };
      this.mark(run, step.id, { status: ok ? "done" : "failed", output: output?.trim().slice(-OUTPUT_CHARS) ?? null, why, endedAt: this.now() });
      this.log(run, step.id, ok ? "Done." : `Failed: ${why}`);
      this.changed(run);
      return { ok, why };
    };
    if (!prompt.ok) return end(false, null, prompt.why);
    this.mark(run, step.id, { status: "running", startedAt: this.now(), why: null });
    this.log(run, step.id, `${this.d.buddy(step.buddy)?.name ?? step.buddy} starts${step.level ? ` (at most ${step.level})` : ""}.`);
    this.changed(run);
    const finished = new Promise<{ ok: boolean; text: string; why: string | null }>((resolve) => {
      const timeout = setTimeout(() => { this.d.stop(thread); settle({ ok: false, text: "", why: "took too long" }); }, this.d.stepTimeoutMs ?? 30 * 60_000);
      timeout.unref?.();
      const settle = (r: { ok: boolean; text: string; why: string | null }) => { clearTimeout(timeout); this.turns.delete(thread); resolve(r); };
      this.turns.set(thread, { text: "", open: new Set(), settle });
    });
    const sent = await this.d.send(thread, step.buddy, prompt.text);
    if (!sent.ok) { this.turns.get(thread)?.settle({ ok: false, text: "", why: sent.why }); }
    const r = await finished;
    return end(r.ok, r.text, r.why);
  }

  /** Every event of every agent thread comes here; only a live worker's turn counts. */
  observe(thread: string, e: AgentEvent) {
    const t = this.turns.get(thread);
    if (!t || this.closed) return;
    const info = this.threadInfo(thread);
    const run = info ? this.get(info.runId) : undefined;
    switch (e.kind) {
      case "text": t.text = (t.text + e.text).slice(-OUTPUT_CHARS); break;
      case "approval":
        t.open.add(e.id);
        if (run && info) { this.mark(run, info.stepId, { status: "waiting" }); this.log(run, info.stepId, `Needs you: ${e.title}`); run.status = "waiting"; this.changed(run); }
        break;
      case "approval.resolved":
        t.open.delete(e.id);
        if (!t.open.size && run && info) { this.mark(run, info.stepId, { status: "running" }); if (!Object.values(run.steps).some((s) => s.status === "waiting")) run.status = "running"; this.changed(run); }
        break;
      case "done":
        t.settle(e.reason === "end" ? { ok: true, text: t.text, why: null } : { ok: false, text: t.text, why: e.reason === "cancelled" ? "stopped before it finished" : e.message ?? "the agent reported an error" });
        break;
      default: break;
    }
  }
}
