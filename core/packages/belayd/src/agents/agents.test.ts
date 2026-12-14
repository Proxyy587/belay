import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AcpAdapter } from "./acp";
import { ClaudeAdapter, toolTitle } from "./claude";
import { AgentManager } from "./manager";
import { CustomAgents, splitCommand, idFor } from "./custom";
import { Transcripts } from "./transcript";
import { Accounts } from "../accounts/accounts";
import type { Proc, Spawn } from "./process";
import { RunLog } from "../runs/runs";
import { Router } from "../router/router";

type Out = (o: object) => void;
type Ctl = { end(code?: number): void };

/** A fake agent process: whatever the adapter writes goes to `handler`, which answers through `out`. */
function fakeProc(handler: (msg: any, out: Out, ctl: Ctl) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const end = (c = 0) => { ended = true; wake?.(); resolveExit(c); };
  const sent: any[] = [];
  async function* lines() {
    while (true) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  }
  const proc: Proc = { write(line) { const m = JSON.parse(line); sent.push(m); queueMicrotask(() => handler(m, out, { end })); }, lines: lines(), kill() { end(0); }, exited };
  return Object.assign(proc, { sent, out, end });
}

async function until(cond: () => boolean, ms = 1500) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}

const collect = () => { const events: AgentEvent[] = []; return { events, sink: (e: AgentEvent) => void events.push(e), kinds: () => events.map((e) => e.kind) }; };
const env = { PATH: "/usr/bin", HOME: "/h", USER: "u" };

// ---------------------------------------------------------------- ACP

interface AcpScript { resume?: boolean; onPrompt?: (m: any, out: Out, ctl: Ctl) => void; options?: any[] }
function acpAgent(script: AcpScript = {}) {
  let config = script.options ?? [
    { id: "model", category: "model", type: "select", currentValue: "m-a", options: [{ value: "m-a" }, { value: "m-b" }] },
    { id: "mode", category: "mode", type: "select", currentValue: "build", options: [{ value: "build" }, { value: "plan" }] },
  ];
  const p = fakeProc((m, out, ctl) => {
    const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
    switch (m.method) {
      case "initialize": return reply({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: script.resume ? { resume: {} } : {} } });
      case "session/new": return reply({ sessionId: "s1", configOptions: config });
      case "session/resume": return reply({ configOptions: config });
      case "session/set_config_option":
        config = config.map((c) => (c.id === m.params.configId ? { ...c, currentValue: m.params.value } : c));
        return reply({ configOptions: config });
      case "session/prompt": return script.onPrompt ? script.onPrompt(m, out, ctl) : reply({ stopReason: "end_turn" });
      case "session/cancel": return script.onPrompt && out({ jsonrpc: "2.0", id: (p as any).promptId, result: { stopReason: "cancelled" } });
    }
  });
  return p;
}
const update = (u: object) => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: u } });
function acp(p: ReturnType<typeof acpAgent>, resume: string | null = null) {
  const c = collect();
  const spawn: Spawn = () => p;
  const a = new AcpAdapter({ engine: "opencode", command: ["opencode", "acp"], cwd: "/w", env, spawn, sink: c.sink, resume });
  return { a, ...c };
}

