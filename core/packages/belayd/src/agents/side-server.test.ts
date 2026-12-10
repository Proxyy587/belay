// Over the socket: side questions, thread switch, sub-agent list and chore suggestions (B-091, B-092).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "./process";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-side-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

let nproc = 0;
/** A fake claude that answers every user message with a word and a Task-tool sub-agent, then a result. The second process answers with a quoted title. */
function fakeClaude(): Proc {
  const id = ++nproc;
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited,
    kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line);
      if (m.type !== "user") return;
      out({ type: "system", subtype: "init", session_id: `cs-${id}`, permissionMode: "manual", model: "fake" });
      if (id === 1) {
        out({ type: "assistant", message: { id: "a", content: [{ type: "tool_use", id: "task1", name: "Task", input: { subagent_type: "reviewer", description: "review it" } }] } });
        out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "task1", content: "looks fine" }] } });
      }
      out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: id === 1 ? "main answer" : '"Fix the login loop."' } } });
      out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}

let server: ReturnType<typeof startServer>;
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => fakeClaude();
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await Bun.connect({ unix: sock, socket: { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("sub-agents list, a side question, a chore suggestion and the router's chore slot, all over the socket", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Side", buddy: "", local: true });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;

  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "fix the login loop" });
  await c.until((m) => m.type === "agent.event" && m.data.event.kind === "done");
  // The sub-agent row went out live and is in the list.
  expect(c.got.some((m) => m.type === "agent.event" && m.data.event.kind === "subagent" && m.data.event.name === "reviewer")).toBe(true);
  c.ask("agent.subagents", { workspaceId: ws.id });
  expect((await c.until((m) => m.type === "agent.subagents.result")).data.items).toEqual([{ id: "task1", name: "reviewer", state: "done", last: "looks fine" }]);

  // A side question: its events carry the side id, and the thread's history is unchanged.
  c.ask("agent.side", { workspaceId: ws.id, text: "what did you decide?" });
  const started = (await c.until((m) => m.type === "agent.side.started")).data;
  expect(started.workspaceId).toBe(ws.id);
  await c.until((m) => m.type === "agent.event" && m.data.workspaceId === started.sideId && m.data.event.kind === "done");
  c.ask("agent.history", { workspaceId: ws.id });
  const h = (await c.until((m) => m.type === "agent.history.result" && m.data.workspaceId === ws.id)).data;
  expect(h.lines.map((l: any) => l.role)).toEqual(["you", "agent"]);
  c.ask("agent.side.discard", { sideId: started.sideId });
  await c.until((m) => m.type === "pong");

  // A title from the chore model (the router's chore slot names it; here the same fake agent answers).
  c.ask("router.get");
  const pol = (await c.until((m) => m.type === "router.result")).data.policy;
  expect(pol.chore ?? null).toBeNull();
  c.ask("router.set", { policy: { ...pol, chore: { engine: "claude", model: "haiku-x" } } });
  await c.until((m) => m.type === "router.result" && m.data.policy.chore?.model === "haiku-x");
  c.ask("chore.suggest", { workspaceId: ws.id, kind: "title" });
  const t = (await c.until((m) => m.type === "chore.suggest.result")).data;
  expect(t).toMatchObject({ workspaceId: ws.id, kind: "title", why: null });
  expect(t.text).toBe("Fix the login loop");

  // A commit suggestion with nothing changed says so in words.
  c.ask("chore.suggest", { workspaceId: ws.id, kind: "commit" });
  const cm = (await c.until((m) => m.type === "chore.suggest.result" && m.data.kind === "commit")).data;
  expect(cm.text).toBeNull();
  expect(cm.why).toContain("nothing to commit");
  c.close();
});

test("switching agent over the socket answers with what was carried, and refuses the agent already in use", async () => {
  const c = await connect();
  c.ask("workspace.list");
  const list = await c.until((m) => m.type === "workspace.list.result");
  const ws = list.data.workspaces[0];
  c.ask("agent.switch", { workspaceId: ws.id, engine: "claude" });
  expect((await c.until((m) => m.type === "agent.refused" && m.data.why.includes("already answering"))).data.workspaceId).toBe(ws.id);
  c.close();
});
