// Connector tools through Claude Code and the manager: ask first, say "untrusted", never in a mode that never asks.
import { describe, expect, test } from "bun:test";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { ClaudeAdapter, mcpParts, toolTitle } from "./claude";
import { AgentManager } from "./manager";
import type { Proc, Spawn } from "./process";

function fakeClaude(onUser: (out: (o: object) => void, sent: any[]) => void): Proc & { sent: any[] } {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    sent, lines: lines(), exited, kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "user") onUser(out, sent);
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}
const askTool = (name: string, id: string) => (out: (o: object) => void) => {
  out({ type: "system", subtype: "init", session_id: "s", permissionMode: "manual", model: "m" });
  out({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: name, input: { q: "x" } } });
};
async function until(cond: () => boolean, ms = 1500) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 2)); } }
const env = { PATH: "/usr/bin" };

describe("connector tools are outward and untrusted", () => {
  test("names: Belay's own server is told apart from a connector", () => {
    expect(mcpParts("mcp__belay__remember")).toEqual({ server: "belay", tool: "remember" });
    expect(mcpParts("mcp__my-files__read_file")).toEqual({ server: "my-files", tool: "read_file" });
    expect(mcpParts("Bash")).toBeNull();
    expect(toolTitle("mcp__my-files__read_file", {})).toBe("Connector my-files: read_file (untrusted)");
    expect(toolTitle("mcp__belay__remember", {})).toBe("Suggested a note");
  });

  test("the first use asks, with a card that says outward and untrusted; nothing is allowed on its own", async () => {
    const events: AgentEvent[] = [];
    const p = fakeClaude(askTool("mcp__files__read", "rq1"));
    const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn: () => p, sink: (e) => void events.push(e) });
    const turn = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.title).toBe("Connector files: read (untrusted)");
    expect(card.detail).toContain("untrusted");
    expect(card.options.map((o) => o.id)).toEqual(["allow", "allow-chat", "deny"]);
    expect(p.sent.some((m) => m.type === "control_response")).toBe(false);
    a.resolveApproval(card.id, "deny");
    await turn;
    expect(p.sent.find((m) => m.type === "control_response").response.response.behavior).toBe("deny");
    a.close();
  });

  test("'Allow for this chat' is a user choice remembered for that connector only, in memory", async () => {
    const events: AgentEvent[] = [];
    let n = 0;
    const p = fakeClaude((out) => {
      out({ type: "system", subtype: "init", session_id: "s", permissionMode: "manual", model: "m" });
      out({ type: "control_request", request_id: `rq${++n}`, request: { subtype: "can_use_tool", tool_name: n === 1 || n === 2 ? "mcp__files__read" : "mcp__web__get", input: {} } });
      if (n > 1) out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    });
    const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn: () => p, sink: (e) => void events.push(e) });
    const t1 = a.prompt("one", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const c1 = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(a.resolveApproval(c1.id, "allow-chat")).toBe(true);
    await t1;
    // second turn, same connector: answered by the earlier choice, no new card
    const before = events.filter((e) => e.kind === "approval").length;
    await a.prompt("two", {});
    expect(events.filter((e) => e.kind === "approval").length).toBe(before);
    expect(p.sent.filter((m) => m.type === "control_response" && m.response.response.behavior === "allow").length).toBe(2);
    // a different connector still asks
    const t3 = a.prompt("three", {});
    await until(() => events.filter((e) => e.kind === "approval").length === before + 1);
    const c3 = events.filter((e) => e.kind === "approval").at(-1) as Extract<AgentEvent, { kind: "approval" }>;
    expect(c3.title).toContain("web");
    a.resolveApproval(c3.id, "deny");
    await t3;
    a.close();
  });

  test("Belay's own tools are not connectors: no 'for this chat' option, and 'allow-chat' is not accepted for them", async () => {
    const events: AgentEvent[] = [];
    const p = fakeClaude(askTool("mcp__belay__remember", "rq1"));
    const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn: () => p, sink: (e) => void events.push(e) });
    const turn = a.prompt("go", {});
    await until(() => events.some((e) => e.kind === "approval"));
    const card = events.find((e) => e.kind === "approval") as Extract<AgentEvent, { kind: "approval" }>;
    expect(card.options.map((o) => o.id)).toEqual(["allow", "deny"]);
    expect(a.resolveApproval(card.id, "allow-chat")).toBe(false);
    a.resolveApproval(card.id, "deny");
    await turn;
    a.close();
  });

  test("Claude is started with --mcp-config holding Belay's server and the connectors", async () => {
    const calls: string[][] = [];
    const p = fakeClaude((out) => { out({ type: "system", subtype: "init", session_id: "s", permissionMode: "manual", model: "m" }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); });
    const a = new ClaudeAdapter({ command: "/bin/claude", cwd: "/w", env, spawn: (cmd) => (calls.push(cmd), p), sink: () => {},
      mcp: { name: "belay", command: "/b/belayd", args: ["--mcp"], env: { BELAY_TOOL_TOKEN: "t" } }, connectors: [{ name: "files", transport: "stdio", command: ["srv"], url: null, env: {} }] });
    await a.prompt("hi", {});
    const i = calls[0]!.indexOf("--mcp-config");
    expect(i).toBeGreaterThan(0);
    expect(Object.keys(JSON.parse(calls[0]![i + 1]!).mcpServers)).toEqual(["belay", "files"]);
    expect(calls[0]![calls[0]!.indexOf("--allowedTools") + 1]).toBe("mcp__belay"); // Belay's own tools only: connectors are not pre-allowed
    a.close();
  });
});