describe("ACP adapter", () => {
  test("a turn streams text and tools, announces the session, and ends", async () => {
    const p = acpAgent({ onPrompt: (m, out) => {
      out(update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } }));
      out(update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a.ts", status: "pending" }));
      out(update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" }));
      out(update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hel" } }));
      out(update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "lo" } }));
      out({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } });
    } });
    const { a, events } = acp(p);
    await a.prompt("hi", {});
    expect(events[0]).toEqual({ kind: "started", engine: "opencode", model: "m-a", mode: "build", sessionId: "s1" });
    expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("Hello");
    expect(events).toContainEqual({ kind: "thought", text: "hmm" });
    expect(events).toContainEqual({ kind: "tool", id: "t1", title: "Read a.ts", status: "running" });
    expect(events).toContainEqual({ kind: "tool", id: "t1", title: "Tool", status: "done" });
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
    expect(a.sessionId()).toBe("s1");
    expect(p.sent.find((m) => m.method === "initialize").params.clientCapabilities).toEqual({});
    expect(p.sent.find((m) => m.method === "session/new").params).toEqual({ cwd: "/w", mcpServers: [] });
    a.close();
  });

  test("a model or mode the agent offers is set; one it does not offer is never sent", async () => {
    const p = acpAgent();
    const { a } = acp(p);
    await a.prompt("one", { model: "m-b", mode: "plan" });
    const sets = p.sent.filter((m) => m.method === "session/set_config_option").map((m) => [m.params.configId, m.params.value]);
    expect(sets).toEqual([["model", "m-b"], ["mode", "plan"]]);
    await a.prompt("two", { model: "not-offered", mode: "plan" });
    expect(p.sent.filter((m) => m.method === "session/set_config_option").length).toBe(2);
    a.close();
  });

  test("a permission request becomes an approval card, and only the user's answer settles it", async () => {
    const p = acpAgent({ onPrompt: (m, out) => {
      (p as any).promptId = m.id;
      out({ jsonrpc: "2.0", id: 77, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "t9", title: "Run rm -rf build", rawInput: { command: "rm -rf build" } },
        options: [{ optionId: "yes", name: "Allow once", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] } });
    } });
    const { a, events } = acp(p);
    const turn = a.prompt("clean", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.title).toBe("Run rm -rf build");
    expect(card.options).toEqual([{ id: "yes", label: "Allow once", allow: true }, { id: "no", label: "Reject", allow: false }]);
    // nothing was answered on its own
    expect(p.sent.some((m) => m.id === 77)).toBe(false);
    expect(a.resolveApproval(card.id, "bogus")).toBe(false);
    expect(a.resolveApproval(card.id, "yes")).toBe(true);
    expect(p.sent.find((m) => m.id === 77)).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "yes" } } });
    expect(events).toContainEqual({ kind: "approval.resolved", id: card.id, allowed: true });
    p.out({ jsonrpc: "2.0", id: (p as any).promptId, result: { stopReason: "end_turn" } });
    await turn;
    expect(events.at(-1)).toMatchObject({ kind: "done", reason: "end" });
    a.close();
  });

  test("stop refuses a waiting approval and ends the turn as cancelled", async () => {
    const p = acpAgent({ onPrompt: (m, out) => {
      (p as any).promptId = m.id;
      out({ jsonrpc: "2.0", id: 5, method: "session/request_permission", params: { toolCall: { toolCallId: "t", title: "Write x" }, options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }] } });
    } });
    const { a, events } = acp(p);
    const turn = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    a.cancel();
    await turn;
    expect(p.sent.find((m) => m.id === 5)).toMatchObject({ result: { outcome: { outcome: "cancelled" } } });
    expect(p.sent.some((m) => m.method === "session/cancel")).toBe(true);
    expect(events.some((e) => e.kind === "approval.resolved" && e.allowed === false)).toBe(true);
    expect(events.at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
    a.close();
  });

  test("the agent's own error words reach the user", async () => {
    const p = acpAgent({ onPrompt: (m, out) => out({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Free usage limit reached. Connect a provider." } }) });
    const { a, events } = acp(p);
    await a.prompt("hi", {});
    expect(events.at(-1)).toEqual({ kind: "done", reason: "error", message: "Free usage limit reached. Connect a provider.", errorKind: "usage-limit" });
    a.close();
  });

  test("the process dying mid-turn ends it with an error, not a hang", async () => {
    const p = acpAgent({ onPrompt: (_m, _out, ctl) => ctl.end(1) });
    const { a, events } = acp(p);
    await a.prompt("hi", {});
    expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error" });
    a.close();
  });

  test("requests the agent makes of Belay (files, terminals) are refused, not honoured", async () => {
    const p = acpAgent({ onPrompt: (m, out) => { out({ jsonrpc: "2.0", id: 40, method: "fs/read_text_file", params: { path: "/etc/passwd" } }); setTimeout(() => out({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn" } }), 5); } });
    const { a } = acp(p);
    await a.prompt("x", {});
    expect(p.sent.find((m) => m.id === 40)).toMatchObject({ error: { code: -32601 } });
    a.close();
  });

  test("a saved session is resumed when the agent can, else a new one is made", async () => {
    const can = acpAgent({ resume: true });
    const a1 = acp(can, "old-1");
    await a1.a.prompt("hi", {});
    expect(can.sent.some((m) => m.method === "session/resume" && m.params.sessionId === "old-1")).toBe(true);
    expect(can.sent.some((m) => m.method === "session/new")).toBe(false);
    a1.a.close();
    const cannot = acpAgent({ resume: false });
    const a2 = acp(cannot, "old-2");
    await a2.a.prompt("hi", {});
    expect(cannot.sent.some((m) => m.method === "session/new")).toBe(true);
    a2.a.close();
  });
});

// ---------------------------------------------------------------- Claude

interface ClaudeScript { onUser?: (m: any, out: Out, ctl: Ctl) => void }
const init = (over: object = {}) => ({ type: "system", subtype: "init", session_id: "cs-1", permissionMode: "manual", model: "claude-haiku-5-5", ...over });
const result = (over: object = {}) => ({ type: "result", subtype: "success", is_error: false, result: "ok", ...over });
const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
function claudeAgent(script: ClaudeScript = {}) {
  return fakeProc((m, out, ctl) => {
    if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
    if (m.type === "user") return script.onUser ? script.onUser(m, out, ctl) : (out(init()), out(delta("ok")), out(result()));
  });
}
function claude(p: ReturnType<typeof claudeAgent>, extra: object = {}) {
  const c = collect();
  const calls: { cmd: string[]; opts: any }[] = [];
  const spawn: Spawn = (cmd, opts) => { calls.push({ cmd, opts }); return p; };
  const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn, sink: c.sink, ...extra });
  return { a, calls, ...c };
}

describe("Claude adapter usage", () => {
  test("a result's own per-turn figures become a usage event before done, per model, with the cost the agent printed", async () => {
    const mu = { "claude-opus-5": { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 100, cacheCreationInputTokens: 20, costUSD: 0.3 }, "claude-haiku-5-5": { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.01 } };
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out(result({ model_usage_since_last_result: mu, modelUsage: { x: { inputTokens: 999, costUSD: 9 } }, total_cost_usd: 9 })); } });
    const { a, events } = claude(p);
    await a.prompt("hi", {});
    const u = events.find((e) => e.kind === "usage") as any;
    expect(u.inputTokens).toBe(6); expect(u.outputTokens).toBe(9); expect(u.cacheReadTokens).toBe(100); expect(u.cacheWriteTokens).toBe(20);
    expect(u.costUsd).toBeCloseTo(0.31, 10);
    expect(u.models.map((m: any) => m.model)).toEqual(["claude-opus-5", "claude-haiku-5-5"]);
    expect(events.at(-1)!.kind).toBe("done");
    expect(events.findIndex((e) => e.kind === "usage")).toBeLessThan(events.findIndex((e) => e.kind === "done"));
    a.close();
  });
  test("an older result with only top-level usage still reports tokens; no figures at all reports nothing", async () => {
    const p1 = claudeAgent({ onUser: (_m, out) => { out(init()); out(result({ usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 5, cache_creation_input_tokens: 6 }, total_cost_usd: 0.02 })); } });
    const c1 = claude(p1); await c1.a.prompt("hi", {});
    expect(c1.events.find((e) => e.kind === "usage")).toMatchObject({ inputTokens: 3, outputTokens: 4, cacheReadTokens: 5, cacheWriteTokens: 6, costUsd: 0.02, model: "claude-haiku-5-5" });
    const c2 = claude(claudeAgent()); await c2.a.prompt("hi", {});
    expect(c2.events.some((e) => e.kind === "usage")).toBe(false);
    c1.a.close(); c2.a.close();
  });
});

describe("Claude adapter", () => {
  test("a turn streams text, shows tools as rows, and ends; text is never shown twice", async () => {
    const p = claudeAgent({ onUser: (_m, out) => {
      out(init());
      out({ type: "stream_event", event: { type: "message_start", message: { id: "msg1" } } });
      out(delta("Hel")); out(delta("lo"));
      out({ type: "assistant", message: { id: "msg1", content: [{ type: "text", text: "Hello" }, { type: "tool_use", id: "tu1", name: "Bash", input: { command: "bun test" } }] } });
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: false }] } });
      out(result());
    } });
    const { a, events } = claude(p);
    await a.prompt("hi", {});
    expect(events[0]).toEqual({ kind: "started", engine: "claude", model: "claude-haiku-5-5", mode: "manual", sessionId: "cs-1" });
    expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("Hello");
    expect(events).toContainEqual({ kind: "tool", id: "tu1", title: "Ran bun test", status: "running", detail: "bun test" });
    expect(events).toContainEqual({ kind: "tool", id: "tu1", title: "", status: "done", detail: "bun test" });
    expect(events.at(-1)).toEqual({ kind: "done", reason: "end", message: null });
    expect(a.sessionId()).toBe("cs-1");
    a.close();
  });

  test("it starts the user's own claude with approvals routed to Belay, in the workspace, resuming a saved session", async () => {
    const p = claudeAgent();
    const { a, calls } = claude(p, { resume: "old", mode: "plan", model: "opus" });
    await a.prompt("hi", {});
    const args = calls[0]!.cmd;
    expect(args[0]).toBe("/bin/claude");
    expect(args).toContain("--permission-prompt-tool=stdio");
    expect(args.join(" ")).toContain("--input-format stream-json --output-format stream-json");
    expect(args.join(" ")).toContain("--permission-mode plan");
    expect(args.join(" ")).toContain("--model opus");
    expect(args.join(" ")).toContain("--resume old");
    expect(calls[0]!.opts.cwd).toBe("/w");
    a.close();
  });

  test("a tool request is an approval card; Allow sends the allow answer with the input, Don't allow sends a refusal", async () => {
    for (const choice of ["allow", "deny"] as const) {
      const p = claudeAgent({ onUser: (_m, out) => {
        out(init());
        out({ type: "control_request", request_id: "rq1", request: { subtype: "can_use_tool", tool_name: "Write", input: { file_path: "/w/a.txt", content: "x" }, description: "Write a file" } });
      } });
      const { a, events } = claude(p);
      const turn = a.prompt("write", {});
      await until(() => events.some((e) => e.kind === "approval"));
      const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
      expect(card.title).toBe("Wrote a.txt");
      expect(card.options.map((o) => o.id)).toEqual(["allow", "deny"]);
      expect(p.sent.some((m) => m.type === "control_response")).toBe(false); // nothing answered on its own
      expect(a.resolveApproval(card.id, "maybe")).toBe(false);
      expect(a.resolveApproval(card.id, choice)).toBe(true);
      const answer = p.sent.find((m) => m.type === "control_response");
      expect(answer.response.request_id).toBe("rq1");
      if (choice === "allow") expect(answer.response.response).toEqual({ behavior: "allow", updatedInput: { file_path: "/w/a.txt", content: "x" } });
      else expect(answer.response.response.behavior).toBe("deny");
      p.out(result());
      await turn;
      a.close();
    }
  });

  test("stop refuses a waiting approval, interrupts, and the turn ends as cancelled", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out({ type: "control_request", request_id: "rq2", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } }); } });
    const { a, events } = claude(p);
    const turn = a.prompt("ls", {});
    await until(() => events.some((e) => e.kind === "approval"));
    a.cancel();
    expect(p.sent.find((m) => m.type === "control_response").response.response.behavior).toBe("deny");
    expect(p.sent.some((m) => m.type === "control_request" && m.request.subtype === "interrupt")).toBe(true);
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await turn;
    expect(events.at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
    a.close();
  });

  test("the second turn reuses the process and changes mode and model by control request", async () => {
    const p = claudeAgent();
    const { a, calls } = claude(p);
    await a.prompt("one", {});
    await a.prompt("two", { mode: "plan", model: "opus" });
    expect(calls.length).toBe(1);
    const subtypes = p.sent.filter((m) => m.type === "control_request").map((m) => m.request);
    expect(subtypes).toContainEqual({ subtype: "set_permission_mode", mode: "plan" });
    expect(subtypes).toContainEqual({ subtype: "set_model", model: "opus" });
    a.close();
  });

  test("an error result carries Claude's own words", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out(result({ subtype: "error_max_turns", is_error: true, result: "Reached the maximum number of turns" })); } });
    const { a, events } = claude(p);
    await a.prompt("x", {});
    expect(events.at(-1)).toEqual({ kind: "done", reason: "error", message: "Reached the maximum number of turns", errorKind: "other" });
    a.close();
  });

  test("the process dying mid-turn ends it with an error", async () => {
    const p = claudeAgent({ onUser: (_m, _out, ctl) => ctl.end(2) });
    const { a, events } = claude(p);
    await a.prompt("x", {});
    expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error" });
    expect((events.at(-1) as any).message).toContain("exit 2");
    a.close();
  });

  test("work inside a sub-agent does not leak into the main answer", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out({ ...delta("secret"), parent_tool_use_id: "t" }); out(delta("main")); out(result()); } });
    const { a, events } = claude(p);
    await a.prompt("x", {});
    expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("main");
    a.close();
  });

  test("tool rows start with the verb the list's icons expect", () => {
    expect(toolTitle("Read", { file_path: "a.ts" })).toBe("Read a.ts");
    expect(toolTitle("Edit", { file_path: "a.ts" })).toBe("Edited a.ts");
    expect(toolTitle("Bash", { command: "a\n  b" })).toBe("Ran a b");
    expect(toolTitle("Grep", { pattern: "x" })).toBe("Searched x");
    expect(toolTitle("Mystery", {})).toBe("Used Mystery");
    expect(toolTitle("Read", { file_path: "/w/src/a.ts" }, "/w")).toBe("Read src/a.ts");
    expect(toolTitle("Bash", { command: "cat /w/x > /w/y" }, "/w")).toBe("Ran cat x > y");
  });
});

