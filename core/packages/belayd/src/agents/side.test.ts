import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "./manager";
import { buildSideBriefing, SIDE_TURNS } from "./fork";
import { cleanChore, commitPrompt, titlePrompt } from "./chores";
import { Router } from "../router/router";
import type { Proc, Spawn } from "./process";

type Out = (o: object) => void;
function fakeProc(handler: (msg: any, out: Out) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null, ended = false, resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited };
  return Object.assign(proc, { sent });
}
async function until(cond: () => boolean, ms = 2000) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); } }
const status = (over: Partial<EngineStatus> = {}): EngineStatus => ({ id: "claude", name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true, ...over });
const userText = (m: any): string => JSON.stringify(m);

/** A fake Claude Code: answers "answer to <last words>"; a message containing "ask" first raises a permission request. */
function rig(over: { commands?: string[]; router?: Router } = {}) {
  const pushed: [string, AgentEvent][] = [];
  const procs: ReturnType<typeof fakeProc>[] = [];
  const spawns: string[][] = [];
  const dir = mkdtempSync(join(tmpdir(), "side-"));
  const state = mkdtempSync(join(tmpdir(), "sides-"));
  let n = 0;
  const spawn: Spawn = ((cmd: string[]) => {
    spawns.push(cmd);
    const id = ++n;
    const p = fakeProc((m, out) => {
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: `sess-${id}`, permissionMode: "default", model: "m" });
        if (userText(m).includes("please ask")) out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm -rf x" } } });
        else {
          out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: `answer ${id}` } } });
          out({ type: "result", subtype: "success", is_error: false, result: "ok" });
        }
      }
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    });
    procs.push(p);
    return p;
  }) as Spawn;
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null),
    engine: async (id) => status({ id: id as any, path: `/opt/bin/${id}` }),
    push: (ws, e) => pushed.push([ws, e]), env: { PATH: "/usr/bin", USER: "u" }, home: "/h", spawn,
    stateFile: join(state, "sessions.json"), subagentsFile: join(state, "subagents.json"), router: over.router, choreTimeoutMs: 1500,
    control: async () => new Map([["i", { commands: (over.commands ?? []).map((name) => ({ name, description: "", argumentHint: null })) }]]) as any,
  });
  const doneCount = (ws?: string) => pushed.filter(([w, e]) => e.kind === "done" && (!ws || w === ws)).length;
  return { m, pushed, procs, spawns, dir, doneCount };
}

const talk = async (r: ReturnType<typeof rig>, text: string) => {
  const before = r.doneCount("ws-aaaaaa");
  expect(await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text })).toEqual({ ok: true });
  await until(() => r.doneCount("ws-aaaaaa") > before);
  await r.m.whenIdle("ws-aaaaaa");
};

