// T-47: the scope alarm is wired into the agent manager: a tool use outside the workspace folder raises it (and still asks, as before);
// work inside the folder does not.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineStatus } from "@belay/protocol";
import { AgentManager } from "../agents/manager";
import type { Proc, Spawn } from "../agents/process";
import { ScopeLog, scopeBreach } from "./scope";

function fake(asks: { tool: string; input: object }[]) {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  const proc: Proc = {
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      queueMicrotask(() => {
        if (m.type === "control_request") return out({ type: "control_response", response: { subtype: "success", request_id: m.request_id, response: {} } });
        if (m.type === "user") { out({ type: "system", subtype: "init", session_id: "cs-1", permissionMode: "manual", model: "m" }); asks.forEach((a, i) => out({ type: "control_request", request_id: `r${i}`, request: { subtype: "can_use_tool", tool_name: a.tool, input: a.input } })); }
      });
    },
    lines: lines(), kill() { ended = true; wake?.(); resolveExit(0); }, exited,
  };
  return Object.assign(proc, { sent });
}
const status: EngineStatus = { id: "claude", name: "Claude Code", installed: true, path: "/opt/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true };

test("the manager reports an outside read and write to the alarm, and stays quiet for work inside", async () => {
  const base = realpathSync(mkdtempSync(join(process.cwd(), ".scope-mgr-")));
  const wt = join(base, "wt"), main = join(base, "main");
  mkdirSync(wt); mkdirSync(main); writeFileSync(join(main, "secret.txt"), "x"); writeFileSync(join(wt, "a.ts"), "x");
  const log = new ScopeLog();
  const p = fake([
    { tool: "Read", input: { file_path: join(wt, "a.ts") } },
    { tool: "Read", input: { file_path: join(main, "secret.txt") } },
    { tool: "Bash", input: { command: `echo hi > ${join(main, "out.txt")}` } },
  ]);
  const spawn: Spawn = () => p;
  const seen: string[] = [];
  const m = new AgentManager({
    workspacePath: (id) => (id === "ws-aaaaaa" ? wt : null), engine: async () => status, push: () => {},
    env: { PATH: "/usr/bin", USER: "u" }, home: base, spawn, askTimeoutMs: 5000,
    onScope: (ws, tool, input, cwd) => { const b = scopeBreach(tool, input, cwd, { HOME: base }); if (b) { log.add(ws, b, tool); seen.push(`${b.access}:${tool}`); } },
  });
  await m.send({ workspaceId: "ws-aaaaaa", engine: "claude", text: "go" });
  const t = Date.now();
  while (seen.length < 2 && Date.now() - t < 2000) await Bun.sleep(5);
  expect(seen).toEqual(["read:Read", "write:Bash"]);
  expect(log.list("ws-aaaaaa").map((a) => a.path)).toEqual([join(main, "secret.txt"), join(main, "out.txt")]);
  m.closeAll();
  const { rmSync } = await import("node:fs");
  rmSync(base, { recursive: true, force: true });
});
