// Over the socket: a turn is recorded and reported by usage.report, and a workspace can be forked from one of its turns (B-075, B-076).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "./process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-fork-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

function fakeClaude(): Proc & { sent: any[] } {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  const sent: any[] = [];
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    sent, lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line); sent.push(m);
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: "cs-f", permissionMode: "default", model: "claude-opus-5" });
        out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "done that" } } });
        out({ type: "result", subtype: "success", is_error: false, result: "ok", model_usage_since_last_result: { "claude-opus-5": { inputTokens: 11, outputTokens: 22, cacheReadInputTokens: 33, cacheCreationInputTokens: 44, costUSD: 0.5 } } });
      }
    },
  };
}

let server: ReturnType<typeof startServer>;
const agents: ReturnType<typeof fakeClaude>[] = [];
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => { const a = fakeClaude(); agents.push(a); return a; };
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("a turn shows up in the usage report with the agent's own numbers, under its workspace and project; the same figures that went to the shell", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Work one", buddy: "" });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;
  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "do the first thing" });
  await c.until((m) => m.type === "agent.event" && m.data.event.kind === "done");
  const u = c.got.find((m) => m.type === "agent.event" && m.data.event.kind === "usage").data.event;
  expect(u.costUsd).toBe(0.5);
  c.ask("usage.report", { days: 30 });
  const r = (await c.until((m) => m.type === "usage.report.result")).data.report;
  expect(r.days).toBe(30);
  expect(r.totals).toMatchObject({ runs: 1, inputTokens: 11, outputTokens: 22, cacheReadTokens: 33, cacheWriteTokens: 44, costUsd: 0.5, costUnreported: 0 });
  expect(r.byModel).toHaveLength(1);
  expect(r.byWorkspace[0]).toMatchObject({ workspaceId: ws.id, title: "Work one", project: proj.name });
  expect(r.byDay).toHaveLength(30);
  c.close();
});

test("fork: a new workspace from an earlier turn, with its words, continued by another agent that gets a briefing", async () => {
  const c = await connect();
  c.ask("workspace.list");
  const list = (await c.until((m) => m.type === "workspace.list.result")).data;
  const src = list.workspaces.find((w: any) => w.title === "Work one");
  c.ask("agent.fork", { workspaceId: src.id, turn: 0, engine: "claude", title: "Try the other way" });
  const res = (await c.until((m) => m.type === "agent.fork.result")).data;
  expect(res.from).toBe(src.id);
  expect(res.workspace.id).not.toBe(src.id);
  expect(res.workspace.title).toBe("Try the other way");
  expect(res.workspace.base).toBe(src.branch);

  c.ask("agent.history", { workspaceId: res.workspace.id });
  const h = (await c.until((m) => m.type === "agent.history.result" && m.data.workspaceId === res.workspace.id)).data;
  expect(h.lines.map((l: any) => [l.role, l.text])).toEqual([["you", "do the first thing"], ["agent", "done that"]]);

  c.ask("agent.send", { workspaceId: res.workspace.id, engine: "claude", text: "now try it differently" });
  await c.until((m) => m.type === "agent.event" && m.data.workspaceId === res.workspace.id && m.data.event.kind === "done");
  const sent = agents.at(-1)!.sent.find((m) => m.type === "user").message.content[0].text as string;
  expect(sent).toContain("do the first thing");
  expect(sent).toContain("Work one");
  expect(sent.endsWith("now try it differently")).toBe(true);

  c.ask("agent.fork", { workspaceId: src.id, turn: 5 });
  expect((await c.until((m) => m.type === "agent.refused" && m.data.why.includes("not in the saved"))).data.why).toBeTruthy();
  c.ask("agent.load");
  expect((await c.until((m) => m.type === "agent.load.result" && m.data.running === 0)).data).toMatchObject({ running: 0, queued: [], autoResume: true });
  c.close();
});
