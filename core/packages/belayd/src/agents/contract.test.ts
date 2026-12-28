import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transcripts } from "./transcript";
// One set of rules every driver must obey, run against the Claude, Codex, ACP and OpenAI adapters with fake processes.
// The rest of Belay only sees `AgentEvent`s, so if one driver differs here, the interface has leaked.
import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "@belay/protocol";
import { AcpAdapter } from "./acp";
import { ClaudeAdapter } from "./claude";
import { CodexAdapter } from "./codex";
import { OpenAiAdapter, type FetchLike } from "./openai";
import type { Adapter, Proc, Spawn } from "./process";
import { realSpawn } from "./process";

type Out = (o: object) => void;
function fakeProc(handler: (msg: any, out: Out, end: (code?: number) => void) => void) {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out: Out = (o) => { queue.push(JSON.stringify(o)); wake?.(); };
  const end = (c = 0) => { ended = true; wake?.(); resolveExit(c); };
  async function* lines() {
    while (true) {
      if (queue.length) { yield queue.shift()!; continue; }
      if (ended) return;
      await new Promise<void>((r) => (wake = r));
      wake = null;
    }
  }
  const proc: Proc = { write(line) { const m = JSON.parse(line); queueMicrotask(() => handler(m, out, end)); }, lines: lines(), kill() { end(0); }, exited };
  return Object.assign(proc, { out, end });
}
async function until(cond: () => boolean, ms = 1500) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}

type Scenario = "ok" | "crash" | "limit" | "login" | "hang";
interface Rig { a: Adapter; events: AgentEvent[]; unstick?: () => void }
const env = { PATH: "/usr/bin", HOME: "/h", USER: "u" };
const WORDS: Record<"limit" | "login", string> = { limit: "usage limit reached, resets 3pm", login: "Not logged in. Please sign in." };

// ---- Claude: stream-json lines
function claude(s: Scenario): Rig {
  const events: AgentEvent[] = [];
  const init = { type: "system", subtype: "init", session_id: "sess-1", permissionMode: "manual", model: "m" };
  const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  const result = (over: object = {}) => ({ type: "result", subtype: "success", is_error: false, result: "ok", ...over });
  const p = fakeProc((m, out, end) => {
    if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
    if (m.type !== "user") return;
    out(init);
    if (s === "ok") { out(delta("hi")); out(result()); }
    else if (s === "crash") end(2);
    else if (s === "hang") { /* silent until Stop */ }
    else out(result({ subtype: "error_during_execution", is_error: true, result: WORDS[s] }));
  });
  const spawn: Spawn = () => p;
  const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn, sink: (e) => void events.push(e) });
  return { a, events, unstick: () => p.out(result({ subtype: "error_during_execution", is_error: true, result: "interrupted" })) };
}

// ---- Codex: JSON-RPC
function codex(s: Scenario): Rig {
  const events: AgentEvent[] = [];
  const done = (status: string, error?: string) => ({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status, ...(error ? { error: { message: error } } : {}) } } });
  const p = fakeProc((m, out, end) => {
    const reply = (result: object) => out({ id: m.id, result });
    switch (m.method) {
      case "initialize": return reply({ userAgent: "belay/0.143.0 (Mac OS; arm64)", codexHome: "/h/.codex" });
      case "thread/start": case "thread/resume": return reply({ thread: { id: "th" }, model: "m" });
      case "turn/interrupt": reply({}); return out(done("interrupted"));
      case "turn/start":
        reply({ turn: { id: "t1", status: "inProgress", items: [] } });
        out({ method: "turn/started", params: { threadId: "th", turn: { id: "t1", status: "inProgress" } } });
        if (s === "ok") { out({ method: "item/agentMessage/delta", params: { itemId: "m1", delta: "hi" } }); out(done("completed")); }
        else if (s === "crash") end(1);
        else if (s === "hang") { /* silent until Stop */ }
        else out(done("failed", WORDS[s]));
    }
  });
  const spawn: Spawn = () => p;
  const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn, sink: (e) => void events.push(e), resume: null });
  return { a, events };
}

// ---- ACP: JSON-RPC 2.0
function acp(s: Scenario): Rig {
  const events: AgentEvent[] = [];
  let promptId: unknown;
  const p = fakeProc((m, out, end) => {
    const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
    switch (m.method) {
      case "initialize": return reply({ protocolVersion: 1, agentCapabilities: {} });
      case "session/new": return reply({ sessionId: "s1", configOptions: [] });
      case "session/cancel": return out({ jsonrpc: "2.0", id: promptId, result: { stopReason: "cancelled" } });
      case "session/prompt":
        promptId = m.id;
        if (s === "ok") { out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } } }); return reply({ stopReason: "end_turn" }); }
        if (s === "crash") return end(1);
        if (s === "hang") return;
        return out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: WORDS[s] } });
    }
  });
  const spawn: Spawn = () => p;
  const a = new AcpAdapter({ engine: "opencode", command: ["opencode", "acp"], cwd: "/w", env, spawn, sink: (e) => void events.push(e), resume: null });
  return { a, events };
}

