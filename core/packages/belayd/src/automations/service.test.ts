import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, AutomationSpec } from "@belay/protocol";
import { Automations, safeMode, type ExecDeps } from "./service";
import type { Run } from "../workspaces/git";

beforeAll(() => { process.env.TZ = "UTC"; });

let clock = new Date("2026-11-27T07:00:00Z");
const set = (s: string) => { clock = new Date(s); };

/** A fake agent side: records what was sent, and the test plays the agent's events back into the service. */
function fake(over: Partial<ExecDeps> = {}) {
  const sent: { workspaceId: string; engine: string; text: string; model?: string; mode?: string }[] = [];
  const emitted: { type: string; data: any }[] = [];
  let n = 0;
  const state = { busy: false, stopped: [] as string[], files: ["a.txt"], live: new Set<string>(["ws-exist1"]) };
  const exec: ExecDeps = {
    createWorkspace: async () => ({ ok: true, value: `ws-new${++n}` }),
    projectAlive: (id) => id === "proj",
    workspaceAlive: (id) => state.live.has(id) || id.startsWith("ws-new"),
    send: async (a) => (state.busy ? { ok: false, why: "6 agents are already working: wait for one to finish" } : (sent.push(a), { ok: true })),
    stop: (id) => (state.stopped.push(id), true),
    changed: async () => state.files,
    emit: (type, data) => emitted.push({ type, data }),
    ...over,
  };
  return { exec, sent, emitted, state };
}

const spec = (over: Partial<AutomationSpec> = {}): AutomationSpec => ({
  name: "Morning review", prompt: "Review what changed overnight", target: { kind: "project", projectId: "proj" },
  agent: { engine: "claude" }, trigger: { kind: "manual" }, enabled: true, limits: { maxRunsPerDay: 20, overlap: "skip" }, ...over,
});

let dir: string;
let f: ReturnType<typeof fake>;
let svc: Automations;
const mk = (file = join(dir, "automations.json")) => new Automations({ file, exec: f.exec, socketPath: "/tmp/h.sock", now: () => clock, run: async () => ({ code: 1, stdout: "", stderr: "" }), watch: () => ({ close() {} }) });
beforeEach(() => { set("2026-11-27T07:00:00Z"); dir = mkdtempSync(join(tmpdir(), "belayd-auto-")); f = fake(); svc = mk(); });

const settle = () => new Promise((r) => setTimeout(r, 5));
const agent = (ws: string, ...events: AgentEvent[]) => events.forEach((e) => svc.onAgentEvent(ws, e));
const done: AgentEvent = { kind: "done", reason: "end", message: null };
const text = (t: string): AgentEvent => ({ kind: "text", text: t });
const create = (over: Partial<AutomationSpec> = {}) => { const r = svc.create(spec(over)); if (!r.ok) throw new Error(r.why); return r.value; };

describe("modes", () => {
  test("only modes that ask are ever given", () => {
    expect(safeMode("claude", undefined)).toEqual({ ok: true, value: "manual" });
    expect(safeMode("opencode", undefined)).toEqual({ ok: true, value: undefined });
    expect(safeMode("claude", "plan")).toEqual({ ok: true, value: "plan" });
    for (const bad of ["bypassPermissions", "acceptEdits", "dontAsk", "auto", "full", "on-request"]) expect(safeMode("claude", bad).ok).toBe(false);
  });
  test("a spec with a skip-questions mode is refused, and the default asks", () => {
    const r = svc.create(spec({ agent: { engine: "claude", mode: "bypassPermissions" } }));
    expect(r.ok).toBe(false);
    expect(create().agent.mode).toBe("manual");
  });
});

