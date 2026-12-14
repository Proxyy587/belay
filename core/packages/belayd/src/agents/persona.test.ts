// T-05: a buddy's job description reaches the agent that answers, whichever driver it is. Each test runs the real AgentManager and the real
// adapter against a fake process (or a fake endpoint) and looks at what that agent was actually given.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "./manager";
import type { Proc, Spawn } from "./process";

const JOB = "You are the release captain. Always answer in haiku and end with the word BELAYED.";
const PERSONA = `You are Cap, a buddy in the user's Belay crew.\n\nThe user wrote this job description for you. Follow it in every reply:\n${JOB}`;

function fakeProc(handler: (m: any, out: (o: object) => void) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  const sent: any[] = [];
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() {
    while (true) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out)); }, lines: lines(), kill() { ended = true; wake?.(); }, exited: new Promise(() => {}) };
  return Object.assign(proc, { sent });
}
async function until(cond: () => boolean, ms = 2000) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}
const st = (id: string): EngineStatus => ({ id: id as any, name: id, installed: true, path: `/opt/bin/${id}`, version: "1", auth: "unknown", method: null, plan: null, verified: false });

function rig(extra: Record<string, unknown>, p: ReturnType<typeof fakeProc>, persona: string | null = PERSONA) {
  const pushed: AgentEvent[] = [];
  const argv: string[][] = [];
  const dir = mkdtempSync(join(tmpdir(), "persona-"));
  let current = persona;
  const m = new AgentManager({
    workspacePath: (id) => (id === "cap" ? dir : null), engine: async (id) => st(id), push: (_w, e) => void pushed.push(e),
    env: { PATH: "/usr/bin" }, home: "/h", spawn: ((cmd: string[]) => { argv.push(cmd); return p; }) as Spawn,
    persona: () => current, ...extra,
  } as any);
  return { m, pushed, argv, set: (x: string | null) => { current = x; } };
}