// ---------------------------------------------------------------- Manager

const status = (over: Partial<EngineStatus> = {}): EngineStatus => ({ id: "claude", name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true, ...over });
function manager(over: { router?: Router; runs?: RunLog; engine?: (id: string) => EngineStatus; path?: string | null; max?: number; p?: ReturnType<typeof claudeAgent>; stateFile?: string; env?: Record<string, string>; steerTimeoutMs?: number } = {}) {
  const pushed: [string, AgentEvent][] = [];
  const spawns: { cmd: string[]; opts: any }[] = [];
  const p = over.p ?? claudeAgent();
  const spawn: Spawn = (cmd, opts) => { spawns.push({ cmd, opts }); return p; };
  const dir = mkdtempSync(join(tmpdir(), "agents-"));
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? (over.path === undefined ? dir : over.path) : null),
    engine: async (id) => (over.engine ? over.engine(id) : status({ id })),
    push: (ws, e) => pushed.push([ws, e]), env: over.env ?? { PATH: "/usr/bin", USER: "u", ANTHROPIC_API_KEY: "sk-secret" }, home: "/h", spawn, maxRunning: over.max, stateFile: over.stateFile, runs: over.runs, router: over.router, steerTimeoutMs: over.steerTimeoutMs,
  });
  return { m, pushed, spawns, p, dir };
}