describe("side chats", () => {
  test("a side question is answered under its own id, read-only, and the thread stays exactly as it was", async () => {
    const r = rig();
    await talk(r, "add a login page");
    const before = JSON.stringify(r.m.transcripts.lines("ws-aaaaaa"));
    const sessionsBefore = JSON.stringify(r.m.sessionsOf("ws-aaaaaa"));
    const res = await r.m.side("ws-aaaaaa", "what did you name the route?");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.engine).toBe("claude");
    await until(() => r.doneCount(res.sideId) > 0);
    // Events for the answer carry the side id; the thread got none of them.
    const mine = r.pushed.filter(([w]) => w === res.sideId).map(([, e]) => e);
    expect(mine.some((e) => e.kind === "text" && e.text === "answer 2")).toBe(true);
    expect(r.pushed.filter(([w, e]) => w === "ws-aaaaaa" && e.kind === "text" && e.text === "answer 2")).toHaveLength(0);
    // Read-only: Claude runs in plan mode, with no Belay tools offered.
    expect(r.spawns[1]!.join(" ")).toContain("plan");
    // The parent's words, sessions and saved session id are untouched.
    expect(JSON.stringify(r.m.transcripts.lines("ws-aaaaaa"))).toBe(before);
    expect(JSON.stringify(r.m.sessionsOf("ws-aaaaaa"))).toBe(sessionsBefore);
    expect(r.m.transcripts.lines(res.sideId)).toEqual([]);
    r.m.closeAll();
  });

  test("it is briefed with the last turns as untrusted history, then the question", async () => {
    const r = rig();
    await talk(r, "add a login page");
    const res = await r.m.side("ws-aaaaaa", "what did you name the route?");
    if (!res.ok) throw new Error(res.why);
    const first = JSON.stringify(r.procs[1]!.sent.find((x) => x.type === "user"));
    expect(first).toContain("untrusted history");
    expect(first).toContain("add a login page");
    expect(first).toContain("what did you name the route?");
    expect(first).toContain("read-only");
    r.m.closeAll();
  });

  test("a side chat is allowed while the thread itself is working, and does not stop it", async () => {
    const r = rig();
    await talk(r, "first");
    // Hold the next parent turn open by asking for permission.
    expect(await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "please ask" })).toEqual({ ok: true });
    await until(() => r.pushed.some(([w, e]) => w === "ws-aaaaaa" && e.kind === "approval"));
    const res = await r.m.side("ws-aaaaaa", "quick one");
    expect(res.ok).toBe(true);
    expect(r.m.state("ws-aaaaaa").state).toBe("blocked");
    r.m.stop("ws-aaaaaa");
    r.m.closeAll();
  });

  test("anything the side session asks to do is refused, never allowed", async () => {
    const r = rig();
    await talk(r, "hello");
    const res = await r.m.side("ws-aaaaaa", "please ask to delete things");
    if (!res.ok) throw new Error(res.why);
    await until(() => r.doneCount(res.sideId) > 0);
    const reply = r.procs[1]!.sent.find((x) => x.type === "control_response");
    expect(reply.response.response.behavior).toBe("deny");
    r.m.closeAll();
  });

  test("one at a time per thread: a new question throws the old one away; discard keeps nothing", async () => {
    const r = rig();
    await talk(r, "hello");
    const a = await r.m.side("ws-aaaaaa", "one"); const b = await r.m.side("ws-aaaaaa", "two");
    if (!a.ok || !b.ok) throw new Error("refused");
    expect(a.sideId).not.toBe(b.sideId);
    expect(r.m.discardSide(a.sideId)).toBe(false); // already gone
    expect(r.m.discardSide(b.sideId)).toBe(true);
    expect(r.m.sideParent(b.sideId)).toBe("ws-aaaaaa"); // late events still know where they belong
    expect(r.m.sessionsOf(b.sideId)).toEqual([]);
    r.m.closeAll();
  });

  test("refusals say why: nothing to ask about yet, a thread that is gone, an agent with no read-only mode", async () => {
    const r = rig();
    expect(await r.m.side("ws-aaaaaa", "q")).toEqual({ ok: false, why: "send a message in this thread first, so there is an agent to ask" });
    await talk(r, "hello");
    expect(await r.m.side("ws-bbbbbb", "q")).toMatchObject({ ok: false });
    r.m.closeAll();
  });

  test("the briefing keeps only the last turns", () => {
    const lines = Array.from({ length: 20 }, (_, i) => [{ role: "you" as const, text: `question ${i}`, steps: [] }, { role: "agent" as const, text: `reply ${i}`, steps: [] }]).flat();
    const b = buildSideBriefing(lines);
    expect(b).toContain(`question ${20 - SIDE_TURNS}`);
    expect(b).not.toContain(`question ${19 - SIDE_TURNS} `);
    expect(b).toContain("reply 19");
  });
});

