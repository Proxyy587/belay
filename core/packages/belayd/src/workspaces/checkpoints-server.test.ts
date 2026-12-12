// Checkpoints over the socket: a real worktree, a fake `claude`, a checkpoint per message, and an edited prompt that rewinds the files.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "./process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-ckpt-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude that answers a user message with init, one word, a tool needing approval, then a result once it is answered. */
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
        out({ type: "system", subtype: "init", session_id: "cs-e2e", permissionMode: "manual", model: "fake" });
        out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "working" } } });
        out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
      }
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}

let server: ReturnType<typeof startServer>;
let agent: ReturnType<typeof fakeClaude>;
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => (agent = fakeClaude());
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => { server.stop(); rmSync(tmp, { recursive: true, force: true }); });

async function connect() {
  const got: any[] = []; let buf = "";
  const sock_ = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => sock_.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => sock_.end(),
    until: async (f: (m: any) => boolean, from = 0, ms = 4000) => { const t = Date.now(); while (!got.slice(from).some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.slice(from).map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.slice(from).find(f); } };
}

test("each message saves a checkpoint; editing an earlier one asks first, then rewinds the files and resends in the same conversation", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Rewind me", buddy: "" });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;
  expect(ws.local).toBe(false);
  const file = join(ws.path, "work.txt");

  const turn = async (text: string) => {
    const from = c.got.length;
    c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text, mode: "manual" });
    const card = (await c.until((m) => m.type === "agent.event" && m.data.event.kind === "approval", from)).data.event;
    c.ask("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: "allow" });
    await c.until((m) => m.type === "agent.event" && m.data.event.kind === "done", from);
  };

  writeFileSync(file, "v1\n");
  await turn("make v1");
  writeFileSync(file, "v2\n"); // what the agent did during turn one
  writeFileSync(join(ws.path, "extra.txt"), "added by turn one\n");
  await turn("make v2");
  writeFileSync(file, "v3\n");

  c.ask("checkpoint.list", { id: ws.id });
  const list = (await c.until((m) => m.type === "checkpoint.list.result" && m.data.checkpoints.length === 2 && m.id !== undefined, 0)).data.checkpoints;
  expect(list.map((e: any) => e.label)).toEqual(["make v2", "make v1"]);
  c.ask("agent.history", { workspaceId: ws.id });
  const hist = (await c.until((m) => m.type === "agent.history.result")).data.lines;
  const turns = hist.filter((l: any) => l.role === "you").map((l: any) => l.turnId);
  expect(turns).toEqual([list[1].turnId, list[0].turnId]); // each of your lines names its checkpoint

  const from = c.got.length;
  c.ask("checkpoint.edit", { id: ws.id, turnId: list[0].turnId, text: "make v2 but nicer", engine: "claude" });
  const card = (await c.until((m) => m.type === "workspace.action.pending", from)).data.action;
  expect(card.kind).toBe("checkpoint.restore");
  expect(readFileSync(file, "utf8")).toBe("v3\n"); // asked, not done
  expect(agent.sent.filter((m) => m.type === "user")).toHaveLength(2);
  c.ask("workspace.action.answer", { actionId: card.id, allow: true });
  const done = (await c.until((m) => m.type === "workspace.action.done", from)).data;
  expect(done.ok).toBe(true);
  expect(done.message).toContain("same conversation");
  expect(readFileSync(file, "utf8")).toBe("v2\n"); // as it was before turn two (what turn one left)
  const users = agent.sent.filter((m) => m.type === "user");
  expect(users).toHaveLength(3);
  expect(users[2].message.content[0].text).toContain("Note from Belay");
  expect(users[2].message.content[0].text).toContain("make v2 but nicer");

  c.ask("agent.history", { workspaceId: ws.id });
  const h2 = (await c.until((m) => m.type === "agent.history.result" && m.data.lines.some((l: any) => l.text === "make v2 but nicer"), from)).data.lines;
  expect(h2.filter((l: any) => l.role === "you").map((l: any) => l.text)).toEqual(["make v1", "make v2 but nicer"]);
  c.close();
});

test("a buddy chat has no checkpoints", async () => {
  const c = await connect();
  c.ask("checkpoint.list", { id: "beepo" });
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("no such workspace");
  c.close();
});