describe("agent manager", () => {
  test("it refuses, in words, what cannot run", async () => {
    const { m } = manager();
    expect(await m.send({ workspaceId: "ws-bbbbbb", engine: "claude", text: "x" })).toEqual({ ok: false, why: "that workspace is gone or archived" });
    const n = manager({ engine: (id) => status({ id: id as any, installed: false, path: null }) });
    expect((await n.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" }))).toEqual({ ok: false, why: "Claude Code is not installed", errorKind: "not-started" });
    const o = manager({ engine: (id) => status({ id: id as any, auth: "signed-out" }) });
    expect(((await o.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" })) as any).why).toContain("not signed in");
    const c = manager({ engine: (id) => status({ id: id as any, name: "Amp" }) });
    expect(((await c.m.send({ workspaceId: "ws-aaaaaa", engine: "amp", text: "x" })) as any).why).toContain("Amp can't be used for chat yet: Amp has no ACP mode");
  });

  test("it runs the user's claude in the workspace with API keys removed, and pushes events to everyone", async () => {
    const { m, pushed, spawns, p } = manager();
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" })).toEqual({ ok: true });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(spawns[0]!.opts.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(spawns[0]!.opts.env.PATH.startsWith("/opt/bin")).toBe(true);
    expect(pushed.every(([ws]) => ws === "ws-aaaaaa")).toBe(true);
    expect(p.sent.find((x) => x.type === "user").message.content[0].text).toBe("hi");
    m.closeAll();
  });

  test("every turn is recorded for the run inspector: prompt, model and how it ended", async () => {
    const runs = new RunLog();
    const { m, pushed } = manager({ runs });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hello there", model: "haiku" });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    const r = runs.list("ws-aaaaaa")[0]!;
    expect(r).toMatchObject({ prompt: "hello there", engine: "claude", outcome: "done" });
    expect(r.endedAt).not.toBeNull();
    m.closeAll();
  });

  test("routing picks the model for the kind of task, only for an auto message, and records why", async () => {
    const router = new Router();
    router.set({ enabled: true, rules: { code: null, research: null, quick: { engine: "claude", model: "haiku" }, reasoning: null, private: { engine: "codex", model: "gpt-x" } } });
    const runs = new RunLog();
    const { m, pushed, spawns } = manager({ runs, router });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "what is 2 plus 2", auto: true });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(runs.list()[0]!.route).toBe("Quick: haiku");
    expect(spawns[0]!.cmd.join(" ")).toContain("haiku");
    const plain = manager({ runs: new RunLog(), router });
    await plain.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "what is 2 plus 2" });
    expect(plain.m.engineFor("ws-aaaaaa")).toBe("claude");
    m.closeAll(); plain.m.closeAll();
  });

  test("a brand-new session is given Belay's notes on the chat's earlier runs, once; a resumed one is not", async () => {
    const runs = new RunLog();
    runs.begin("ws-aaaaaa", "fix the login bug", "claude", null);
    runs.observe("ws-aaaaaa", { kind: "tool", id: "1", title: "Run tests", status: "failed" });
    runs.observe("ws-aaaaaa", { kind: "done", reason: "end", message: null });
    const first = manager({ runs });
    await first.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "continue with the login bug" });
    await until(() => first.pushed.some(([, e]) => e.kind === "done"));
    const sent = (first.p.sent.find((x) => x.type === "user") as any).message.content[0].text as string;
    expect(sent).toContain("Belay's notes on earlier work");
    expect(sent).toContain("stumbled on: Run tests");
    expect(sent.endsWith("continue with the login bug")).toBe(true);
    await until(() => !first.m.running());
    await first.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "and now the tests" });
    await until(() => first.p.sent.filter((x) => x.type === "user").length === 2);
    expect((first.p.sent.filter((x) => x.type === "user")[1] as any).message.content[0].text).toBe("and now the tests");
    first.m.closeAll();
  });

  test("routing never sends to an agent that is not installed", async () => {
    const router = new Router();
    router.set({ enabled: true, rules: { code: null, research: null, quick: null, reasoning: null, private: { engine: "codex", model: "gpt-x" } } });
    const runs = new RunLog();
    const { m, pushed } = manager({ runs, router, engine: (id) => status({ id: id as any, installed: id === "claude", path: id === "claude" ? "/opt/bin/claude" : null }) });
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "this is confidential", auto: true })).toEqual({ ok: true });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(runs.list()[0]!.engine).toBe("claude");
    expect(runs.list()[0]!.route ?? null).toBeNull();
    m.closeAll();
  });

  test("one turn at a time per workspace, and a cap on how many run together", async () => {
    const slow = claudeAgent({ onUser: (_m, out) => out(init()) }); // never finishes
    const { m } = manager({ p: slow, max: 1 });
    expect((await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "one" })).ok).toBe(true);
    expect(((await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "two" })) as any).why).toContain("still working");
    const capped = manager({ p: claudeAgent({ onUser: () => undefined }), max: 0 });
    expect(((await capped.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" })) as any).why).toContain("0 agents are already working");
    m.closeAll();
  });

  test("emergency stop cancels every running turn and refuses waiting cards, and chats can carry on after", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out({ type: "control_request", request_id: "r", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } }); } });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" });
    await until(() => pushed.some(([, e]) => e.kind === "approval"));
    expect(m.stopEverything()).toBe(1);
    expect(p.sent.some((x) => x.type === "control_request" && x.request.subtype === "interrupt")).toBe(true);
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(pushed.some(([, e]) => e.kind === "approval.resolved" && (e as any).allowed === true)).toBe(false);
    expect(m.stopEverything()).toBe(0);
    m.closeAll();
  });

  test("stop and approve reach the right session, and unknown ones are refused", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { out(init()); out({ type: "control_request", request_id: "r", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } }); } });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x" });
    await until(() => pushed.some(([, e]) => e.kind === "approval"));
    const card = pushed.find(([, e]) => e.kind === "approval")![1] as any;
    expect(m.approve("ws-aaaaaa", "nope", "allow")).toBe(false);
    expect(m.approve("ws-zzzzzz", card.id, "allow")).toBe(false);
    expect(m.approve("ws-aaaaaa", card.id, "deny")).toBe(true);
    expect(m.stop("ws-aaaaaa")).toBe(true);
    expect(m.stop("ws-zzzzzz")).toBe(false);
    m.closeAll();
  });

  test("the session id is kept, so a new run resumes the same conversation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "state-"));
    const stateFile = join(dir, "agent-sessions.json");
    const a = manager({ stateFile });
    await a.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" });
    await until(() => a.pushed.some(([, e]) => e.kind === "done"));
    await until(() => { try { return JSON.parse(readFileSync(stateFile, "utf8"))["ws-aaaaaa"]?.sessionId === "cs-1"; } catch { return false; } });
    a.m.closeAll();
    const b = manager({ stateFile });
    await b.m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "again" });
    await until(() => b.pushed.some(([, e]) => e.kind === "done"));
    expect(b.spawns[0]!.cmd.join(" ")).toContain("--resume cs-1");
    b.m.closeAll();
  });

  test("a corrupt state file costs only the resume", async () => {
    const dir = mkdtempSync(join(tmpdir(), "state-"));
    const stateFile = join(dir, "x.json");
    writeFileSync(stateFile, "{not json");
    const { m, pushed } = manager({ stateFile });
    expect((await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" })).ok).toBe(true);
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    m.closeAll();
  });

  test("OpenCode goes through ACP with its own subcommand", async () => {
    const p = acpAgent();
    const { m, spawns, pushed } = manager({ p: p as any, engine: (id) => status({ id: id as any, name: "OpenCode", path: "/opt/bin/opencode", auth: "unknown" }) });
    expect((await m.send({ workspaceId: "ws-aaaaaa", engine: "opencode", text: "hi" })).ok).toBe(true);
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(spawns[0]!.cmd).toEqual(["/opt/bin/opencode", "acp"]);
    m.closeAll();
  });
});