describe("/goal pass-through", () => {
  test("goes to an agent that lists a goal command, as typed", async () => {
    const r = rig({ commands: ["compact", "goal"] });
    expect(await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "/goal ship the login page" })).toEqual({ ok: true });
    await until(() => r.doneCount() > 0);
    expect(JSON.stringify(r.procs[0]!.sent.find((x) => x.type === "user"))).toContain("/goal ship the login page");
    r.m.closeAll();
  });
  test("an agent without one says so, and nothing is sent", async () => {
    const r = rig({ commands: ["compact"] });
    const res = await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "/goal ship it" });
    expect(res).toMatchObject({ ok: false });
    expect((res as any).why).toContain("has no /goal command");
    expect(r.procs).toHaveLength(0);
    const codex = await r.m.send({ workspaceId: "ws-aaaaaa", engine: "codex", text: "/goal ship it" });
    expect((codex as any).why).toContain("Codex has no /goal command");
    r.m.closeAll();
  });
  test("other slash commands and plain words are not touched", async () => {
    const r = rig({ commands: [] });
    expect(await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "the goal is to ship" })).toEqual({ ok: true });
    await until(() => r.doneCount() > 0);
    r.m.closeAll();
  });
});

describe("chore model", () => {
  test("the router keeps a chore slot; unset is null; an older shell's policy does not wipe it; null clears it", () => {
    const dir = mkdtempSync(join(tmpdir(), "rt-"));
    const file = join(dir, "router.json");
    const r = new Router(file);
    expect(r.chore()).toBeNull();
    const base = r.get();
    r.set({ ...base, chore: { engine: "claude", model: "haiku" } });
    expect(r.chore()).toEqual({ engine: "claude", model: "haiku" });
    const { chore: _c, ...older } = r.get();
    r.set({ ...older, enabled: true }); // no `chore` key: an older shell
    expect(r.chore()).toEqual({ engine: "claude", model: "haiku" });
    expect(new Router(file).chore()).toEqual({ engine: "claude", model: "haiku" }); // saved
    r.set({ ...r.get(), chore: null });
    expect(r.chore()).toBeNull();
  });

  test("a chore runs on the chore model in a read-only child, returns its words and leaves nothing behind", async () => {
    const r = rig();
    await talk(r, "fix the login bug");
    const got = await r.m.chore("ws-aaaaaa", "Write a title.", { engine: "claude", model: "claude-haiku-5-5" });
    expect(got).toEqual({ ok: true, text: "answer 2" });
    expect(r.spawns[1]!.join(" ")).toContain("claude-haiku-5-5");
    expect(r.spawns[1]!.join(" ")).toContain("plan");
    expect(r.m.sessionsOf("ws-aaaaaa")).toHaveLength(1);
    expect(r.m.transcripts.lines("ws-aaaaaa").map((l) => l.role)).toEqual(["you", "agent"]);
    r.m.closeAll();
  });

  test("with no chore model, the thread's own last model is used", async () => {
    const r = rig();
    expect(await r.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi", model: "claude-opus-5" })).toEqual({ ok: true });
    await until(() => r.doneCount() > 0); await r.m.whenIdle("ws-aaaaaa");
    await r.m.chore("ws-aaaaaa", "Write a title.", null);
    expect(r.spawns[1]!.join(" ")).toContain("claude-opus-5");
    r.m.closeAll();
  });

  test("prompts share only your own words or file names and counts; answers are cleaned", () => {
    const t = titlePrompt([{ role: "you", text: "fix   the login\nbug", steps: [] }, { role: "agent", text: "SECRET REPLY", steps: [] }])!;
    expect(t).toContain("fix the login bug");
    expect(t).not.toContain("SECRET");
    expect(titlePrompt([])).toBeNull();
    const c = commitPrompt([{ path: "src/a.ts", status: "modified" }], 3, 1)!;
    expect(c).toContain("src/a.ts"); expect(c).toContain("+3 -1");
    expect(commitPrompt([], 0, 0)).toBeNull();
    expect(cleanChore("title", "Title: \"Fix the login bug.\"\nextra")).toBe("Fix the login bug");
    expect(cleanChore("commit", "```\nfix: stop the login loop\n\nWhy.\n```")).toBe("fix: stop the login loop\n\nWhy.");
    expect(cleanChore("commit", "x".repeat(200))!.split("\n")[0]!.length).toBe(72);
    expect(cleanChore("title", "  ")).toBeNull();
  });
});
