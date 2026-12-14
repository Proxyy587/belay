// Queueing past the limit, run records, auto-resume after a restart, and forked threads (B-021, B-075, B-076), with fake Claude processes.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "./manager";
import { RunLog } from "../runs/runs";
import type { Proc, Spawn } from "./process";

type Out = (o: object) => void;
function fakeProc(handler: (msg: any, out: Out) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() {
    while (true) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  return Object.assign(proc, { sent, out });
}
const init = () => ({ type: "system", subtype: "init", session_id: "cs-1", permissionMode: "default", model: "claude-opus-5" });
const result = (over: object = {}) => ({ type: "result", subtype: "success", is_error: false, result: "ok", ...over });
async function until(cond: () => boolean, ms = 2000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}
const status = (id: string): EngineStatus => ({ id: id as any, name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true });

/** Each workspace gets its own fake process, which finishes a turn only when told to (`finish(ws)`). */
function rig(over: { max?: number; files?: boolean; dir?: string } = {}) {
  const dir = over.dir ?? mkdtempSync(join(tmpdir(), "mgr-"));
  const pushed: [string, AgentEvent][] = [];
  const procs = new Map<string, ReturnType<typeof fakeProc>>();
  const spawnsFor: string[] = [];
  let nowWs = "";
  const spawn: Spawn = (_cmd, opts) => {
    const ws = opts.cwd.split("/").pop()!;
    spawnsFor.push(ws);
    const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") out(init());
    });
    procs.set(ws, p);
    return p;
  };
  const folders: Record<string, string> = {};
  const path = (id: string) => (folders[id] ??= (() => { const d = join(dir, id); Bun.spawnSync(["mkdir", "-p", d]); return d; })());
  let loads = 0;
  const runs = new RunLog();
  const m = new AgentManager({
    workspacePath: (id) => path(id), engine: async (id) => status(id), push: (ws, e) => pushed.push([ws, e]), env: { PATH: "/usr/bin" }, home: "/h", spawn,
    maxRunning: over.max, stateFile: join(dir, "agent-sessions.json"), runs, prefsFile: join(dir, "prefs.json"),
    onLoad: () => { loads++; },
  });
  const finish = (ws: string, extra: object = {}) => procs.get(ws)!.out(result(extra));
  const kinds = (ws: string) => pushed.filter(([w]) => w === ws).map(([, e]) => e);
  void nowWs;
  return { m, runs, pushed, procs, finish, kinds, dir, spawnsFor, loads: () => loads };
}

