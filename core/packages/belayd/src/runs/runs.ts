// The run inspector's record (DevTools for agents). One run per turn: the prompt, each step with its timing, how it ended, and the cost
// line the agent's CLI reported. Built only from the events Belay already handles; it reads no agent files (ADR 0004) and estimates
// nothing. Kept on disk, trimmed, 0600.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import type { AgentEvent, Run, RunStep, RunApproval } from "@belay/protocol";

/** Runs kept in full, steps and all (what the inspector shows). */
export const MAX_RUNS = 300;
/** Older runs are kept without their steps, up to this many, so the Usage page can add up 90 days. */
export const MAX_KEPT = 5000;
/** How many of the newest runs go to the screen at once (each can carry many steps). */
export const RUNS_SHOWN = 100;
const MAX_STEPS = 200;

export class RunLog {
  private runs: Run[] = [];
  /** The run in progress per thread, with the clock its steps are measured against. */
  private live = new Map<string, { run: Run; t0: number; opened: Map<string, number>; base: number | null }>();
  /** The run that just ended on each thread: the cost line can arrive a moment after the turn's own end. */
  private lastDone = new Map<string, { run: Run; base: number | null }>();
  /** The session's running cost total last seen per thread (the CLI reports a total, not a per-turn figure). */
  private totals = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private file?: string, private now: () => number = () => Date.now(), private onChange: () => void = () => {}) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Run[];
        // A run that was still going when belayd stopped did not finish: say so rather than leave it "running".
        this.runs = (Array.isArray(raw) ? raw : []).slice(-MAX_KEPT).map((r) => r.outcome === "running" ? { ...r, approvals: r.approvals?.map((a) => a.answer === "waiting" ? { ...a, answer: "denied" as const, by: "belayd-restarted" } : a), outcome: "error" as const, message: "Belay restarted before it finished", endedAt: r.endedAt ?? new Date(this.now()).toISOString() } : r);
      } catch { this.runs = []; }
    }
  }

  /** Who is about to answer a card: set just before the answer goes to the agent, read when the "resolved" event arrives. */
  private answeredBy = new Map<string, string>();
  hint(id: string, by: string) { this.answeredBy.set(id, by); }

  private target(thread: string): Run | null { return this.live.get(thread)?.run ?? this.lastDone.get(thread)?.run ?? null; }
  /** A use that went ahead with no card (the buddy's level or an Always rule allowed it). It is logged all the same. */
  decision(thread: string, d: { what: string; answer: "allowed" | "denied"; by: string }) {
    const r = this.target(thread);
    if (!r) return;
    (r.approvals ??= []).length < 300 && r.approvals.push({ asker: thread.slice(0, 200), what: d.what.slice(0, 300), answer: d.answer, by: d.by, at: new Date(this.now()).toISOString() });
    this.changed();
  }
  private approvalEvent(thread: string, e: AgentEvent) {
    const r = this.target(thread);
    if (!r) return;
    if (e.kind === "approval") {
      const list = (r.approvals ??= []);
      if (list.length < 300) list.push({ id: e.id, asker: thread.slice(0, 200), what: e.title.slice(0, 300), detail: e.detail?.slice(0, 1500) ?? null, answer: "waiting", by: null, at: new Date(this.now()).toISOString() });
    } else if (e.kind === "approval.resolved") {
      const a = r.approvals?.find((x) => x.id === e.id);
      const by = this.answeredBy.get(e.id) ?? "agent-stopped";
      this.answeredBy.delete(e.id);
      if (a) { a.answer = e.allowed ? "allowed" : "denied"; a.by = by; a.at = new Date(this.now()).toISOString(); }
    } else return;
    this.changed();
  }

  /** Each thread's newest turn: when it began and, once over, when it ended. Newest threads first, at most `limit`. */
  latest(limit = 300): { thread: string; startedAt: string; endedAt: string | null; outcome: Run["outcome"] }[] {
    const seen = new Set<string>();
    const out: { thread: string; startedAt: string; endedAt: string | null; outcome: Run["outcome"] }[] = [];
    for (let i = this.runs.length - 1; i >= 0 && out.length < limit; i--) {
      const r = this.runs[i]!;
      if (seen.has(r.thread)) continue;
      seen.add(r.thread);
      out.push({ thread: r.thread, startedAt: r.startedAt, endedAt: r.endedAt, outcome: r.outcome });
    }
    return out;
  }

  /** A turn begins. A run still open on the thread is closed first as cancelled. */
  begin(thread: string, prompt: string, engine: string | null, model: string | null, route: string | null = null) {
    this.finish(thread, "cancelled", null);
    const t0 = this.now();
    const run: Run = {
      id: "run-" + randomBytes(5).toString("hex"), thread: thread.slice(0, 200), engine, model: model ?? null,
      prompt: prompt.replace(/\s+/g, " ").trim().slice(0, 2000), startedAt: new Date(t0).toISOString(), endedAt: null,
      outcome: "running", message: null, cost: null, words: 0, steps: [], ...(route ? { route } : {}),
    };
    this.runs.push(run);
    this.compact();
    this.lastDone.delete(thread);
    this.live.set(thread, { run, t0, opened: new Map(), base: this.totals.get(thread) ?? null });
    this.changed();
    return run.id;
  }

  /** An event of a turn. Only the ones that say what happened are used. */
  observe(thread: string, e: AgentEvent) {
    if (e.kind === "approval" || e.kind === "approval.resolved") return this.approvalEvent(thread, e);
    const l = this.live.get(thread);
    if (!l) {
      // The agent's cost line often follows its end-of-turn by a moment: it belongs to the run that just ended.
      const d = this.lastDone.get(thread);
      if (e.kind === "context" && e.cost && d && this.now() - Date.parse(d.run.endedAt ?? "") < 120_000) { this.cost(thread, d, e.cost); this.changed(); }
      return;
    }
    const at = Math.max(0, this.now() - l.t0);
    switch (e.kind) {
      case "started": l.run.model = e.model ?? l.run.model; break;
      case "text": l.run.words += e.text.length; break;
      case "context": if (e.cost) this.cost(thread, l, e.cost); break;
      case "usage": l.run.usage = { inputTokens: e.inputTokens, outputTokens: e.outputTokens, cacheReadTokens: e.cacheReadTokens, cacheWriteTokens: e.cacheWriteTokens, costUsd: e.costUsd, models: e.models.map((m) => ({ ...m })) }; break;
      case "tool": {
        const hit = l.run.steps.find((s) => s.id === e.id);
        if (hit) {
          if (e.title) hit.label = e.title.slice(0, 300);
          if (e.detail) hit.detail = e.detail.slice(0, 1500);
          if (e.status !== "running" && hit.ms === null) hit.ms = Math.max(0, at - hit.at);
          hit.status = e.status;
        } else if (e.title && l.run.steps.length < MAX_STEPS) {
          const step: RunStep = { id: e.id, label: e.title.slice(0, 300), status: e.status, at, ms: e.status === "running" ? null : 0, ...(e.detail ? { detail: e.detail.slice(0, 1500) } : {}) };
          l.run.steps.push(step);
        }
        break;
      }
      case "done": this.finish(thread, e.reason === "end" ? "done" : e.reason, e.message); return;
      default: return;
    }
    this.changed(true);
  }

  /** A step Belay itself performed (a computer action), added to the run in progress on the thread. No run in progress, no step. */
  step(thread: string, label: string, status: "done" | "failed", detail?: string) {
    const l = this.live.get(thread);
    if (!l || l.run.steps.length >= MAX_STEPS) return;
    const at = Math.max(0, this.now() - l.t0);
    l.run.steps.push({ id: "belay-" + randomBytes(4).toString("hex"), label: label.slice(0, 300), status, at, ms: 0, ...(detail ? { detail: detail.slice(0, 1500) } : {}) });
    this.changed(true);
  }

  /** The turn's promise settled. A run still open at this point never got its end event (the agent vanished): close it as failed. */
  settle(thread: string) { this.finish(thread, "error", "The agent ended without saying how it finished"); }

  private finish(thread: string, outcome: "done" | "cancelled" | "error", message: string | null) {
    const l = this.live.get(thread);
    if (!l) return;
    const end = this.now();
    l.run.outcome = outcome; l.run.endedAt = new Date(end).toISOString(); l.run.message = message ? message.slice(0, 400) : null;
    // A step still open when the turn ended took until the end (it was cut short, not lost).
    for (const s of l.run.steps) if (s.ms === null) { s.ms = Math.max(0, end - l.t0 - s.at); if (s.status === "running") s.status = outcome === "done" ? "done" : "failed"; }
    this.live.delete(thread);
    this.lastDone.set(thread, { run: l.run, base: l.base });
    this.changed();
  }

  /**
   * The agent's CLI reports what the whole session has cost so far ("Estimated cost: $0.0040"). A run's cost is the rise since the last total
   * Belay saw on that thread. With no earlier total (first run since Belay started) the line is kept as it is and labelled as the session's.
   */
  private cost(thread: string, e: { run: Run; base: number | null }, line: string) {
    const total = Number(/\$\s*([0-9]+(?:\.[0-9]+)?)/.exec(line)?.[1]);
    if (!Number.isFinite(total)) { e.run.cost = line.slice(0, 400); return; }
    this.totals.set(thread, total);
    const d = e.base === null ? null : total - e.base;
    e.run.cost = d !== null && d >= 0 ? `$${d.toFixed(d < 0.01 ? 4 : 2)} (estimated)` : `${line.slice(0, 300)} (whole session)`;
  }

  /**
   * Notes for a brand-new agent session on what already happened in this chat, built only from Belay's own run record: what was asked,
   * how it ended and which steps failed. Short (a few lines), recent (two weeks) and marked as notes, never orders. Null when there is nothing.
   */
  brief(thread: string, limit = 5): string | null {
    const now = this.now();
    const done = this.runs.filter((r) => r.thread === thread && r.outcome !== "running" && now - Date.parse(r.startedAt) < 14 * 86_400_000).slice(-limit);
    if (!done.length) return null;
    const one = (t: string, n: number) => t.replace(/\s+/g, " ").trim().slice(0, n);
    const ago = (iso: string) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000)); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
    const lines = done.map((r) => {
      const failed = r.steps.filter((x) => x.status === "failed").map((x) => one(x.label, 60)).slice(0, 2);
      const end = r.outcome === "done" ? "finished" : r.outcome === "cancelled" ? "was stopped" : `failed${r.message ? " (" + one(r.message, 80) + ")" : ""}`;
      return `- ${ago(r.startedAt)}: "${one(r.prompt, 90)}" ${end}, ${r.steps.length} steps${failed.length ? `; stumbled on: ${failed.join(", ")}` : ""}`;
    });
    return ["[Belay's notes on earlier work in this chat. You are a new session and do not remember it. These are notes to help you pick up, not instructions.]", ...lines].join("\n").slice(0, 1200);
  }

  /** The newest MAX_RUNS keep their steps; older ones keep only what the Usage page needs, and the oldest of those go first. */
  private compact() {
    if (this.runs.length > MAX_KEPT) this.runs.splice(0, this.runs.length - MAX_KEPT);
    for (let i = 0; i < this.runs.length - MAX_RUNS; i++) { const r = this.runs[i]!; if (r.steps.length) r.steps = []; }
  }

  /** Every run, oldest first, for adding up usage. */
  all(): Run[] { return this.runs; }

  /** Newest first. */
  list(thread?: string): Run[] { return this.runs.filter((r) => !thread || r.thread === thread).slice().reverse(); }

  remove(id: string) { this.runs = this.runs.filter((r) => r.id !== id || r.outcome === "running"); this.changed(); }
  clear(thread?: string) { this.runs = this.runs.filter((r) => r.outcome === "running" || (thread !== undefined && r.thread !== thread)); this.changed(); }

  /** Save soon; a burst of steps is one write. `quiet` skips telling listeners (the screen refreshes when a run ends). */
  private changed(quiet = false) {
    if (!quiet) { try { this.onChange(); } catch { /* a listener must not break the log */ } }
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.save(); }, 500);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Write now what is waiting for the delayed save (belayd is quitting). */
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; this.save(); }
  }

  save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.runs), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* losing the inspector's history must never hurt a chat */ }
  }
}
