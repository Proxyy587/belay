// More agents (B-077) and Codex tools (B-052), against fake processes. UNVERIFIED live: none of Gemini CLI, Cursor, Copilot, Grok Build,
// Antigravity or Codex is installed on the dev Mac, so these prove Belay's side of each protocol and the commands it would start.
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AcpAdapter, chooseAuthMethod } from "./acp";
import { CodexAdapter } from "./codex";
import { AgentManager } from "./manager";
import { ENGINES, acpArgs } from "../engines/catalog";
import { codexMcpConfig } from "../connectors/connectors";
import type { Proc, Spawn } from "./process";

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

describe("ACP agents that ask for authenticate first (Cursor, Grok Build)", () => {
  const agent = (needsAuth: boolean) => {
    let authed = !needsAuth;
    return fakeProc((m, out) => {
      const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
      if (m.method === "initialize") return reply({ protocolVersion: 1, authMethods: [{ id: "api_key" }, { id: "cursor_login" }] });
      if (m.method === "authenticate") { authed = true; return reply({}); }
      if (m.method === "session/new") {
        if (!authed) return out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required" } });
        return reply({ sessionId: "s1", configOptions: [{ id: "model", category: "model", currentValue: "auto", options: [{ value: "auto", name: "Auto" }] }] });
      }
    });
  };
  const adapter = (p: ReturnType<typeof agent>) => new AcpAdapter({ engine: "cursor", command: ["cursor-agent", "acp"], cwd: "/w", env: {}, spawn: (() => p) as Spawn, sink: () => {} });

  test("it retries session/new after authenticate with the login method, never the API-key one", async () => {
    const p = agent(true);
    const got = await adapter(p).probe();
    expect(got.models).toEqual([{ id: "auto", name: "Auto" }]);
    expect(p.sent.find((m) => m.method === "authenticate").params).toEqual({ methodId: "cursor_login" });
    expect(p.sent.filter((m) => m.method === "session/new").length).toBe(2);
  });
  test("an agent that needs no authenticate is never asked", async () => {
    const p = agent(false);
    await adapter(p).probe();
    expect(p.sent.some((m) => m.method === "authenticate")).toBe(false);
  });
  test("method choice: cached or login first, API keys never, nothing usable is null", () => {
    expect(chooseAuthMethod([{ id: "xai.api_key" }, { id: "cached_token" }])).toBe("cached_token");
    expect(chooseAuthMethod([{ id: "api_key" }])).toBeNull();
    expect(chooseAuthMethod(undefined)).toBeNull();
  });
});

describe("the catalog", () => {
  test("every ACP engine has start arguments that name ACP, and Amp says why it cannot chat", () => {
    expect(acpArgs("gemini")).toEqual(["--acp"]);
    expect(acpArgs("copilot")).toEqual(["--acp", "--stdio"]);
    expect(acpArgs("grok")).toEqual(["agent", "stdio"]);
    expect(acpArgs("cursor")).toEqual(["acp"]);
    expect(acpArgs("antigravity")).toEqual(["acp"]);
    expect(acpArgs("amp")).toBeUndefined();
    expect(ENGINES.find((e) => e.id === "amp")!.noChat).toContain("no ACP mode");
    expect(ENGINES.every((e) => e.acp || e.noChat || ["claude", "codex"].includes(e.id))).toBe(true);
    // None of the new ones claims a verified status or sign-in command.
    expect(ENGINES.filter((e) => !["claude"].includes(e.id)).every((e) => !e.verified)).toBe(true);
  });
});

const st = (id: string, name: string, over: Partial<EngineStatus> = {}): EngineStatus => ({ id: id as any, name, installed: true, path: `/opt/bin/${id}`, version: "1", auth: "unknown", method: null, plan: null, verified: false, ...over });

function manager(engineStatus: EngineStatus, p: ReturnType<typeof fakeProc>, extra: Partial<ConstructorParameters<typeof AgentManager>[0]> = {}) {
  const pushed: AgentEvent[] = [];
  const spawns: { cmd: string[] }[] = [];
  const dir = mkdtempSync(join(tmpdir(), "more-"));
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? dir : null), engine: async () => engineStatus, push: (_w, e) => void pushed.push(e),
    env: { PATH: "/usr/bin", GEMINI_API_KEY: "k" }, home: "/h", spawn: (cmd) => { spawns.push({ cmd }); return p; }, ...extra,
  } as any);
  return { m, pushed, spawns };
}
async function until(cond: () => boolean, ms = 1500) {
  const t = Date.now();
  while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await new Promise((r) => setTimeout(r, 2)); }
}

