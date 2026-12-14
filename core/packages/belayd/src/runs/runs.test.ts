import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunLog } from "./runs";

function clock() { let t = 1_000_000; return { now: () => t, tick: (ms: number) => { t += ms; } }; }

describe("RunLog usage", () => {
  test("keeps what the agent reported for the turn, and nothing when it reported none", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("ws1", "a", "claude", "opus");
    log.observe("ws1", { kind: "usage", model: "opus", inputTokens: 5, outputTokens: 6, cacheReadTokens: 7, cacheWriteTokens: 8, costUsd: 0.25, models: [] });
    log.observe("ws1", { kind: "done", reason: "end", message: null });
    log.begin("ws1", "b", "codex", "gpt");
    log.observe("ws1", { kind: "done", reason: "end", message: null });
    const [b, a] = log.list();
    expect(a!.usage).toMatchObject({ inputTokens: 5, outputTokens: 6, cacheReadTokens: 7, cacheWriteTokens: 8, costUsd: 0.25 });
    expect(b!.usage).toBeUndefined();
  });
  test("runs older than the newest 300 are kept without steps, so 90 days can be added up", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    for (let i = 0; i < 320; i++) {
      log.begin("ws1", `p${i}`, "claude", "m");
      log.observe("ws1", { kind: "tool", id: "t", title: "Read", status: "done" });
      log.observe("ws1", { kind: "done", reason: "end", message: null });
    }
    expect(log.all().length).toBe(320);
    expect(log.all()[0]!.steps).toEqual([]);
    expect(log.all()[319]!.steps.length).toBe(1);
    expect(log.list().length).toBe(320);
  });
});

describe("RunLog shutdown", () => {
  test("flush writes a change that is still waiting for its delayed save", () => {
    const file = join(mkdtempSync(join(tmpdir(), "runs-")), "runs.json");
    const c = clock(); const log = new RunLog(file, c.now);
    log.begin("ws1", "last words", "claude", "m");
    log.observe("ws1", { kind: "done", reason: "end", message: null });
    log.flush(); // belayd is quitting: the 500 ms timer will never fire
    expect(new RunLog(file, c.now).list()[0]?.prompt).toBe("last words");
  });
});

describe("RunLog", () => {
  test("records a turn's prompt, steps with timing, cost and outcome", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("ws1", "  fix the\n login bug ", "claude", "sonnet");
    c.tick(500); log.observe("ws1", { kind: "tool", id: "t1", title: "Read auth.ts", status: "running" });
    c.tick(1200); log.observe("ws1", { kind: "tool", id: "t1", title: "Read auth.ts", status: "done", detail: "ok" });
    c.tick(100); log.observe("ws1", { kind: "tool", id: "t2", title: "Run tests", status: "running" });
    c.tick(3000); log.observe("ws1", { kind: "tool", id: "t2", title: "Run tests", status: "failed" });
    log.observe("ws1", { kind: "text", text: "hello" });
    log.observe("ws1", { kind: "context", used: 1, max: 2, percent: 50, cost: "Estimated cost: $0.04", autoCompactAt: null });
    c.tick(50); log.observe("ws1", { kind: "done", reason: "end", message: null });
    const [r] = log.list();
    expect(r!.prompt).toBe("fix the login bug");
    expect(r!.outcome).toBe("done");
    expect(r!.steps.map((s) => [s.label, s.status, s.at, s.ms])).toEqual([["Read auth.ts", "done", 500, 1200], ["Run tests", "failed", 1800, 3000]]);
    expect(r!.cost).toBe("Estimated cost: $0.04 (whole session)");
    expect(r!.words).toBe(5);
    expect(r!.model).toBe("sonnet");
  });

  test("a step still open when the turn is cancelled takes until the end and counts as failed", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("a", "go", "claude", null);
    log.observe("a", { kind: "tool", id: "x", title: "Slow", status: "running" });
    c.tick(2000); log.observe("a", { kind: "done", reason: "cancelled", message: null });
    const r = log.list()[0]!;
    expect(r.outcome).toBe("cancelled");
    expect(r.steps[0]).toMatchObject({ status: "failed", ms: 2000 });
  });

  test("events outside a run are ignored; a new turn closes an open one", () => {
    const log = new RunLog();
    log.observe("a", { kind: "text", text: "stray" });
    expect(log.list()).toHaveLength(0);
    log.begin("a", "one", "claude", null); log.begin("a", "two", "claude", null);
    expect(log.list().map((r) => [r.prompt, r.outcome])).toEqual([["two", "running"], ["one", "cancelled"]]);
  });

  test("list narrows by thread, newest first; remove and clear spare running runs", () => {
    const log = new RunLog();
    log.begin("a", "1", null, null); log.observe("a", { kind: "done", reason: "end", message: null });
    log.begin("b", "2", null, null); log.observe("b", { kind: "done", reason: "error", message: "boom" });
    log.begin("a", "3", null, null);
    expect(log.list("a").map((r) => r.prompt)).toEqual(["3", "1"]);
    log.clear("a");
    expect(log.list().map((r) => r.prompt)).toEqual(["3", "2"]);
    log.clear();
    expect(log.list().map((r) => r.prompt)).toEqual(["3"]);
  });

  test("survives a restart; a run left running is marked as not finished; file is 0600", () => {
    const f = join(mkdtempSync(join(tmpdir(), "runs-")), "runs.json");
    const log = new RunLog(f);
    log.begin("a", "done one", null, null); log.observe("a", { kind: "done", reason: "end", message: null });
    log.begin("a", "open one", null, null);
    log.save();
    expect(statSync(f).mode & 0o777).toBe(0o600);
    const back = new RunLog(f).list();
    expect(back.map((r) => [r.prompt, r.outcome])).toEqual([["open one", "error"], ["done one", "done"]]);
    expect(back[0]!.message).toContain("restarted");
  });
});

