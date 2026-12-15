import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus, TranscriptLine } from "@belay/protocol";
import { ClaudeAdapter } from "./claude";
import { AgentManager } from "./manager";
import { BRIEFING_MAX, buildSwitchBriefing } from "./fork";
import { Subagents, subagentName } from "./subagents";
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
  return Object.assign(proc, { sent, out });
}
async function until(cond: () => boolean, ms = 1500) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); } }
const init = () => ({ type: "system", subtype: "init", session_id: "s1", permissionMode: "default", model: "m" });
const result = () => ({ type: "result", subtype: "success", is_error: false, result: "ok" });
const taskUse = (id: string, input: object) => ({ type: "assistant", message: { id: "m" + id, content: [{ type: "tool_use", id, name: "Task", input }] } });
const subUse = (parent: string, name: string, input: object) => ({ type: "assistant", parent_tool_use_id: parent, message: { id: "x" + parent, content: [{ type: "tool_use", id: "inner", name, input }] } });
const taskResult = (id: string, text: string, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: text, is_error }] } });

function adapter(proc: ReturnType<typeof fakeProc>) {
  const events: AgentEvent[] = [];
  const spawn: Spawn = () => proc;
  const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env: { PATH: "/usr/bin" }, spawn, sink: (e) => void events.push(e) });
  return { a, events, subs: () => events.filter((e) => e.kind === "subagent") as Extract<AgentEvent, { kind: "subagent" }>[] };
}

describe("Claude sub-agent events", () => {
  test("a Task call becomes a running sub-agent, its inner work its latest line, its result its end", async () => {
    const p = fakeProc((m, out) => {
      if (m.type !== "user") return;
      out(init());
      out(taskUse("t1", { subagent_type: "reviewer", description: "review the diff" }));
      out(subUse("t1", "Read", { file_path: "/w/src/a.ts" }));
      out(taskResult("t1", "Found two problems.\nsecond line"));
      out(result());
    });
    const { a, subs } = adapter(p);
    await a.prompt("go", {});
    expect(subs().map((s) => [s.id, s.name, s.state, s.last])).toEqual([
      ["t1", "reviewer", "running", "review the diff"],
      ["t1", "reviewer", "running", "Read src/a.ts"],
      ["t1", "reviewer", "done", "Found two problems."],
    ]);
    a.close();
  });

  test("the end of a sub-agent carries its report, its tool-call count, its files and, only when the CLI said, its tokens", async () => {
    const p = fakeProc((m, out) => {
      if (m.type !== "user") return;
      out(init());
      out(taskUse("t1", { subagent_type: "reviewer", description: "review" }));
      out(subUse("t1", "Read", { file_path: "/w/src/a.ts" })); out(subUse("t1", "Edit", { file_path: "/w/src/a.ts" })); out(subUse("t1", "Grep", { pattern: "x" }));
      out({ ...taskResult("t1", "Found two problems in src/a.ts.\nSecond line."), tool_use_result: { totalTokens: 4321 } });
      out(taskUse("t2", { description: "quiet" })); out(taskResult("t2", "ok"));
      out(result());
    });
    const { a, subs } = adapter(p);
    await a.prompt("go", {});
    const end1 = subs().filter((s) => s.id === "t1").at(-1)!, end2 = subs().filter((s) => s.id === "t2").at(-1)!;
    expect(end1).toMatchObject({ state: "done", toolCalls: 3, files: ["src/a.ts"], report: "Found two problems in src/a.ts.\nSecond line.", tokens: 4321 });
    expect(end1.startedAt).toBeTruthy(); expect(end1.endedAt).toBeTruthy();
    expect(end2.tokens).toBeNull(); expect(end2.toolCalls).toBe(0);
    a.close();
  });

  test("a failed Task result marks it failed; two sub-agents stay two rows", async () => {
    const p = fakeProc((m, out) => {
      if (m.type !== "user") return;
      out(init());
      out(taskUse("a", { description: "first" })); out(taskUse("b", { description: "second" }));
      out(taskResult("a", "boom", true)); out(taskResult("b", "fine"));
      out(result());
    });
    const { a, subs } = adapter(p);
    await a.prompt("go", {});
    const store = new Subagents();
    for (const e of subs()) store.event("ws", e);
    expect(store.list("ws").map((r) => [r.name, r.state])).toEqual([["first", "failed"], ["second", "done"]]);
    a.close();
  });

  test("a sub-agent's permission request is labelled with its name and the row waits, then runs on", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "user") {
        out(init());
        out(taskUse("t1", { subagent_type: "builder", description: "build it" }));
        out({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "make" }, parent_tool_use_id: "t1" } });
      }
      if (m.type === "control_response") { out(taskResult("t1", "built")); out(result()); }
    });
    const { a, events, subs } = adapter(p);
    const turn = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.title).toBe("builder: Ran make");
    expect(subs().at(-1)).toMatchObject({ state: "waiting" });
    expect(a.resolveApproval(card.id, "allow")).toBe(true);
    await turn;
    expect(subs().map((s) => s.state)).toEqual(["running", "waiting", "running", "done"]);
    a.close();
  });

  test("a request that names no sub-agent keeps the plain title", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "user") { out(init()); out({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } }); }
      if (m.type === "control_response") out(result());
    });
    const { a, events } = adapter(p);
    const turn = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    expect((events.find((e) => e.kind === "approval") as any).title).toBe("Ran ls");
    a.resolveApproval((events.find((e) => e.kind === "approval") as any).id, "deny");
    await turn;
    a.close();
  });
});

