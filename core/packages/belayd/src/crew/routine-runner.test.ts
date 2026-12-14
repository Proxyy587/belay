// T-08: routines really run. A fake agent and a fake clock; no network, no real agent.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import type { Candidate } from "../notify/policy";
import { Routines } from "./routines";
import { RoutineRunner } from "./routine-runner";
import { RoutineRuns } from "./routine-runs";

function rig(over: { sendWhy?: string; full?: boolean; file?: string; start?: string } = {}) {
  let t = new Date(over.start ?? "2026-12-14T10:00:00Z").getTime();
  const now = () => new Date(t);
  const advance = (ms: number) => { t += ms; };
  const dir = mkdtempSync(join(tmpdir(), "rr-"));
  const routines = new Routines(now, join(dir, "routines.json"));
  const runs = new RoutineRuns(over.file ?? join(dir, "runs.json"), now);
  const sent: { thread: string; text: string }[] = [];
  const notices: Candidate[] = [];
  const emitted: string[] = [];
  const freshed: string[] = [];
  let busy = false; let lines = 10; let cost: string | null = null;
  const runner = new RoutineRunner({
    now, routines, runs,
    send: async (thread, text) => { if (over.sendWhy) return { ok: false, why: over.sendWhy, full: over.full }; sent.push({ thread, text }); lines += 2; return { ok: true }; },
    busy: () => busy, fresh: (th) => { freshed.push(th); return { ok: true }; }, lines: () => lines, sessionId: () => "sess-1", cost: () => cost,
    name: (b) => b.toUpperCase(), notify: (c) => notices.push(c), changed: () => {}, emit: (r) => emitted.push(`${r.id}:${r.result}`),
  });
  const ev = (thread: string, e: AgentEvent) => runner.observe(thread, e);
  const text = (thread: string, s: string) => ev(thread, { kind: "text", text: s });
  const done = (thread: string, reason: "end" | "error" | "cancelled" = "end", message: string | null = null) => ev(thread, { kind: "done", reason, message } as AgentEvent);
  return { runner, routines, runs, sent, notices, emitted, freshed, advance, now, dir, setBusy: (b: boolean) => { busy = b; }, setCost: (c: string | null) => { cost = c; }, text, done, ev };
}
const flush = () => new Promise((r) => setTimeout(r, 5));

describe("a due routine runs the goal in the buddy's chat and records it", () => {
  test("every 2 minutes: due, sent, recorded with start, end, result, last message, cost", async () => {
    const t = rig();
    t.routines.create("pip", "write the time to time.txt", { kind: "every", minutes: 2 });
    t.advance(60_000); t.runner.tick(); await flush();
    expect(t.sent).toEqual([]); // not yet
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.sent).toEqual([{ thread: "pip", text: "write the time to time.txt" }]);
    let run = t.runs.list()[0]!;
    expect(run).toMatchObject({ result: "running", trigger: "schedule", buddy: "pip", goal: "write the time to time.txt", lineStart: 10, sessionId: "sess-1" });
    t.text("pip", "Wrote the time. "); t.text("pip", "All done.");
    t.setCost("$0.01");
    t.done("pip");
    run = t.runs.list()[0]!;
    expect(run).toMatchObject({ result: "done", message: "Wrote the time. All done.", cost: "$0.01", why: null });
    expect(run.endedAt).not.toBeNull();
    expect(run.lineEnd).toBeGreaterThan(run.lineStart);
    expect(t.notices).toEqual([]); // a success is silent
  });
  test("three runs, three records, newest first", async () => {
    const t = rig();
    t.routines.create("pip", "tick", { kind: "every", minutes: 2 });
    for (let i = 0; i < 3; i++) { t.advance(121_000); t.runner.tick(); await flush(); t.text("pip", `run ${i}`); t.done("pip"); }
    expect(t.runs.list().map((r) => r.message)).toEqual(["run 2", "run 1", "run 0"]);
    expect(t.runs.list().every((r) => r.result === "done")).toBe(true);
  });
  test("Fresh mode starts a new chat each time; Continue does not", async () => {
    const f = rig(); f.routines.create("pip", "a", { kind: "every", minutes: 1 }, { mode: "fresh" });
    f.advance(61_000); f.runner.tick(); await flush();
    expect(f.freshed).toEqual(["pip"]);
    const c = rig(); c.routines.create("pip", "a", { kind: "every", minutes: 1 });
    c.advance(61_000); c.runner.tick(); await flush();
    expect(c.freshed).toEqual([]);
  });
});

describe("the Mac slept", () => {
  test("many missed runs run once, on wake, marked catch-up", async () => {
    const t = rig();
    t.routines.create("pip", "tick", { kind: "every", minutes: 2 });
    t.advance(3 * 3600_000); // asleep for three hours
    t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(1);
    expect(t.runs.list()[0]!.trigger).toBe("catch-up");
    t.done("pip");
    t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(1); // not once per missed slot
  });
});