describe("validation", () => {
  test("refuses a vague or impossible automation", () => {
    expect(svc.create(spec({ name: "  " })).ok).toBe(false);
    expect(svc.create(spec({ target: { kind: "project", projectId: "nope" } })).ok).toBe(false);
    expect(svc.create(spec({ target: { kind: "workspace", workspaceId: "ws-gone01" } })).ok).toBe(false);
    expect(svc.create(spec({ trigger: { kind: "schedule", catchUp: "once" } })).ok).toBe(false);
    expect(svc.create(spec({ trigger: { kind: "schedule", cron: "nonsense", catchUp: "once" } })).ok).toBe(false);
    expect(svc.create(spec({ trigger: { kind: "schedule", schedule: { kind: "every", minutes: 2 }, catchUp: "once" } })).ok).toBe(false);
    expect(svc.create(spec({ trigger: { kind: "files", path: "relative/dir", debounceMs: 2000 } })).ok).toBe(false);
  });
});

describe("a run", () => {
  test("makes a fresh workspace, sends the prompt, and records the agent's last message and the files it changed", async () => {
    const a = create();
    const r = await svc.trigger(a.id, "manual", "run now");
    if (!r.ok) throw new Error();
    expect(r.value.status).toBe("running");
    expect(r.value.workspaceId).toBe("ws-new1");
    expect(f.sent).toEqual([{ workspaceId: "ws-new1", engine: "claude", text: "Review what changed overnight", model: undefined, mode: "manual" }]);
    agent("ws-new1", text("Looked at "), text("3 commits."), done);
    await settle();
    const run = svc.runsOf(a.id)[0]!;
    expect(run.status).toBe("done");
    expect(run.outcome).toBe("Looked at 3 commits.");
    expect(run.files).toEqual(["a.txt"]);
    expect(run.endedAt).not.toBeNull();
    expect(f.emitted.some((e) => e.type === "automation.run.updated" && e.data.run.status === "done")).toBe(true);
  });

  test("an existing workspace is used as it is", async () => {
    const a = create({ target: { kind: "workspace", workspaceId: "ws-exist1" } });
    const r = await svc.trigger(a.id, "manual");
    expect(r.ok && r.value.workspaceId).toBe("ws-exist1");
  });

  test("a question puts the run in needs-you with the question, and answering returns it to running", async () => {
    const a = create();
    await svc.trigger(a.id, "manual");
    agent("ws-new1", { kind: "approval", id: "q1", title: "Run bun test?", detail: null, options: [{ id: "y", label: "Allow", allow: true }] });
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "needs-you", waiting: "Run bun test?" });
    expect(svc.state().automations[0]!.active?.status).toBe("needs-you");
    agent("ws-new1", { kind: "approval.resolved", id: "q1", allowed: true });
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "running", waiting: null });
  });

  test("an agent error fails the run with the agent's words; a stop ends it as stopped", async () => {
    const a = create();
    await svc.trigger(a.id, "manual");
    agent("ws-new1", { kind: "done", reason: "error", message: "rate limited" });
    await settle();
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "failed", note: "rate limited" });
    const r = await svc.trigger(a.id, "manual");
    if (!r.ok) throw new Error();
    expect(svc.stopRun(r.value.id)).toBe(true);
    expect(f.state.stopped).toEqual(["ws-new2"]);
    agent("ws-new2", { kind: "done", reason: "cancelled", message: null });
    await settle();
    expect(svc.runsOf(a.id)[0]!.status).toBe("stopped");
  });

  test("a failed workspace or send fails the run with the reason", async () => {
    f = fake({ createWorkspace: async () => ({ ok: false, why: "the repo has no commits yet" }) });
    svc = mk(join(dir, "b.json"));
    const a = create();
    await svc.trigger(a.id, "manual");
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "failed", note: "the repo has no commits yet" });
  });

  test("when no agent slot is free the run waits, then starts on the next tick (no workspace made twice)", async () => {
    const a = create();
    f.state.busy = true;
    const r = await svc.trigger(a.id, "manual");
    expect(r.ok && r.value.status).toBe("queued");
    expect(r.ok && r.value.workspaceId).toBe("ws-new1");
    f.state.busy = false;
    await svc.tick(clock);
    expect(svc.runsOf(a.id)[0]!.status).toBe("running");
    expect(f.sent.length).toBe(1);
    expect(svc.runsOf(a.id).length).toBe(1);
  });
});