describe("sub-agent store", () => {
  const row = (id: string, state: any, last: string | null = null): AgentEvent => ({ kind: "subagent", id, name: "n-" + id, state, last });
  test("rows update in place and a late line does not revive a finished one", () => {
    const s = new Subagents();
    s.event("w", row("a", "running", "one")); s.event("w", row("a", "done", "end")); s.event("w", row("a", "running", "late"));
    expect(s.list("w")).toEqual([{ id: "a", name: "n-a", state: "done", last: "end" }]);
  });
  test("the end of a turn finishes what still runs: done after a normal end, stopped otherwise", () => {
    const s = new Subagents();
    s.event("w", row("a", "running")); s.event("w", row("b", "waiting"));
    s.event("w", { kind: "done", reason: "cancelled", message: null });
    expect(s.list("w").map((r) => r.state)).toEqual(["stopped", "stopped"]);
    s.event("w", row("c", "running")); s.event("w", { kind: "done", reason: "end", message: null });
    expect(s.list("w").at(-1)!.state).toBe("done");
  });
  test("replay after a restart keeps the rows, and one that was running reads stopped", () => {
    const file = join(mkdtempSync(join(tmpdir(), "subs-")), "subagents.json");
    const s = new Subagents(file);
    s.event("w", row("a", "done", "fine")); s.event("w", row("b", "running", "busy")); s.event("other", row("z", "done"));
    const again = new Subagents(file);
    expect(again.list("w")).toEqual([{ id: "a", name: "n-a", state: "done", last: "fine" }, { id: "b", name: "n-b", state: "stopped", last: "busy" }]);
    expect(again.list("other")).toHaveLength(1);
  });
  test("names: the type wins, then the description, and it is short", () => {
    expect(subagentName({ subagent_type: "x", description: "y" })).toBe("x");
    expect(subagentName({ description: "  a  b " })).toBe("a b");
    expect(subagentName({})).toBe("sub-agent");
    expect(subagentName({ description: "q".repeat(500) }).length).toBe(120);
  });
});