describe("chat with a new ACP agent through the manager", () => {
  for (const [id, name, args] of [["gemini", "Gemini CLI", ["--acp"]], ["copilot", "GitHub Copilot", ["--acp", "--stdio"]], ["grok", "Grok Build", ["agent", "stdio"]], ["cursor", "Cursor", ["acp"]], ["antigravity", "Antigravity", ["acp"]]] as const) {
    test(`${name} starts as \`${args.join(" ")}\` and answers`, async () => {
      const p = fakeProc((m, out) => {
        const reply = (result: object) => out({ jsonrpc: "2.0", id: m.id, result });
        if (m.method === "initialize") return reply({ protocolVersion: 1 });
        if (m.method === "session/new") return reply({ sessionId: "s1" });
        if (m.method === "session/prompt") {
          out({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hi" } } } });
          reply({ stopReason: "end_turn" });
        }
      });
      const { m, pushed, spawns } = manager(st(id, name), p);
      expect(await m.send({ workspaceId: "ws-aaaaaa", engine: id, text: "hello" })).toEqual({ ok: true });
      await until(() => pushed.some((e) => e.kind === "done"));
      expect(spawns[0]!.cmd).toEqual([`/opt/bin/${id}`, ...args]);
      expect(pushed.some((e) => e.kind === "text")).toBe(true);
      m.closeAll();
    });
  }
});

describe("Belay's tools and connectors lent to Codex", () => {
  const own = { name: "belay", command: "/app/belayd", args: ["--mcp"], env: { BELAY_TOOL_TOKEN: "t" } };
  test("the config has Belay's server and each connector, in config.toml's shape; nothing when there are none", () => {
    expect(codexMcpConfig(null, [])).toBeNull();
    const cfg = codexMcpConfig(own, [
      { name: "files", transport: "stdio", command: ["npx", "-y", "srv", "/x"], url: null, env: { K: "v" } },
      { name: "web", transport: "http", command: [], url: "https://e.example/mcp", env: {} },
    ])!;
    expect(cfg.mcp_servers).toEqual({
      belay: { command: "/app/belayd", args: ["--mcp"], env: { BELAY_TOOL_TOKEN: "t" } },
      files: { command: "npx", args: ["-y", "srv", "/x"], env: { K: "v" } },
      web: { url: "https://e.example/mcp" },
    });
  });

  test("thread/start carries the config and the instructions, and thread/resume carries them again", async () => {
    const mkProc = () => fakeProc((m, out) => {
      const reply = (result: object) => out({ id: m.id, result });
      if (m.method === "initialize") return reply({ userAgent: "belay/0.143.0 (Mac OS)" });
      if (m.method === "thread/start" || m.method === "thread/resume") return reply({ thread: { id: "th" }, model: "x" });
      if (m.method === "turn/start") { reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status: "completed" } } }); }
    });
    const mk = (p: ReturnType<typeof mkProc>, resume: string | null) => new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn: (() => p) as Spawn, sink: () => {}, resume, mcp: own, connectors: [], instructions: "use belay tools" });
    const p = mkProc();
    const a = mk(p, null);
    await a.prompt("go", {});
    const start = p.sent.find((m) => m.method === "thread/start").params;
    expect(start.config.mcp_servers.belay.command).toBe("/app/belayd");
    expect(start.developerInstructions).toBe("use belay tools");
    expect(start.approvalPolicy).toBe("untrusted");
    a.close();
    const p2 = mkProc();
    const b = mk(p2, "th");
    await b.prompt("again", {});
    expect(p2.sent.find((m) => m.method === "thread/resume").params.config.mcp_servers.belay).toBeDefined();
    b.close();
  });

  test("without tools nothing extra is sent", async () => {
    const p = fakeProc((m, out) => {
      const reply = (result: object) => out({ id: m.id, result });
      if (m.method === "initialize") return reply({ userAgent: "belay/0.143.0" });
      if (m.method === "thread/start") return reply({ thread: { id: "th" } });
      if (m.method === "turn/start") { reply({ turn: { id: "t1", status: "inProgress", items: [] } }); out({ method: "turn/completed", params: { threadId: "th", turn: { id: "t1", status: "completed" } } }); }
    });
    const a = new CodexAdapter({ command: ["codex", "app-server"], cwd: "/w", env: {}, spawn: (() => p) as Spawn, sink: () => {} });
    await a.prompt("go", {});
    const start = p.sent.find((m) => m.method === "thread/start").params;
    expect("config" in start).toBe(false);
    expect("developerInstructions" in start).toBe(false);
    a.close();
  });
});