describe("load carries each thread's real turn times", () => {
  test("a running thread says when its turn began; a finished one says when it ended; both survive in the run record", async () => {
    const r = rig({ max: 2 });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" }, { queue: true });
    await until(() => r.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    const a = r.m.load().turns.find((t) => t.workspaceId === "ws-a")!;
    expect(a.running).toBe(true);
    expect(a.endedAt).toBeNull();
    expect(Date.now() - Date.parse(a.startedAt)).toBeLessThan(5000);
    r.finish("ws-a");
    await until(() => r.m.load().running === 0);
    const b = r.m.load().turns.find((t) => t.workspaceId === "ws-a")!;
    expect(b.running).toBe(false);
    expect(b.startedAt).toBe(a.startedAt);
    expect(b.endedAt).not.toBeNull();
    r.m.closeAll();
  });
});

describe("queue past the limit", () => {
  test("a message over the limit waits, then starts by itself when a place frees, in order", async () => {
    const r = rig({ max: 1 });
    expect(await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" }, { queue: true })).toEqual({ ok: true });
    expect(await r.m.send({ workspaceId: "ws-b", engine: "claude", text: "two" }, { queue: true })).toEqual({ ok: true });
    expect(await r.m.send({ workspaceId: "ws-c", engine: "claude", text: "three" }, { queue: true })).toEqual({ ok: true });
    expect(r.m.load()).toMatchObject({ running: 1, limit: 1, queued: ["ws-b", "ws-c"] });
    expect(r.kinds("ws-b")).toContainEqual({ kind: "queued", position: 1 });
    expect(r.kinds("ws-c")).toContainEqual({ kind: "queued", position: 2 });
    expect(r.spawnsFor).toEqual(["ws-a"]);
    await until(() => r.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    r.finish("ws-a");
    await until(() => r.spawnsFor.includes("ws-b"));
    expect(r.spawnsFor).toEqual(["ws-a", "ws-b"]);
    expect(r.m.load().queued).toEqual(["ws-c"]);
    expect(r.kinds("ws-c")).toContainEqual({ kind: "queued", position: 1 });
    expect(r.kinds("ws-b")).toContainEqual({ kind: "queued", position: 0 });
    await until(() => r.procs.get("ws-b")!.sent.some((x) => x.type === "user"));
    r.finish("ws-b");
    await until(() => r.spawnsFor.includes("ws-c"));
    expect(r.m.transcripts.lines("ws-b")[0]).toMatchObject({ role: "you", text: "two" });
    r.m.closeAll();
  });

  test("without the queue flag it is still refused in words (races, rooms and helpers rely on it)", async () => {
    const r = rig({ max: 1 });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" });
    expect(((await r.m.send({ workspaceId: "ws-b", engine: "claude", text: "two" })) as any).why).toContain("1 agents are already working");
    r.m.closeAll();
  });

  test("a thread has one waiting message, and Stop takes it back", async () => {
    const r = rig({ max: 1 });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" }, { queue: true });
    await r.m.send({ workspaceId: "ws-b", engine: "claude", text: "two" }, { queue: true });
    expect(((await r.m.send({ workspaceId: "ws-b", engine: "claude", text: "again" }, { queue: true })) as any).why).toContain("already waiting");
    expect(r.m.stop("ws-b")).toBe(true);
    expect(r.m.load().queued).toEqual([]);
    expect(r.kinds("ws-b").at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
    r.m.closeAll();
  });

  test("raising the limit starts waiting messages at once", async () => {
    const r = rig({ max: 1 });
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" }, { queue: true });
    await r.m.send({ workspaceId: "ws-b", engine: "claude", text: "two" }, { queue: true });
    r.m.setMax(2);
    await until(() => r.spawnsFor.includes("ws-b"));
    expect(r.m.load()).toMatchObject({ running: 2, limit: 2, queued: [] });
    r.m.closeAll();
  });

  test("the shell hears about every change in load", async () => {
    const r = rig({ max: 1 });
    const before = r.loads();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "one" }, { queue: true });
    expect(r.loads()).toBeGreaterThan(before);
    r.m.closeAll();
  });
});

describe("run records", () => {
  test("a finished turn's run record carries what the agent reported", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "go" });
    await until(() => r.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    r.finish("ws-a", { model_usage_since_last_result: { "claude-opus-5": { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, costUSD: 0.123 } } });
    await until(() => r.runs.all().length === 1 && r.runs.all()[0]!.outcome !== "running");
    const run = r.runs.all()[0]!;
    expect(run).toMatchObject({ thread: "ws-a", engine: "claude", outcome: "done" });
    expect(run.usage).toMatchObject({ inputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40, costUsd: 0.123 });
    expect(run.usage!.models.map((m) => m.model)).toEqual(["claude-opus-5"]);
    r.m.closeAll();
  });

  test("a turn that reported nothing is still a run, with no figures", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "go" });
    await until(() => r.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    r.finish("ws-a");
    await until(() => r.runs.all().length === 1 && r.runs.all()[0]!.outcome !== "running");
    expect(r.runs.all()[0]!.usage).toBeUndefined();
    r.m.closeAll();
  });
});