describe("limits", () => {
  test("one at a time: a second trigger is skipped with a reason, and identical skips collapse", async () => {
    const a = create();
    await svc.trigger(a.id, "manual");
    await svc.trigger(a.id, "webhook", "x");
    await svc.trigger(a.id, "webhook", "x");
    const runs = svc.runsOf(a.id);
    expect(runs.length).toBe(2);
    expect(runs[0]).toMatchObject({ status: "skipped", note: "the last run is still going", repeat: 2 });
  });

  test("overlap queue: the next run starts when the first ends; only a few wait", async () => {
    const a = create({ limits: { maxRunsPerDay: 20, overlap: "queue" } });
    await svc.trigger(a.id, "manual");
    for (let i = 0; i < 5; i++) await svc.trigger(a.id, "webhook", `n${i}`);
    expect(svc.runsOf(a.id).filter((r) => r.status === "queued").length).toBe(3);
    expect(svc.runsOf(a.id).filter((r) => r.status === "skipped").length).toBe(1);
    agent("ws-new1", text("one"), done);
    await settle(); await settle();
    expect(f.sent.length).toBe(2);
    expect(svc.runsOf(a.id).filter((r) => r.status === "running").length).toBe(1);
  });

  test("max runs a day, counted from local midnight", async () => {
    const a = create({ limits: { maxRunsPerDay: 2, overlap: "skip" } });
    for (let i = 0; i < 2; i++) { const r = await svc.trigger(a.id, "manual"); if (!r.ok) throw new Error(); agent(r.value.workspaceId!, done); await settle(); }
    const third = await svc.trigger(a.id, "manual");
    expect(third.ok && third.value).toMatchObject({ status: "skipped", note: "reached its limit of 2 runs a day" });
    expect(svc.state().automations[0]!.runsToday).toBe(2);
    set("2026-11-28T00:05:00Z");
    const next = await svc.trigger(a.id, "manual");
    expect(next.ok && next.value.status).toBe("running");
  });

  test("switched off: triggers skip, but Run now still works", async () => {
    const a = create({ enabled: false });
    const t = await svc.trigger(a.id, "webhook");
    expect(t.ok && t.value.status).toBe("skipped");
    const m = await svc.trigger(a.id, "manual");
    expect(m.ok && m.value.status).toBe("running");
  });
});