// ---- OpenAI-compatible API: mocked fetch, no process
function openai(s: Scenario): Rig {
  const events: AgentEvent[] = [];
  const sse = (...lines: string[]) => new Response(lines.map((l) => `data: ${l}\n\n`).join(""), { status: 200 });
  const fetch: FetchLike = async (_u, init) => {
    if (s === "crash") throw new Error("fetch failed");
    if (s === "limit") return new Response("slow down", { status: 429 });
    if (s === "login") return new Response("no", { status: 401 });
    if (s === "hang") return new Promise<Response>((_r, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
    return sse(JSON.stringify({ choices: [{ delta: { content: "hi" } }] }), "[DONE]");
  };
  const a = new OpenAiAdapter({ engine: "p-test", baseUrl: "http://127.0.0.1:1/v1", apiKey: "k", model: "m", cwd: "/w", sink: (e) => void events.push(e), fetch });
  return { a, events };
}

const DRIVERS: [string, (s: Scenario) => Rig][] = [["claude", claude], ["codex", codex], ["acp", acp], ["openai", openai]];

for (const [name, make] of DRIVERS) {
  describe(`driver contract: ${name}`, () => {
    test("a turn announces itself, streams words and ends with done(end)", async () => {
      const { a, events } = make("ok");
      await a.prompt("hi", {});
      expect(events[0]!.kind).toBe("started");
      expect(events.filter((e) => e.kind === "text").map((e: any) => e.text).join("")).toBe("hi");
      expect(events.at(-1)).toMatchObject({ kind: "done", reason: "end", message: null });
      expect(events.filter((e) => e.kind === "done").length).toBe(1);
      expect(typeof a.sessionId()).toBe("string");
      a.close();
    });

    test("what the driver streamed is replayed after a restart: same words, same tool steps, same order", async () => {
      const { a, events } = make("ok");
      await a.prompt("hi", {});
      const file = join(mkdtempSync(join(tmpdir(), "ct-")), "chats.json");
      const t = new Transcripts(file);
      t.user("ws-a", "hi");
      for (const e of events) t.event("ws-a", e);
      const live = t.lines("ws-a");
      expect(live.at(-1)).toMatchObject({ role: "agent", text: "hi" });
      expect(new Transcripts(file).lines("ws-a")).toEqual(live);
      a.close();
    });

    test("the process dying or the network failing ends the turn with an error, never a hang", async () => {
      const { a, events } = make("crash");
      await a.prompt("hi", {});
      expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error" });
      expect((events.at(-1) as any).errorKind).toBeDefined();
      a.close();
    });

    test("a plan or rate limit is a usage-limit error", async () => {
      const { a, events } = make("limit");
      await a.prompt("hi", {});
      expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "usage-limit" });
      a.close();
    });

    test("a refused sign-in or key is a login error", async () => {
      const { a, events } = make("login");
      await a.prompt("hi", {});
      expect(events.at(-1)).toMatchObject({ kind: "done", reason: "error", errorKind: "login" });
      a.close();
    });

    test("Stop ends a running turn as cancelled, with no error kind", async () => {
      const r = make("hang");
      const turn = r.a.prompt("hi", {});
      await until(() => r.events.length > 0 || name === "openai", 500).catch(() => {});
      await new Promise((res) => setTimeout(res, 20));
      r.a.cancel();
      r.unstick?.();
      await turn;
      expect(r.events.at(-1)).toEqual({ kind: "done", reason: "cancelled", message: null });
      r.a.close();
    });
  });
}

describe("realSpawn: one JSON line that arrives in two chunks is still one line", () => {
  test("split writes are joined, blank lines skipped", async () => {
    const script = `process.stdout.write('{"a":'); await Bun.sleep(40); process.stdout.write('1}\\n\\n{"b":2}\\n');`;
    const p = realSpawn(["bun", "-e", script], { cwd: process.cwd(), env: { ...process.env } });
    const got: string[] = [];
    for await (const l of p.lines) got.push(l);
    expect(got).toEqual(['{"a":1}', '{"b":2}']);
    expect(await p.exited).toBe(0);
  });
});