// ---------------------------------------------------------------- Effort, transcripts, your own agents, buddy chat

describe("effort", () => {
  test("it starts with --effort, and a new effort between turns restarts the process on the same session", async () => {
    const p1 = claudeAgent();
    const p2 = claudeAgent();
    const procs = [p1, p2];
    const c = collect();
    const calls: string[][] = [];
    const spawn: Spawn = (cmd) => { calls.push(cmd); return procs[calls.length - 1]!; };
    const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn, sink: c.sink, effort: "low" });
    await a.prompt("one", { effort: "low" });
    expect(calls[0]!.join(" ")).toContain("--effort low");
    await a.prompt("two", { effort: "low" });
    expect(calls.length).toBe(1); // same effort: same process
    await a.prompt("three", { effort: "high" });
    expect(calls.length).toBe(2);
    expect(calls[1]!.join(" ")).toContain("--effort high");
    expect(calls[1]!.join(" ")).toContain("--resume cs-1");
    expect(c.events.filter((e) => e.kind === "started").length).toBe(1); // the restart is not a new conversation
    expect(c.events.filter((e) => e.kind === "done").every((e: any) => e.reason === "end")).toBe(true); // and the old process ending is not reported as a failure
    a.close();
  });
});

describe("transcripts", () => {
  test("they keep what was said, with tool rows, and replay it after a restart", () => {
    const file = join(mkdtempSync(join(tmpdir(), "tr-")), "chats.json");
    const t = new Transcripts(file);
    t.user("ws-a", "fix it");
    t.event("ws-a", { kind: "text", text: "Looking " });
    t.event("ws-a", { kind: "text", text: "now." });
    t.event("ws-a", { kind: "tool", id: "t1", title: "Read a.ts", status: "running" });
    t.event("ws-a", { kind: "tool", id: "t1", title: "", status: "done" });
    t.event("ws-a", { kind: "approval", id: "ap-1", title: "x", detail: null, options: [{ id: "allow", label: "Allow", allow: true }] });
    t.event("ws-a", { kind: "done", reason: "end", message: null });
    t.user("ws-a", "thanks");
    t.event("ws-a", { kind: "done", reason: "error", message: "It broke." });
    const again = new Transcripts(file).lines("ws-a");
    expect(again.map((l) => l.role)).toEqual(["you", "agent", "you", "agent"]);
    expect(again[1]).toEqual({ role: "agent", text: "Looking now.", steps: [{ id: "t1", label: "Read a.ts", status: "done" }] });
    expect(again[3]!.text).toBe("I couldn't finish. It broke.");
    expect(new Transcripts(file).lines("ws-other")).toEqual([]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test("a broken file is an empty history, and only the latest lines are kept", () => {
    const dir = mkdtempSync(join(tmpdir(), "tr-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{nope");
    expect(new Transcripts(bad).lines("x")).toEqual([]);
    const t = new Transcripts(join(dir, "ok.json"));
    for (let i = 0; i < 350; i++) t.user("ws-a", `m${i}`);
    expect(t.lines("ws-a").length).toBe(300);
    expect(t.lines("ws-a").at(-1)!.text).toBe("m349");
  });

  test("the manager records your message and the agent's words", async () => {
    const { m, pushed } = manager();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "hi" });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(m.transcripts.lines("ws-aaaaaa").map((l) => [l.role, l.text])).toEqual([["you", "hi"], ["agent", "ok"]]);
    m.closeAll();
  });
});

describe("your own ACP agents", () => {
  test("commands are split into words, and shell syntax is refused", () => {
    expect(splitCommand("my-agent acp")).toEqual({ ok: true, value: ["my-agent", "acp"] });
    expect(splitCommand(`npx -y "some agent" --flag='a b'`)).toEqual({ ok: true, value: ["npx", "-y", "some agent", "--flag=a b"] });
    for (const bad of ["a | b", "a && b", "a > out", "echo $HOME", "a `b`", "a; b"]) expect(splitCommand(bad).ok).toBe(false);
    expect(splitCommand("   ").ok).toBe(false);
    expect(splitCommand(`a "open`).ok).toBe(false);
    expect(idFor("My Agent!")).toBe("x-my-agent");
  });

  function custom(p = acpAgent({ resume: true }), e: Record<string, string> = env) {
    const dir = mkdtempSync(join(tmpdir(), "custom-"));
    const calls: { cmd: string[]; opts: any }[] = [];
    const spawn: Spawn = (cmd, opts) => { calls.push({ cmd, opts }); return p; };
    const store = () => new CustomAgents({ file: join(dir, "custom.json"), probeDir: join(dir, "probe"), env: e, home: "/h", spawn, now: () => new Date("2026-12-01T00:00:00Z") });
    return { dir, calls, store, p };
  }

  test("adding one runs it once, reads what it offers, stores only the name and command, and stops it", async () => {
    const { dir, calls, store, p } = custom();
    const c = store();
    const r = await c.add("My Agent", "my-agent acp");
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]!.cmd).toEqual(["my-agent", "acp"]);
    expect(calls[0]!.opts.cwd).toBe(join(dir, "probe")); // never inside one of your projects
    expect(p.sent.map((m: any) => m.method)).toEqual(["initialize", "session/new"]);
    expect(p.sent.some((m: any) => m.method === "session/prompt")).toBe(false); // it was never given a task
    const a = c.list()[0]!;
    expect(a).toMatchObject({ id: "x-my-agent", name: "My Agent", command: ["my-agent", "acp"], resume: true, models: [{ id: "m-a" }, { id: "m-b" }], modes: [{ id: "build" }, { id: "plan" }] });
    expect(store().list().map((x) => x.id)).toEqual(["x-my-agent"]); // survives a restart
    expect(JSON.stringify(readFileSync(join(dir, "custom.json"), "utf8"))).not.toContain("ANTHROPIC");
    expect((await c.add("my agent", "other")).ok).toBe(false); // the same name
    expect(c.remove("x-my-agent")).toBe(true);
    expect(store().list()).toEqual([]);
  });

  test("a command that does not speak ACP is refused and not stored", async () => {
    const silent = fakeProc(() => {}); // never answers initialize
    const { store } = custom(silent as any);
    const c = new CustomAgents({ ...(store() as any).d, spawn: () => silent });
    const probe = AcpAdapter.prototype.probe;
    AcpAdapter.prototype.probe = function (this: AcpAdapter) { return probe.call(this, 40); };
    try {
      const r = await c.add("Quiet", "quiet-agent");
      expect(r.ok).toBe(false);
      expect((r as any).why).toContain("did not answer as an ACP agent");
      expect(c.list()).toEqual([]);
    } finally { AcpAdapter.prototype.probe = probe; }
  });

  test("the manager chats with it through ACP in the thread's folder, with the user's environment", async () => {
    const reply = () => acpAgent({ onPrompt: (mm, out) => { out(update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello from mine" } })); out({ jsonrpc: "2.0", id: mm.id, result: { stopReason: "end_turn" } }); } });
    const userEnv = { PATH: "/usr/bin", USER: "u", MY_KEY: "k" };
    const { calls, store } = custom(reply(), userEnv);
    const c = store();
    await c.add("Mine", "mine acp");
    const pushed: [string, AgentEvent][] = [];
    const dir = mkdtempSync(join(tmpdir(), "agents-"));
    const m = new AgentManager({
      workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null), engine: async () => status(), custom: c,
      push: (ws, e) => pushed.push([ws, e]), env: userEnv, home: "/h",
      spawn: (cmd, opts) => { calls.push({ cmd, opts }); return reply(); },
    });
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "x-mine", text: "hi" })).toEqual({ ok: true });
    await until(() => pushed.some(([, e]) => e.kind === "done"));
    expect(pushed.some(([, e]) => e.kind === "text" && e.text === "hello from mine")).toBe(true);
    const last = calls.at(-1)!;
    expect(last.cmd).toEqual(["mine", "acp"]);
    expect(last.opts.cwd).toBe(dir);
    expect(last.opts.env.MY_KEY).toBe("k"); // an agent of your own keeps its own keys
    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "x-gone", text: "hi" })).toEqual({ ok: false, why: "that agent was removed: pick another", errorKind: "not-started" });
    m.closeAll();
  });
});