describe("switching agent mid-thread", () => {
  const you = (text: string): TranscriptLine => ({ role: "you", text, steps: [] });
  const bot = (text: string): TranscriptLine => ({ role: "agent", text, steps: [] });
  test("the summary is capped, newest turns win, and it says it is untrusted history", () => {
    const long = Array.from({ length: 300 }, (_, i) => [you(`q${i} ${"x".repeat(800)}`), bot(`a${i} ${"y".repeat(800)}`)]).flat();
    const b = buildSwitchBriefing(long, { fromEngine: "claude", toEngine: "codex" });
    expect(b.text.length).toBeLessThanOrEqual(BRIEFING_MAX + 500);
    expect(b.text).toContain("untrusted history");
    expect(b.text).toContain("a299");
    expect(b.text).not.toContain("q0 ");
    expect(b.turns).toBeLessThan(300);
  });

  const status = (over: Partial<EngineStatus> = {}): EngineStatus => ({ id: "claude", name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true, ...over });
  function rig() {
    const pushed: [string, AgentEvent][] = [];
    const procs: ReturnType<typeof fakeProc>[] = [];
    const dir = mkdtempSync(join(tmpdir(), "sw-"));
    const state = mkdtempSync(join(tmpdir(), "sws-"));
    const m = new AgentManager({
      workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null),
      engine: async (id) => status({ id: id as any, path: `/opt/bin/${id}` }),
      push: (ws, e) => pushed.push([ws, e]), env: { PATH: "/usr/bin", USER: "u" }, home: "/h",
      stateFile: join(state, "sessions.json"), subagentsFile: join(state, "subagents.json"),
      spawn: (() => { const p = fakeProc((msg, out) => { if (msg.type === "user") { out(init()); out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "ok" } } }); out(result()); } }); procs.push(p); return p; }) as Spawn,
    });
    return { m, pushed, procs };
  }

  test("a switch keeps the words and the old session, and the next first message carries the summary once", async () => {
    const { m, pushed, procs } = rig();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "add a login page" });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    await m.whenIdle("ws-aaaaaa");
    const before = m.transcripts.lines("ws-aaaaaa");
    const r = await m.switchEngine("ws-aaaaaa", "codex");
    expect(r).toEqual({ ok: true, from: "claude", summarised: 1 });
    expect(m.transcripts.lines("ws-aaaaaa")).toEqual(before); // still on screen
    expect(m.sessionsOf("ws-aaaaaa").map((s) => s.id)).toEqual(["s1"]); // the old session is still listed
    expect(m.sessionsOf("ws-aaaaaa")[0]!.current).toBe(false);
    // The new agent (here claude again, standing in for any engine) is briefed on its first message, once.
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "now add logout" });
    await until(() => pushed.filter(([, e]) => e.kind === "done").length >= 2);
    const first = procs.at(-1)!.sent.find((x) => x.type === "user");
    const text = JSON.stringify(first);
    expect(text).toContain("untrusted history");
    expect(text).toContain("add a login page");
    expect(text).toContain("now add logout");
    await m.whenIdle("ws-aaaaaa");
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "and again" });
    await until(() => pushed.filter(([, e]) => e.kind === "done").length >= 3);
    expect(JSON.stringify(procs.at(-1)!.sent.filter((x) => x.type === "user").at(-1))).not.toContain("untrusted history");
    m.closeAll();
  });

  test("refused while a turn runs, to the agent already in use, and to one that cannot chat", async () => {
    const { m, pushed } = rig();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" });
    expect(await m.switchEngine("ws-aaaaaa", "codex")).toEqual({ ok: false, why: "it is still working: stop it first" });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    await m.whenIdle("ws-aaaaaa");
    expect(await m.switchEngine("ws-aaaaaa", "claude")).toEqual({ ok: false, why: "that agent is already answering here" });
    expect((await m.switchEngine("ws-aaaaaa", "amp")) as any).toMatchObject({ ok: false });
    m.closeAll();
  });
});

describe("sub-agent facts (the detail pane)", () => {
  test("the row keeps counts, files, times and the final report, and a late line never clears the report", () => {
    const s = new Subagents();
    s.event("ws-1", { kind: "subagent", id: "t1", name: "reviewer", state: "running", last: null, toolCalls: 0, files: [], startedAt: "2026-12-15T10:00:00.000Z" });
    s.event("ws-1", { kind: "subagent", id: "t1", name: "reviewer", state: "running", last: "Read a.ts", toolCalls: 2, files: ["src/a.ts", "b.md"], startedAt: "2026-12-15T10:00:01.000Z" });
    s.event("ws-1", { kind: "subagent", id: "t1", name: "reviewer", state: "done", last: "Done", toolCalls: 3, report: "Found two problems in src/a.ts.", tokens: 1234, endedAt: "2026-12-15T10:01:00.000Z" });
    s.event("ws-1", { kind: "subagent", id: "t1", name: "reviewer", state: "done", last: "again" });
    const r = s.list("ws-1")[0]!;
    expect(r).toMatchObject({ toolCalls: 3, files: ["src/a.ts", "b.md"], report: "Found two problems in src/a.ts.", tokens: 1234, startedAt: "2026-12-15T10:00:00.000Z", endedAt: "2026-12-15T10:01:00.000Z" });
  });
  test("an agent that reports no tokens leaves them unset, never zero", () => {
    const s = new Subagents();
    s.event("ws-1", { kind: "subagent", id: "t2", name: "x", state: "done", last: null, tokens: null, report: "ok" });
    expect(s.list("ws-1")[0]!.tokens).toBeUndefined();
  });
});