describe("runs never overlap", () => {
  test("skip: the second is recorded as skipped with the reason, and nothing is sent", async () => {
    const t = rig();
    t.routines.create("pip", "slow", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(1);
    const [second, first] = t.runs.list();
    expect(first!.result).toBe("running");
    expect(second).toMatchObject({ result: "skipped", why: "Skipped: the last run was still going." });
  });
  test("queue: it waits and starts the moment the first ends, once at most", async () => {
    const t = rig();
    t.routines.create("pip", "slow", { kind: "every", minutes: 1 }, { overlap: "queue" });
    t.advance(61_000); t.runner.tick(); await flush();
    for (let i = 0; i < 3; i++) { t.advance(61_000); t.runner.tick(); await flush(); }
    expect(t.sent).toHaveLength(1);
    expect(t.runs.list()).toHaveLength(1);
    t.done("pip"); await flush();
    expect(t.sent).toHaveLength(2); // exactly one queued run, not three
    t.done("pip"); await flush();
    expect(t.sent).toHaveLength(2);
  });
  test("a buddy busy with something else is the same as a run in flight", async () => {
    const t = rig(); t.setBusy(true);
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(0);
    expect(t.runs.list()[0]).toMatchObject({ result: "skipped" });
    expect(t.runs.list()[0]!.why).toContain("busy");
  });
});

describe("waiting, failing and the notification policy", () => {
  test("a card makes the run 'waiting' and notifies once; answering it makes the run go on", async () => {
    const t = rig();
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.ev("pip", { kind: "approval", id: "ap-1", title: "Run sudo ls", detail: null, options: [] });
    expect(t.runs.list()[0]).toMatchObject({ result: "waiting", why: "Run sudo ls" });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toMatchObject({ kind: "approval", buddy: "pip", routineId: "r1", link: { workspaceId: "pip" } });
    expect(t.notices[0]!.link.routineRunId).toBe(t.runs.list()[0]!.id);
    t.ev("pip", { kind: "approval.resolved", id: "ap-1", allowed: false });
    expect(t.runs.list()[0]!.result).toBe("running");
    t.done("pip");
    expect(t.runs.list()[0]!.result).toBe("done");
  });
  test("a failed turn is a failed run with the reason, and a failure notice through the policy", async () => {
    const t = rig();
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.done("pip", "error", "Sign in to Claude Code to continue");
    expect(t.runs.list()[0]).toMatchObject({ result: "failed", why: "Sign in to Claude Code to continue" });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toMatchObject({ kind: "failed", routineId: "r1" });
  });
  test("a send that is refused is a failed run too", async () => {
    const t = rig({ sendWhy: "that buddy has no agent set up" });
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.runs.list()[0]).toMatchObject({ result: "failed", why: "that buddy has no agent set up" });
    expect(t.notices[0]!.kind).toBe("failed");
    expect(t.runner.owns("pip")).toBe(false);
  });
  test("no room for another agent right now is a skipped run, not a failure", async () => {
    const t = rig({ sendWhy: "6 agents are already working", full: true });
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.runs.list()[0]!.result).toBe("skipped");
    expect(t.notices).toEqual([]);
  });
  test("Stop is not announced as a failure", async () => {
    const t = rig();
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.done("pip", "cancelled");
    expect(t.runs.list()[0]!.result).toBe("failed");
    expect(t.notices).toEqual([]);
  });
  test("the agent's cost line that arrives just after the end still lands on the run", async () => {
    const t = rig();
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.done("pip");
    t.ev("pip", { kind: "context", cost: "$0.02" } as AgentEvent);
    expect(t.runs.list()[0]!.cost).toBe("$0.02");
  });
});