describe("how many at once", () => {
  test("the limit can be changed; turns already running are not cut short", async () => {
    const { m } = manager({ max: 1 });
    expect(m.limit()).toBe(1);
    m.setMax(4);
    expect(m.limit()).toBe(4);
    m.setMax(99);
    expect(m.limit()).toBe(99);
    m.setMax(0);
    expect(m.limit()).toBe(1);
  });
});

describe("accounts in chat", () => {
  test("a chat runs under the account asked for (or the default), a new account is a new session, and an unknown one is refused", async () => {
    const home = mkdtempSync(join(tmpdir(), "acct-home-"));
    const accounts = new Accounts({ file: join(mkdtempSync(join(tmpdir(), "acct-")), "a.json"), home });
    const work = (accounts.add("claude", "Work") as any).value;
    const spawns: { cmd: string[]; opts: any }[] = [];
    const pushed: [string, AgentEvent][] = [];
    const dir = mkdtempSync(join(tmpdir(), "agents-"));
    const stateFile = join(mkdtempSync(join(tmpdir(), "st-")), "sessions.json");
    const m = new AgentManager({
      workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null), engine: async (id) => status({ id }), accounts, stateFile,
      push: (ws, e) => pushed.push([ws, e]), env: { PATH: "/usr/bin", USER: "u", CLAUDE_CONFIG_DIR: "/somewhere/else" }, home,
      spawn: (cmd, opts) => { spawns.push({ cmd, opts }); return claudeAgent(); },
    });
    const done = async (n: number) => until(() => pushed.filter(([, e]) => e.kind === "done").length >= n);

    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "one", account: work.id });
    await done(1);
    expect(spawns[0]!.opts.env.CLAUDE_CONFIG_DIR).toBe(work.dir); // the account's folder wins over a stray variable
    expect(spawns[0]!.cmd.join(" ")).not.toContain("--resume");

    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "two", account: work.id });
    await done(2);
    expect(spawns.length).toBe(1); // same account, same process

    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "three", account: "default-claude" });
    await done(3);
    expect(spawns.length).toBe(2); // another login: a new process...
    expect(spawns[1]!.cmd.join(" ")).not.toContain("--resume"); // ...that does not borrow the other login's conversation
    expect(spawns[1]!.opts.env.CLAUDE_CONFIG_DIR).toBe("/somewhere/else"); // the system login keeps whatever the CLI would use

    accounts.setDefault(work.id);
    m.closeAll();
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "four" });
    await done(4);
    expect(spawns[2]!.opts.env.CLAUDE_CONFIG_DIR).toBe(work.dir); // no account named: the default one

    expect(await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "x", account: "ac-gone123" })).toEqual({ ok: false, why: "that account was removed: pick another" });
    expect((await m.send({ workspaceId: "ws-aaaaaa", engine: "codex", text: "x", account: work.id })).ok).toBe(false); // Codex can't chat yet, and a Claude account is not its login
    m.closeAll();
  });
});