describe("the manager", () => {
  const status: EngineStatus = { id: "claude", name: "Claude Code", installed: true, path: "/bin/claude", version: "1", auth: "signed-in", plan: null, method: null } as any;
  function mgr(servers: () => any[], notes: string | null = null) {
    const spawned: string[][] = [];
    const sent: any[] = [];
    const spawn: Spawn = (cmd) => {
      spawned.push(cmd);
      const p = fakeClaude((out) => { out({ type: "system", subtype: "init", session_id: "s", permissionMode: "manual", model: "m" }); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); });
      const w = p.write.bind(p);
      p.write = (l) => { sent.push(JSON.parse(l)); w(l); };
      return p;
    };
    let ctx = notes;
    const m = new AgentManager({
      workspacePath: () => "/tmp", engine: async () => status, push: () => {}, env: { PATH: "/bin" }, home: "/h", spawn,
      connectors: () => servers(),
      context: () => ctx,
    });
    return { m, spawned, sent, setCtx: (c: string | null) => { ctx = c; } };
  }
  const srv = () => [{ name: "files", transport: "stdio", command: ["srv"], url: null, env: {} }];

  test("a mode that never asks is refused when a connector is on, and allowed when there is none", async () => {
    const a = mgr(srv);
    const r = await a.m.send({ workspaceId: "beepo", engine: "claude", text: "hi", mode: "bypassPermissions" });
    expect(r).toMatchObject({ ok: false });
    expect((r as any).why).toContain("Full access");
    const b = mgr(() => []);
    expect((await b.m.send({ workspaceId: "beepo", engine: "claude", text: "hi", mode: "bypassPermissions" })).ok).toBe(true);
  });

  test("notes go in front of a session's first message, again only when they change, and the transcript shows only your words", async () => {
    const a = mgr(() => [], "NOTES-A");
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "first", mode: "manual" });
    await until(() => !a.m.running());
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "second", mode: "manual" });
    await until(() => !a.m.running());
    a.setCtx("NOTES-B");
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "third", mode: "manual" });
    await until(() => !a.m.running());
    const texts = a.sent.filter((m) => m.type === "user").map((m) => m.message.content[0].text);
    expect(texts[0]).toBe("NOTES-A\n\n---\nfirst");
    expect(texts[1]).toBe("second");
    expect(texts[2]).toBe("NOTES-B\n\n---\nthird");
    expect(a.m.transcripts.lines("beepo").filter((l) => l.role === "you").map((l) => l.text)).toEqual(["first", "second", "third"]);
  });

  test("the same connectors keep the agent; changed connectors restart it with the new config", async () => {
    let list = srv();
    const a = mgr(() => list);
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "one", mode: "manual" });
    await until(() => !a.m.running());
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "two", mode: "manual" });
    await until(() => !a.m.running());
    expect(a.spawned).toHaveLength(1);
    expect(a.spawned[0]!).toContain("--mcp-config");
    list = [];
    await a.m.send({ workspaceId: "beepo", engine: "claude", text: "three", mode: "manual" });
    await until(() => !a.m.running());
    expect(a.spawned).toHaveLength(2);
  });
});