describe("Run now, pause, resume, delete", () => {
  test("Run now runs at once and leaves the schedule alone; paused routines do not run; deleted ones are gone", async () => {
    const t = rig();
    const r = t.routines.create("pip", "x", { kind: "every", minutes: 60 }); if (!r.ok) throw new Error();
    const run = await t.runner.runNow("r1");
    expect(run).toMatchObject({ trigger: "manual", result: "running" });
    expect(t.routines.get("r1")!.lastRunAt).toBeNull();
    t.done("pip");
    t.routines.setPaused("r1", true);
    t.advance(2 * 3600_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(1);
    t.routines.setPaused("r1", false);
    t.advance(2 * 3600_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(2);
    t.done("pip");
    t.routines.remove("r1"); t.runner.forget("r1");
    t.advance(2 * 3600_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(2);
    expect(t.runs.list("r1")).toHaveLength(2); // the record of what happened stays
  });
});

describe("what the app reads to keep the Mac awake", () => {
  test("busy while a run goes or one is due within 5 minutes; idle otherwise", async () => {
    const t = rig();
    expect(t.runner.activity()).toEqual({ busy: false, running: 0, nextRunAt: null, soon: false });
    t.routines.create("pip", "x", { kind: "every", minutes: 60 });
    expect(t.runner.activity()).toMatchObject({ busy: false, soon: false });
    t.advance(56 * 60_000);
    expect(t.runner.activity()).toMatchObject({ busy: true, soon: true });
    t.advance(5 * 60_000); t.runner.tick(); await flush();
    expect(t.runner.activity()).toMatchObject({ busy: true, running: 1 });
    t.done("pip");
    const a = t.runner.activity();
    expect(a).toMatchObject({ busy: false, running: 0, soon: false });
    expect(a.nextRunAt).not.toBeNull();
  });
});

describe("restart", () => {
  test("a run that was going when belayd stopped is closed as failed on the next start, never left running", async () => {
    const t = rig();
    t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.ev("pip", { kind: "approval", id: "ap-1", title: "Run sudo ls", detail: null, options: [] });
    const again = new RoutineRuns(join(t.dir, "runs.json"));
    expect(again.list()[0]).toMatchObject({ result: "failed", why: "Belay restarted before it finished" });
    expect(again.list().some((r) => r.result === "running" || r.result === "waiting")).toBe(false);
  });
});

const usage = (usd: number | null): AgentEvent => ({ kind: "usage", model: "m", inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: usd, models: [] });

describe("budgets (T-24): cost cap and daily run budget", () => {
  test("a run records the dollars the agent reported, summed", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.ev("pip", usage(0.02)); t.ev("pip", usage(0.03)); t.done("pip");
    expect(t.runs.list()[0]!.costUsd).toBeCloseTo(0.05);
  });
  test("an agent that reports no dollars leaves costUsd null", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.ev("pip", usage(null)); t.done("pip");
    expect(t.runs.list()[0]!.costUsd ?? null).toBeNull();
  });
  test("the run that reaches the cap pauses the routine with the reason and tells you; nothing more is sent", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { costCapUsd: 0.05 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.ev("pip", usage(0.06)); t.done("pip");
    const r = t.routines.get("r1")!;
    expect(r.paused).toBe(true);
    expect(r.pausedWhy).toContain("$0.06");
    expect(r.pausedWhy).toContain("$0.05");
    expect(t.notices.some((n) => n.routineId === "r1" && /paused/i.test(n.title))).toBe(true);
    t.advance(61_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(1);
  });
  test("under the cap it keeps running", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { costCapUsd: 1 });
    for (let i = 0; i < 3; i++) { t.advance(61_000); t.runner.tick(); await flush(); t.ev("pip", usage(0.1)); t.done("pip"); }
    expect(t.sent).toHaveLength(3);
    expect(t.routines.get("r1")!.paused).toBe(false);
  });
  test("a late cost line after the run ended still counts toward the cap", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { costCapUsd: 0.05 });
    t.advance(61_000); t.runner.tick(); await flush();
    t.done("pip");
    t.ev("pip", usage(0.2));
    expect(t.runs.list()[0]!.costUsd).toBeCloseTo(0.2);
    expect(t.routines.get("r1")!.paused).toBe(true);
  });
  test("the daily run budget: the run past it is not sent; the routine pauses and the history says why", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { maxRunsPerDay: 2 });
    for (let i = 0; i < 3; i++) { t.advance(61_000); t.runner.tick(); await flush(); t.done("pip"); }
    expect(t.sent).toHaveLength(2);
    const r = t.routines.get("r1")!;
    expect(r.paused).toBe(true);
    expect(r.pausedWhy).toContain("2 runs");
    expect(t.runs.list()[0]).toMatchObject({ result: "skipped" });
    expect(t.runs.list()[0]!.why).toContain("2 runs");
    expect(t.notices.some((n) => /paused/i.test(n.title))).toBe(true);
  });
  test("a new day starts a new budget", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { maxRunsPerDay: 1 });
    t.advance(61_000); t.runner.tick(); await flush(); t.done("pip");
    t.advance(25 * 3600_000); t.routines.setPaused("r1", false); t.runner.tick(); t.advance(61_000); t.runner.tick(); await flush();
    expect(t.sent).toHaveLength(2);
  });
  test("Run now is your own call: it is not blocked by the budget", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 60 }, { maxRunsPerDay: 1 });
    await t.runner.runNow("r1"); t.done("pip");
    await t.runner.runNow("r1"); t.done("pip");
    expect(t.sent).toHaveLength(2);
  });
  test("resuming clears the reason", async () => {
    const t = rig(); t.routines.create("pip", "x", { kind: "every", minutes: 1 }, { maxRunsPerDay: 1 });
    for (let i = 0; i < 2; i++) { t.advance(61_000); t.runner.tick(); await flush(); t.done("pip"); }
    expect(t.routines.get("r1")!.pausedWhy).toBeTruthy();
    t.routines.setPaused("r1", false);
    expect(t.routines.get("r1")!.pausedWhy ?? null).toBeNull();
  });
});