// ---------------------------------------------------------------- steering (fake Claude)

describe("steering a running Claude Code turn", () => {
  const users = (p: ReturnType<typeof claudeAgent>) => p.sent.filter((x) => x.type === "user").map((x: any) => x.message.content[0].text as string);
  const interrupts = (p: ReturnType<typeof claudeAgent>) => p.sent.filter((x) => x.type === "control_request" && x.request.subtype === "interrupt").length;
  const steerOf = (pushed: [string, AgentEvent][]) => pushed.map(([, e]) => e).filter((e) => e.kind === "steer") as Extract<AgentEvent, { kind: "steer" }>[];
  const req = (text: string, mode: "queue" | "interrupt") => ({ workspaceId: "ws-aaaaaa", engine: "claude" as const, text, mode });

  test("interrupt while a tool runs: cancel, wait for the engine's confirmation, then send first, once", async () => {
    const p = claudeAgent({ onUser: (m, out) => {
      if (users(p).length === 1) { out(init()); out({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "sleep 99" } }] } }); }
      else { out(delta("new")); out(result()); }
    } });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "long job" });
    await until(() => pushed.some(([, e]) => e.kind === "tool"));
    expect(await m.steer(req("do this instead", "interrupt"))).toEqual({ ok: true, how: "interrupting" });
    expect(interrupts(p)).toBe(1);
    expect(users(p)).toEqual(["long job"]); // not yet: the engine has not confirmed
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await until(() => users(p).length === 2);
    expect(users(p)[1]).toBe("do this instead");
    await until(() => !m.running());
    expect(users(p)).toHaveLength(2);
    expect(steerOf(pushed).at(-1)).toMatchObject({ phase: "sent", waiting: [] });
    m.closeAll();
  });

  test("interrupt while an approval is pending refuses the card, never allows it", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { if (users(p).length === 1) { out(init()); out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm x" } } }); } else out(result()); } });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "go" });
    await until(() => pushed.some(([, e]) => e.kind === "approval"));
    await m.steer(req("never mind", "interrupt"));
    const answer = p.sent.find((x) => x.type === "control_response");
    expect(answer.response.response.behavior).toBe("deny");
    expect(pushed.some(([, e]) => e.kind === "approval.resolved" && (e as any).allowed === true)).toBe(false);
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await until(() => users(p).length === 2);
    m.closeAll();
  });

  test("the engine never confirms: the session is ended after the timeout and the text goes once", async () => {
    const p = claudeAgent({ onUser: (_m, out) => out(init()) }); // never finishes, ignores interrupt
    const { m, pushed, spawns } = manager({ p, steerTimeoutMs: 30 });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "stuck" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    await m.steer(req("hello?", "interrupt"));
    await until(() => spawns.length === 2, 2000); // a fresh process resumed the session
    await until(() => users(p).includes("hello?"));
    expect(users(p).filter((t) => t === "hello?")).toHaveLength(1);
    m.closeAll();
  });

  test("Stop during a steer sends nothing and hands the text back", async () => {
    const p = claudeAgent({ onUser: (_m, out) => out(init()) });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "work" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    await m.steer(req("first", "queue"));
    await m.steer(req("second", "interrupt"));
    m.stop("ws-aaaaaa");
    const back = steerOf(pushed).at(-1)!;
    expect(back.phase).toBe("returned");
    expect(back.returned.map((x) => x.text)).toEqual(["second", "first"]);
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await until(() => !m.running());
    await new Promise((r) => setTimeout(r, 30));
    expect(users(p)).toEqual(["work"]);
    m.closeAll();
  });

  test("queue goes after a normal end only", async () => {
    let n = 0;
    const p = claudeAgent({ onUser: (_m, out) => { n++; out(init()); if (n === 1) return; out(result()); } });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "one" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    await m.steer(req("two", "queue"));
    expect(users(p)).toEqual(["one"]);
    p.out(result());
    await until(() => users(p).length === 2);
    expect(users(p)[1]).toBe("two");
    m.closeAll();
  });

  test("shutdown mid-steer returns the text and sends nothing", async () => {
    const p = claudeAgent({ onUser: (_m, out) => out(init()) });
    const { m, pushed } = manager({ p });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "work" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    await m.steer(req("hello", "interrupt"));
    m.closeAll();
    expect(steerOf(pushed).at(-1)).toMatchObject({ phase: "returned", returned: [{ text: "hello" }] });
    await new Promise((r) => setTimeout(r, 30));
    expect(users(p)).toEqual(["work"]);
  });
});