describe("schedule triggers", () => {
  const weekdays = { kind: "schedule" as const, schedule: { kind: "daily" as const, time: "08:30", days: [1, 2, 3, 4, 5] }, catchUp: "once" as const };
  test("fires once at its time", async () => {
    const a = create({ trigger: weekdays });
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(0);
    set("2026-11-27T08:30:10Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(1);
    expect(svc.runsOf(a.id)[0]!.source).toBe("schedule");
    set("2026-11-27T08:30:25Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(1);
  });
  test("a sleep through the time makes one catch-up run, not a pile", async () => {
    const a = create({ trigger: weekdays });
    set("2026-11-27T20:00:00Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).map((r) => r.source)).toEqual(["catch-up"]);
    expect(svc.runsOf(a.id)[0]!.cause).toContain("missed 1");
  });
  test("catch-up off records the miss and does not run it, and does not repeat", async () => {
    const a = create({ trigger: { ...weekdays, catchUp: "skip" } });
    set("2026-11-27T20:00:00Z");
    await svc.tick(clock);
    set("2026-11-27T20:00:15Z");
    await svc.tick(clock);
    expect(f.sent.length).toBe(0);
    expect(svc.runsOf(a.id).length).toBe(1);
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "missed", note: "missed while the Mac was asleep (catch-up is off)" });
  });
  test("after a restart, a long sleep makes exactly one catch-up run and a second wake adds none", async () => {
    const a = create({ trigger: weekdays });
    svc.close();
    // Belay was not running (lid shut) from Friday morning to Monday 10:00; the weekday run at 08:30 Monday was missed too.
    set("2026-11-30T10:00:00Z");
    const woke = mk();
    await woke.tick(clock);
    set("2026-11-30T10:00:05Z");
    await woke.tick(clock);
    set("2026-11-30T10:00:10Z");
    await woke.tick(clock);
    const runs = woke.runsOf(a.id);
    expect(runs.map((r) => r.source)).toEqual(["catch-up"]);
    expect(runs[0]!.cause).toMatch(/^missed \d+ while the Mac was off or asleep/);
    expect(f.sent.length).toBe(1);
  });
  test("catch-up off: the miss shows as a missed run, once, and the next real time still runs", async () => {
    const a = create({ trigger: { ...weekdays, catchUp: "skip" } });
    set("2026-11-27T20:00:00Z");
    await svc.tick(clock);
    expect(svc.row(svc.get(a.id)!).last).toMatchObject({ status: "missed", source: "schedule" });
    expect(svc.row(svc.get(a.id)!).runsToday).toBe(0);
    set("2026-11-30T08:30:10Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).map((r) => r.status)).toEqual(["running", "missed"]);
    expect(f.sent.length).toBe(1);
  });
  test("a disabled automation owes nothing after the sleep", async () => {
    const a = create({ trigger: weekdays });
    svc.setEnabled(a.id, false);
    set("2026-11-30T10:00:00Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(0);
  });
  test("an every-N schedule counts from the last run", async () => {
    const a = create({ trigger: { kind: "schedule", schedule: { kind: "every", minutes: 60 }, catchUp: "once" } });
    set("2026-11-27T08:00:20Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(1);
    set("2026-11-27T08:30:00Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(1);
  });
  test("a one-off switches itself off after it ran", async () => {
    const a = create({ trigger: { kind: "schedule", schedule: { kind: "once", at: "2026-11-27T09:00:00.000Z" }, catchUp: "once" } });
    set("2026-11-27T09:00:10Z");
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(1);
    expect(svc.get(a.id)!.enabled).toBe(false);
  });
  test("the row says when it runs next", () => {
    const a = create({ trigger: weekdays });
    expect(a.when).toBe("weekdays 08:30");
    expect(a.next).toBe("2026-11-27T08:30:00.000Z");
  });
  test("switching on does not owe the time it was off", async () => {
    const a = create({ trigger: weekdays, enabled: false });
    set("2026-11-27T20:00:00Z");
    svc.setEnabled(a.id, true);
    await svc.tick(clock);
    expect(svc.runsOf(a.id).length).toBe(0);
  });
});

describe("git triggers", () => {
  test("the first look is a baseline; a moved branch or a new tag fires", async () => {
    let refs = "refs/heads/main\taaa111\nrefs/tags/v1\taaa111\n";
    const run: Run = async (argv) => argv[0] === "for-each-ref" ? { code: 0, stdout: refs, stderr: "" } : { code: 0, stdout: "Fix the thing\n", stderr: "" };
    svc = new Automations({ file: join(dir, "g.json"), exec: f.exec, socketPath: "/tmp/h.sock", now: () => clock, run, watch: () => ({ close() {} }) });
    const commit = (await svc.create(spec({ trigger: { kind: "git", repo: "/r", on: "commit", branch: "main" }, limits: { maxRunsPerDay: 20, overlap: "queue" } }))) as any;
    const tag = (await svc.create(spec({ name: "tags", trigger: { kind: "git", repo: "/r", on: "tag" } }))) as any;
    await svc.tick(clock);
    expect(f.sent.length).toBe(0);
    refs = "refs/heads/main\tbbb222\nrefs/heads/other\tccc333\nrefs/tags/v1\taaa111\nrefs/tags/v2\tbbb222\n";
    set("2026-11-27T07:01:00Z");
    await svc.tick(clock);
    expect(svc.runsOf(commit.value.id).map((r) => r.cause)).toEqual(["new commit on main (bbb222)"]);
    expect(svc.runsOf(tag.value.id).map((r) => r.cause)).toEqual(["new tag v2"]);
    expect(f.sent[0]!.text).toContain("<untrusted-data");
    expect(f.sent[0]!.text).toContain("Fix the thing");
  });
  test("polls at most every 30 seconds", async () => {
    let calls = 0;
    const run: Run = async () => (calls++, { code: 0, stdout: "", stderr: "" });
    svc = new Automations({ file: join(dir, "g.json"), exec: f.exec, socketPath: "/tmp/h.sock", now: () => clock, run, watch: () => ({ close() {} }) });
    svc.create(spec({ trigger: { kind: "git", repo: "/r", on: "commit" } }));
    await svc.tick(clock); await svc.tick(clock);
    set("2026-11-27T07:00:31Z");
    await svc.tick(clock);
    expect(calls).toBe(2);
  });
});

describe("persistence", () => {
  test("automations, secrets and history survive a restart; a run in flight becomes interrupted", async () => {
    const file = join(dir, "p.json");
    svc = mk(file);
    const a = create();
    const done1 = await svc.trigger(a.id, "manual");
    if (!done1.ok) throw new Error();
    agent("ws-new1", text("all fine"), done);
    await settle();
    await svc.trigger(a.id, "manual"); // left running
    const secret = svc.secretInfo(a.id)!.secret;
    svc.close();
    expect(statSync(file).mode & 0o777).toBe(0o600);

    const again = mk(file);
    expect(again.state().automations.map((x) => x.name)).toEqual(["Morning review"]);
    expect(again.secretInfo(a.id)!.secret).toBe(secret);
    const runs = again.runsOf(a.id);
    expect(runs.map((r) => r.status)).toEqual(["interrupted", "done"]);
    expect(runs[1]!.outcome).toBe("all fine");
    expect(again.state().automations[0]!.active).toBeNull();
  });
  test("the list never carries a secret", () => {
    create();
    expect(JSON.stringify(svc.state())).not.toMatch(/[0-9a-f]{48}/);
    expect(readFileSync(join(dir, "automations.json"), "utf8")).toMatch(/[0-9a-f]{48}/);
  });
  test("a damaged file starts empty rather than crashing", () => {
    expect(mk(join(dir, "missing.json")).state().automations).toEqual([]);
  });
});

describe("secrets", () => {
  test("authorize is exact; rotate invalidates the old one", () => {
    const a = create();
    const s = svc.secretInfo(a.id)!.secret;
    expect(svc.authorize(a.id, s)).toBe(true);
    expect(svc.authorize(a.id, s + "0")).toBe(false);
    expect(svc.authorize(a.id, null)).toBe(false);
    expect(svc.authorize("au-nope01", s)).toBe(false);
    const r = svc.rotate(a.id);
    expect(r.ok && r.value).not.toBe(s);
    expect(svc.authorize(a.id, s)).toBe(false);
  });
  test("the curl and CLI lines carry the socket and the secret", () => {
    const a = create();
    const i = svc.secretInfo(a.id)!;
    expect(i.curl).toContain("--unix-socket '/tmp/h.sock'");
    expect(i.curl).toContain(`/hook/${a.id}`);
    expect(i.cli).toContain("belay-trigger");
  });
});

describe("notifying", () => {
  test("a run that finishes with words, one with none, a question and a failure", async () => {
    const seen: any[] = [];
    svc = new Automations({ file: join(dir, "n.json"), exec: f.exec, socketPath: "/tmp/h.sock", now: () => clock, run: async () => ({ code: 1, stdout: "", stderr: "" }), watch: () => ({ close() {} }), notify: (c) => seen.push(c) });
    const a = create();
    await svc.trigger(a.id, "manual");
    agent("ws-new1", text("Found two stale branches"), done);
    await settle();
    expect(seen[0]).toMatchObject({ kind: "finished", routineId: a.id, result: "Found two stale branches", link: { automationId: a.id, workspaceId: "ws-new1" } });
    await svc.trigger(a.id, "manual");
    agent("ws-new2", done);
    await settle();
    expect(seen[1]).toMatchObject({ kind: "finished" });
    expect((seen[1].result ?? "").trim()).toBe("");
    await svc.trigger(a.id, "manual");
    agent("ws-new3", { kind: "approval", id: "ap1", title: "Run bun test?", detail: null, options: [{ id: "y", label: "Allow", allow: true }] });
    expect(seen[2]).toMatchObject({ kind: "approval", body: "Run bun test?", routineId: a.id });
    expect(svc.ownsWorkspace("ws-new3")).toBe(true);
    agent("ws-new3", { kind: "done", reason: "error", message: "it broke" });
    await settle();
    expect(seen[3]).toMatchObject({ kind: "failed", body: "it broke", routineId: a.id });
    expect(svc.ownsWorkspace("ws-new3")).toBe(false);
  });
});

test("removing an automation stops its run and forgets its history", async () => {
  const a = create();
  await svc.trigger(a.id, "manual");
  expect(svc.remove(a.id)).toBe(true);
  expect(f.state.stopped).toEqual(["ws-new1"]);
  expect(svc.state().automations).toEqual([]);
  expect(svc.runsOf(a.id)).toEqual([]);
});

describe("sleep and wake on a fake clock (T-08)", () => {
  const wake = (s: string) => { set(s); return svc.tick(clock); };
  test("cron: nine missed hourly runs while asleep make one catch-up, then nothing more", async () => {
    const a = create({ trigger: { kind: "schedule", cron: "0 * * * *", catchUp: "once" } });
    await wake("2026-11-27T08:00:30Z");
    expect(svc.runsOf(a.id).map((r) => r.source)).toEqual(["schedule"]);
    agent("ws-new1", text("ok"), done); await settle();
    await wake("2026-11-27T17:30:00Z"); // lid shut for hours
    await wake("2026-11-27T17:30:15Z");
    await wake("2026-11-27T17:30:30Z");
    expect(svc.runsOf(a.id).map((r) => r.source)).toEqual(["catch-up", "schedule"]);
    expect(svc.runsOf(a.id)[0]!.cause).toMatch(/^missed 9 /);
    expect(f.sent.length).toBe(2);
  });
  test("every N: waking long after it was due runs once, and the next one counts from the wake", async () => {
    const a = create({ trigger: { kind: "schedule", schedule: { kind: "every", minutes: 30 }, catchUp: "once" } });
    await wake("2026-11-27T07:30:10Z");
    agent("ws-new1", text("ok"), done); await settle();
    await wake("2026-11-27T12:00:00Z");
    expect(svc.runsOf(a.id)[0]!.source).toBe("catch-up");
    agent("ws-new2", text("ok"), done); await settle();
    await wake("2026-11-27T12:10:00Z");
    expect(svc.runsOf(a.id).length).toBe(2);
    expect(svc.row(svc.get(a.id)!).next).toBe("2026-11-27T12:30:00.000Z");
  });
  test("a wake just after the time (inside the grace) is on time, not a catch-up", async () => {
    const a = create({ trigger: { kind: "schedule", cron: "0 8 * * *", catchUp: "once" } });
    await wake("2026-11-27T08:01:30Z");
    expect(svc.runsOf(a.id).map((r) => r.source)).toEqual(["schedule"]);
  });
  test("a catch-up run tells you when it finishes, like any run", async () => {
    const seen: any[] = [];
    svc = new Automations({ file: join(dir, "c.json"), exec: f.exec, socketPath: "/tmp/h.sock", now: () => clock, run: async () => ({ code: 1, stdout: "", stderr: "" }), watch: () => ({ close() {} }), notify: (c) => seen.push(c) });
    const a = create({ trigger: { kind: "schedule", cron: "0 8 * * *", catchUp: "once" } });
    await wake("2026-11-27T20:00:00Z");
    agent("ws-new1", text("Summary ready"), done); await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: "finished", title: "Morning review finished", routineId: a.id });
  });
  test("the daily limit still holds for catch-up", async () => {
    const a = create({ trigger: { kind: "schedule", cron: "0 * * * *", catchUp: "once" }, limits: { maxRunsPerDay: 1, overlap: "skip" } });
    await wake("2026-11-27T08:00:30Z");
    agent("ws-new1", text("ok"), done); await settle();
    await wake("2026-11-27T17:30:00Z");
    expect(svc.runsOf(a.id)[0]).toMatchObject({ status: "skipped" });
    expect(f.sent.length).toBe(1);
  });
});

describe("gate command", () => {
  const gated = (code: number | null, seen: { argv: string[]; cwd?: string }[] = []) =>
    new Automations({ file: join(dir, "g.json"), exec: { ...f.exec, cwdOf: () => "/proj" }, socketPath: "/tmp/h.sock", now: () => clock, run: async () => ({ code: 1, stdout: "", stderr: "" }), watch: () => ({ close() {} }), gate: async (argv, cwd) => (seen.push({ argv, cwd }), { code }) });

  test("a gate that exits non-zero skips the run and says why; zero lets it run", async () => {
    const seen: { argv: string[]; cwd?: string }[] = [];
    const s = gated(1, seen);
    const a = s.create(spec({ gate: `git diff --quiet "origin main"` }));
    if (!a.ok) throw new Error(a.why);
    const r = await s.trigger(a.value.id, "schedule");
    expect(r.ok && r.value.status).toBe("skipped");
    expect(r.ok && r.value.note).toContain("gate command exited 1");
    expect(f.sent.length).toBe(0);
    expect(seen[0]).toEqual({ argv: ["git", "diff", "--quiet", "origin main"], cwd: "/proj" });
    const ok0 = gated(0);
    const b = ok0.create(spec({ gate: "true" }));
    if (!b.ok) throw new Error(b.why);
    await ok0.trigger(b.value.id, "schedule");
    expect(f.sent.length).toBe(1);
  });
  test("Run now ignores the gate; a gate that cannot start or times out skips", async () => {
    const s = gated(1);
    const a = s.create(spec({ gate: "false" }));
    if (!a.ok) throw new Error(a.why);
    const m = await s.trigger(a.value.id, "manual");
    expect(m.ok && m.value.status).not.toBe("skipped");
    const t = gated(null);
    const b = t.create(spec({ gate: "slow" }));
    if (!b.ok) throw new Error(b.why);
    const r = await t.trigger(b.value.id, "schedule");
    expect(r.ok && r.value.status).toBe("skipped");
    expect(r.ok && r.value.note).toContain("gate command");
  });
  test("an unbalanced quote is refused at save time", () => {
    expect(svc.create(spec({ gate: `echo "oops` })).ok).toBe(false);
  });
});

describe("delivery log", () => {
  test("keeps what each webhook delivery did, newest first, capped", () => {
    const a = create();
    for (let i = 0; i < 45; i++) svc.logDelivery(a.id, { status: i % 2 ? 401 : 202, event: "push", note: i % 2 ? "bad secret" : "matched", runId: null });
    const l = svc.deliveriesOf(a.id);
    expect(l.length).toBe(30);
    expect(l[0]!.status).toBe(202);
    expect(l[1]!.status).toBe(401);
    expect(svc.deliveriesOf("au-zzzzzz")).toEqual([]);
    svc.close();
    const again = mk();
    expect(again.deliveriesOf(a.id).length).toBe(30);
    svc.remove(a.id);
    expect(svc.deliveriesOf(a.id)).toEqual([]);
  });
});