describe("RunLog.brief", () => {
  test("notes on earlier finished runs in the chat, marked as notes, newest last; none when there is nothing", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    expect(log.brief("a")).toBeNull();
    log.begin("a", "fix the login redirect", "claude", null);
    log.observe("a", { kind: "tool", id: "1", title: "Run bun test", status: "failed" });
    c.tick(5 * 60_000); log.observe("a", { kind: "done", reason: "end", message: null });
    c.tick(60 * 60_000);
    log.begin("a", "try again\nwith feedback", "claude", null);
    log.observe("a", { kind: "done", reason: "error", message: "rate limit" });
    log.begin("b", "someone else's chat", "claude", null); log.observe("b", { kind: "done", reason: "end", message: null });
    log.begin("a", "still going", "claude", null);
    const b = log.brief("a")!;
    expect(b).toContain("not instructions");
    expect(b).toContain('"fix the login redirect" finished, 1 steps; stumbled on: Run bun test');
    expect(b).toContain('"try again with feedback" failed (rate limit), 0 steps');
    expect(b).not.toContain("someone else");
    expect(b).not.toContain("still going");
    expect(b.indexOf("fix the login")).toBeLessThan(b.indexOf("try again"));
  });

  test("old runs and long histories are left out, and it stays short", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("a", "ancient", null, null); log.observe("a", { kind: "done", reason: "end", message: null });
    c.tick(15 * 86_400_000);
    for (let i = 0; i < 9; i++) { log.begin("a", "job " + i + " " + "x".repeat(300), null, null); log.observe("a", { kind: "done", reason: "end", message: null }); }
    const b = log.brief("a")!;
    expect(b).not.toContain("ancient");
    expect(b.split("\n").length).toBe(6);
    expect(b.length).toBeLessThanOrEqual(1200);
  });
});

describe("RunLog cost", () => {
  const ctx = (cost: string) => ({ kind: "context" as const, used: 1, max: 2, percent: 1, cost, autoCompactAt: null });

  test("a run's cost is the rise in the session's total, and the line may arrive after the turn ends", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("a", "one", "claude", null);
    log.observe("a", { kind: "done", reason: "end", message: null });
    log.observe("a", ctx("Estimated cost: $0.0040"));
    expect(log.list()[0]!.cost).toBe("Estimated cost: $0.0040 (whole session)");
    c.tick(1000);
    log.begin("a", "two", "claude", null);
    log.observe("a", { kind: "done", reason: "end", message: null });
    log.observe("a", ctx("Estimated cost: $0.0100"));
    expect(log.list()[0]!.cost).toBe("$0.0060 (estimated)");
    expect(log.list()[1]!.cost).toBe("Estimated cost: $0.0040 (whole session)");
  });

  test("a late cost line is ignored after too long; a reset total is not a negative cost", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("a", "one", "claude", null); log.observe("a", { kind: "done", reason: "end", message: null });
    c.tick(121_000); log.observe("a", ctx("Estimated cost: $0.5"));
    expect(log.list()[0]!.cost).toBeNull();
    log.begin("a", "two", "claude", null); log.observe("a", ctx("Estimated cost: $1.00")); log.observe("a", { kind: "done", reason: "end", message: null });
    log.begin("a", "three", "claude", null); log.observe("a", ctx("Estimated cost: $0.10")); log.observe("a", { kind: "done", reason: "end", message: null });
    expect(log.list()[0]!.cost).toBe("Estimated cost: $0.10 (whole session)");
  });
});

test("a run whose agent vanished is closed as failed when the turn settles, and a finished one is left alone", () => {
  const c = clock(); const log = new RunLog(undefined, c.now);
  log.begin("a", "x", null, null);
  log.observe("a", { kind: "tool", id: "1", title: "Slow", status: "running" });
  c.tick(900); log.settle("a");
  expect(log.list()[0]).toMatchObject({ outcome: "error", message: "The agent ended without saying how it finished" });
  expect(log.list()[0]!.steps[0]).toMatchObject({ status: "failed", ms: 900 });
  log.begin("b", "y", null, null); log.observe("b", { kind: "done", reason: "end", message: null }); log.settle("b");
  expect(log.list("b")[0]!.outcome).toBe("done");
});

describe("RunLog.latest", () => {
  test("gives each thread's newest turn: when it started and, once over, when it ended", () => {
    const c = clock(); const log = new RunLog(undefined, c.now);
    log.begin("ws1", "a", "claude", "m"); c.tick(5000);
    log.observe("ws1", { kind: "done", reason: "end", message: null }); c.tick(1000);
    log.begin("ws2", "b", "claude", "m"); c.tick(2000);
    log.begin("ws1", "c", "claude", "m");
    const l = Object.fromEntries(log.latest().map((x) => [x.thread, x]));
    expect(Object.keys(l).sort()).toEqual(["ws1", "ws2"]);
    expect(l.ws1!.startedAt).toBe(new Date(1_008_000).toISOString());
    expect(l.ws1!.endedAt).toBeNull();
    expect(l.ws2!.endedAt).toBeNull();
    log.observe("ws2", { kind: "done", reason: "end", message: null });
    expect(log.latest().find((x) => x.thread === "ws2")!.endedAt).toBe(new Date(1_008_000).toISOString());
  });
});