describe("Stop never leaves a turn working forever (T-06)", () => {
  const users = (p: ReturnType<typeof claudeAgent>) => p.sent.filter((x) => x.type === "user").map((x: any) => x.message.content[0].text as string);
  const steerOf = (pushed: [string, AgentEvent][]) => pushed.map(([, e]) => e).filter((e) => e.kind === "steer") as Extract<AgentEvent, { kind: "steer" }>[];
  const dones = (pushed: [string, AgentEvent][]) => pushed.filter(([, e]) => e.kind === "done").map(([, e]) => (e as any).reason);

  test("an engine that ignores cancel: after the timeout the turn ends as cancelled, the slot is free, the chat works again", async () => {
    const p = claudeAgent({ onUser: (_m, out) => { if (users(p).length === 1) out(init()); else { out(delta("back")); out(result()); } } }); // first turn never ends, ignores interrupt
    const { m, pushed, spawns } = manager({ p, steerTimeoutMs: 40 });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "stuck" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    expect(m.running()).toBe(1);
    const t = Date.now();
    expect(m.stop("ws-aaaaaa")).toBe(true);
    await until(() => dones(pushed).length === 1, 2000);
    expect(Date.now() - t).toBeLessThan(1000);
    expect(dones(pushed)).toEqual(["cancelled"]);
    expect(m.running()).toBe(0);
    expect(m.isRunning("ws-aaaaaa")).toBe(false);
    expect(m.state("ws-aaaaaa").state).toBe("idle");
    await new Promise((r) => setTimeout(r, 120));
    expect(dones(pushed)).toEqual(["cancelled"]); // not announced twice
    // the history keeps what you said (the agent had said nothing yet)
    expect(m.transcripts.lines("ws-aaaaaa").map((l) => [l.role, l.text])).toEqual([["you", "stuck"]]);
    const r = await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "again" });
    expect(r).toEqual({ ok: true });
    await until(() => spawns.length === 2 && dones(pushed).length === 2, 2000);
    expect(dones(pushed)[0]).toBe("cancelled"); // (the fake process object is reused, so how the second turn ends is not the point: it ran and ended)
    m.closeAll();
  });

  test("an engine that confirms the cancel in time is not killed", async () => {
    const p = claudeAgent({ onUser: (_m, out) => out(init()) });
    const { m, pushed, spawns } = manager({ p, steerTimeoutMs: 60 });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "work" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    m.stop("ws-aaaaaa");
    p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" }));
    await until(() => !m.running());
    await new Promise((r) => setTimeout(r, 120));
    expect(spawns).toHaveLength(1);
    expect(dones(pushed)).toHaveLength(1);
    m.closeAll();
  });

  test("follow-ups waiting when Stop is pressed are handed back once, none sent, none lost, also if the engine ignores the cancel", async () => {
    const p = claudeAgent({ onUser: (_m, out) => out(init()) });
    const { m, pushed } = manager({ p, steerTimeoutMs: 40 });
    await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "work" });
    await until(() => pushed.some(([, e]) => e.kind === "started"));
    const q = (text: string) => ({ workspaceId: "ws-aaaaaa", engine: "claude" as const, text, mode: "queue" as const });
    await m.steer(q("one"));
    await m.steer(q("two"));
    m.stop("ws-aaaaaa");
    const back = steerOf(pushed).filter((e) => e.phase === "returned");
    expect(back).toHaveLength(1);
    expect(back[0]!.returned.map((x) => x.text)).toEqual(["one", "two"]);
    await until(() => !m.running(), 2000);
    await new Promise((r) => setTimeout(r, 100));
    expect(users(p)).toEqual(["work"]);
    expect(steerOf(pushed).filter((e) => e.phase === "returned")).toHaveLength(1);
    m.closeAll();
  });
});