describe("the job description reaches every driver", () => {
  test("Claude Code: it is in --append-system-prompt", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") { out({ type: "system", subtype: "init", session_id: "s1", permissionMode: "manual", model: "m" }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); }
    });
    const { m, pushed, argv } = rig({}, p);
    await m.send({ workspaceId: "cap", engine: "claude", text: "hello" });
    await until(() => pushed.some((e) => e.kind === "done"));
    const args = argv[0]!;
    const i = args.indexOf("--append-system-prompt");
    expect(i).toBeGreaterThan(-1);
    expect(args[i + 1]).toBe(PERSONA);
    m.closeAll?.();
  });

  test("Claude Code: with Belay's tools lent, the tool note and the job description are both there", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    });
    const tools = { server: { issue: () => "tok", list: () => [], invoke: async () => "" }, command: ["belay"], socketPath: "/s", note() {} };
    const { m, pushed, argv } = rig({ tools }, p);
    await m.send({ workspaceId: "cap", engine: "claude", text: "hello" });
    await until(() => pushed.some((e) => e.kind === "done"));
    const prompt = argv[0]![argv[0]!.indexOf("--append-system-prompt") + 1]!;
    expect(prompt).toContain("belay` tool server");
    expect(prompt).toContain(JOB);
  });

  test("Claude Code: a changed description starts a fresh process with the new text, same conversation", async () => {
    const procs: ReturnType<typeof fakeProc>[] = [];
    const p = () => {
      const x = fakeProc((m, out) => {
        if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
        if (m.type === "user") { out({ type: "system", subtype: "init", session_id: "s1", permissionMode: "manual", model: "m" }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); }
      });
      procs.push(x);
      return x;
    };
    const pushed: AgentEvent[] = [];
    const argv: string[][] = [];
    const dir = mkdtempSync(join(tmpdir(), "persona-"));
    let text: string | null = PERSONA;
    const mgr = new AgentManager({ workspacePath: () => dir, engine: async (id: string) => st(id), push: (_w: string, e: AgentEvent) => void pushed.push(e), env: { PATH: "/usr/bin" }, home: "/h", spawn: ((c: string[]) => { argv.push(c); return p(); }) as Spawn, persona: () => text, stateFile: join(dir, "state.json") } as any);
    await mgr.send({ workspaceId: "cap", engine: "claude", text: "one" });
    await until(() => pushed.filter((e) => e.kind === "done").length === 1);
    await new Promise((r) => setTimeout(r, 30));
    text = "NEW JOB TEXT";
    await mgr.send({ workspaceId: "cap", engine: "claude", text: "two" });
    await until(() => argv.length === 2);
    expect(argv[1]![argv[1]!.indexOf("--append-system-prompt") + 1]).toBe("NEW JOB TEXT");
    expect(argv[1]).toContain("--resume");
    // The agent is also told in words that the job changed, so its earlier answers in the history are not copied.
    const lastUser = procs[1]!.sent.find((x: any) => x.type === "user");
    expect(JSON.stringify(lastUser)).toContain("job description was just changed");
    expect(JSON.stringify(lastUser)).toContain("NEW JOB TEXT");
  });

  test("Codex: it is the thread's developerInstructions, with no tools lent too", async () => {
    const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ id: m.id, result });
      if (m.method === "initialize") return reply({ userAgent: "belay/0.143.0 (Mac OS; arm64)", codexHome: "/h/.codex" });
      if (m.method === "thread/start") return reply({ thread: { id: "th" }, model: "m" });
      if (m.method === "turn/start") { reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status: "completed" } } }); }
    });
    const { m, pushed } = rig({}, p);
    await m.send({ workspaceId: "cap", engine: "codex", text: "hello" });
    await until(() => pushed.some((e) => e.kind === "done"));
    const start = p.sent.find((x) => x.method === "thread/start");
    expect(start.params.developerInstructions).toBe(PERSONA);
  });

  test("an ACP agent (preset): it leads the first message, once", async () => {
    const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: {} });
      if (m.method === "session/new") return reply({ sessionId: "s1", configOptions: [] });
      if (m.method === "session/prompt") reply({ stopReason: "end_turn" });
    });
    const { m, pushed } = rig({}, p);
    await m.send({ workspaceId: "cap", engine: "opencode", text: "hello" });
    await until(() => pushed.filter((e) => e.kind === "done").length === 1);
    await new Promise((r) => setTimeout(r, 30));
    await m.send({ workspaceId: "cap", engine: "opencode", text: "again" });
    await until(() => pushed.filter((e) => e.kind === "done").length === 2);
    const prompts = p.sent.filter((x) => x.method === "session/prompt").map((x) => x.params.prompt[0].text as string);
    expect(prompts[0]).toContain(JOB);
    expect(prompts[0]).toEndWith("hello");
    expect(prompts[1]).toBe("again");
  });

  test("an ACP agent the user added (x-): same", async () => {
    const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: {} });
      if (m.method === "session/new") return reply({ sessionId: "s1", configOptions: [] });
      if (m.method === "session/prompt") reply({ stopReason: "end_turn" });
    });
    const custom = { get: (id: string) => (id === "x-mine" ? { id, name: "Mine", command: ["mine", "acp"] } : undefined), env: () => ({}) };
    const { m, pushed } = rig({ custom }, p);
    await m.send({ workspaceId: "cap", engine: "x-mine", text: "hello" });
    await until(() => pushed.some((e) => e.kind === "done"));
    const first = p.sent.find((x) => x.method === "session/prompt").params.prompt[0].text as string;
    expect(first).toContain(JOB);
  });

  describe("an API-key model", () => {
    const realFetch = globalThis.fetch;
    afterEach(() => { globalThis.fetch = realFetch; });
    test("it is the system message of the request", async () => {
      let body: any = null;
      globalThis.fetch = (async (_u: unknown, init: any) => {
        body = JSON.parse(init.body);
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\ndata: [DONE]\n\n`, { status: 200 });
      }) as any;
      const providers = { get: (id: string) => (id === "p-test" ? { id, name: "Test", baseUrl: "http://127.0.0.1:1/v1", models: ["m1"] } : undefined), keyOf: () => "k" };
      const { m, pushed } = rig({ providers }, fakeProc(() => {}));
      await m.send({ workspaceId: "cap", engine: "p-test", text: "hello" });
      await until(() => pushed.some((e) => e.kind === "done"));
      const system = body.messages.find((x: any) => x.role === "system");
      expect(system.content).toContain(JOB);
      expect(body.messages.find((x: any) => x.role === "user").content).toBe("hello");
    });
  });

  test("no description: nothing extra is passed (Claude gets no --append-system-prompt without tools)", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    });
    const { m, pushed, argv } = rig({}, p, null);
    await m.send({ workspaceId: "cap", engine: "claude", text: "hello" });
    await until(() => pushed.some((e) => e.kind === "done"));
    expect(argv[0]).not.toContain("--append-system-prompt");
  });
});

describe("a buddy's own agent and model", () => {
  test("`defaults` decides the engine and model for its chat", async () => {
    const p = fakeProc((m, out) => {
      if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
      if (m.type === "user") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    });
    const { m, pushed, argv } = rig({ defaults: () => ({ engine: "claude", model: "haiku" }) }, p, null);
    await m.send({ workspaceId: "cap", engine: "codex", text: "hello", model: "gpt-x" });
    await until(() => pushed.some((e) => e.kind === "done"));
    expect(argv[0]![0]).toBe("/opt/bin/claude");
    expect(argv[0]![argv[0]!.indexOf("--model") + 1]).toBe("haiku");
  });
});