describe("auto-resume after a restart", () => {
  const cut = async (mode?: string, over: { files?: boolean } = {}) => {
    const first = rig();
    await first.m.send({ workspaceId: "ws-a", engine: "claude", text: "build the thing", mode });
    await until(() => first.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    await until(() => first.pushed.some(([, e]) => e.kind === "started"));
    first.m.closeAll(); // belayd quits in the middle of the turn
    const again = rig({ dir: first.dir });
    return { first, again };
  };

  test("a turn cut off by quitting is picked up again on the same session, without a fake 'you' line", async () => {
    const { again } = await cut("default");
    expect(existsSync(join(again.dir, "agent-sessions-inflight.json"))).toBe(true);
    const picked = await again.m.resumeInterrupted();
    expect(picked).toEqual(["ws-a"]);
    await until(() => again.procs.get("ws-a")?.sent.some((x) => x.type === "user") ?? false);
    const text = again.procs.get("ws-a")!.sent.find((x) => x.type === "user").message.content[0].text;
    expect(text).toContain("Belay was restarted");
    expect(again.kinds("ws-a")).toContainEqual({ kind: "resumed", message: expect.stringContaining("carried on") });
    expect(again.m.transcripts.lines("ws-a").filter((l) => l.role === "you").length).toBe(0); // the resume adds no words of yours
    again.m.closeAll();
  });

  test("without a saved session the last message is sent again as it was", async () => {
    const first = rig();
    await first.m.send({ workspaceId: "ws-a", engine: "claude", text: "build the thing" });
    first.m.closeAll(); // closed before the agent ever said who it was
    const again = rig({ dir: first.dir });
    expect(await again.m.resumeInterrupted()).toEqual(["ws-a"]);
    await until(() => again.procs.get("ws-a")?.sent.some((x) => x.type === "user") ?? false);
    expect(again.procs.get("ws-a")!.sent.find((x) => x.type === "user").message.content[0].text).toBe("build the thing");
    again.m.closeAll();
  });

  test("a turn that ended normally is not resumed", async () => {
    const r = rig();
    await r.m.send({ workspaceId: "ws-a", engine: "claude", text: "x" });
    await until(() => r.procs.get("ws-a")!.sent.some((x) => x.type === "user"));
    r.finish("ws-a");
    await until(() => r.runs.all().length === 1 && r.runs.all()[0]!.outcome !== "running");
    await until(() => r.m.load().running === 0);
    r.m.closeAll();
    const again = rig({ dir: r.dir });
    expect(await again.m.resumeInterrupted()).toEqual([]);
  });

  test("switched off, nothing resumes; a mode that never asks is never resumed unattended", async () => {
    const off = await cut("default");
    off.again.m.setAutoResume(false);
    expect(await off.again.m.resumeInterrupted()).toEqual([]);
    const again2 = rig({ dir: off.first.dir });
    expect(again2.m.load().autoResume).toBe(false); // remembered across restarts
    const full = await cut("bypassPermissions");
    expect(await full.again.m.resumeInterrupted()).toEqual([]);
  });

  test("an old interruption (over a day) is left alone", async () => {
    const { again } = await cut("default");
    expect(await again.m.resumeInterrupted(Date.now() + 25 * 3_600_000)).toEqual([]);
  });
});

describe("forked threads", () => {
  test("the first message carries the briefing once, the words so far are the thread's history", async () => {
    const r = rig();
    r.m.seedFork("ws-f", [{ role: "you", text: "earlier", steps: [] }, { role: "agent", text: "did it", steps: [] }], "BRIEFING: earlier work");
    expect(r.m.transcripts.lines("ws-f").length).toBe(2);
    await r.m.send({ workspaceId: "ws-f", engine: "claude", text: "carry on" });
    await until(() => r.procs.get("ws-f")!.sent.some((x) => x.type === "user"));
    const first = r.procs.get("ws-f")!.sent.find((x) => x.type === "user").message.content[0].text as string;
    expect(first).toContain("BRIEFING: earlier work");
    expect(first.endsWith("carry on")).toBe(true);
    expect(r.m.transcripts.lines("ws-f").at(-1 - 1)).toMatchObject({ role: "agent" }); // history intact, plus your new line after
    r.finish("ws-f");
    await until(() => r.m.load().running === 0);
    await r.m.send({ workspaceId: "ws-f", engine: "claude", text: "second" });
    await until(() => r.procs.get("ws-f")!.sent.filter((x) => x.type === "user").length === 2);
    expect(r.procs.get("ws-f")!.sent.filter((x) => x.type === "user")[1].message.content[0].text).toBe("second");
    r.m.closeAll();
  });

  test("the briefing survives a restart before the first message", async () => {
    const r = rig();
    r.m.seedFork("ws-f", [], "BRIEFING X");
    const again = rig({ dir: r.dir });
    await again.m.send({ workspaceId: "ws-f", engine: "claude", text: "go" });
    await until(() => again.procs.get("ws-f")!.sent.some((x) => x.type === "user"));
    expect(again.procs.get("ws-f")!.sent.find((x) => x.type === "user").message.content[0].text).toContain("BRIEFING X");
    again.m.closeAll();
  });
});
