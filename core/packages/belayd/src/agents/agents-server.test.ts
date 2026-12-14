// The whole path: a real git repo, a real workspace, a message over the socket, a fake `claude`, and the events coming back.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "./process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-agents-")));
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
let lastCwd = "";
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = (_cmd, opts) => { lastCwd = opts.cwd; return (agent = fakeClaude()); };
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

/** A connection that stays open: send requests, read every line. */
async function connect() {
  const got: any[] = []; let buf = "";
  const sock_ = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => sock_.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => sock_.end(),
    until: async (f: (m: any) => boolean, ms = 3000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("a message to a workspace's agent streams back, waits for the user's answer, and finishes", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Try the agent", buddy: "", local: true });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;
  expect(ws.local).toBe(true);

  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "list the files", mode: "manual" });
  const card = (await c.until((m) => m.type === "agent.event" && m.data.event.kind === "approval")).data.event;
  expect(card.title).toBe("Ran ls");
  expect(c.got.some((m) => m.type === "agent.event" && m.data.event.kind === "text" && m.data.event.text === "working")).toBe(true);
  expect(c.got.every((m) => m.type !== "agent.event" || m.data.workspaceId === ws.id)).toBe(true);
  expect(agent.sent.some((m) => m.type === "control_response")).toBe(false); // nothing was allowed on its own

  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "again" });
  expect((await c.until((m) => m.type === "agent.refused")).data.why).toContain("still working");

  c.ask("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: "allow" });
  await c.until((m) => m.type === "agent.event" && m.data.event.kind === "done");
  expect(c.got.find((m) => m.type === "agent.event" && m.data.event.kind === "done").data.event.reason).toBe("end");
  expect(agent.sent.find((m) => m.type === "control_response").response.response.behavior).toBe("allow");
  expect(agent.sent.find((m) => m.type === "user").message.content[0].text).toBe("list the files");
  c.close();
});

test("you can talk to a buddy itself: it runs in the buddy's own folder, and the chat is still there after reconnecting", async () => {
  const c = await connect();
  c.ask("agent.send", { workspaceId: "beepo", engine: "claude", text: "hello beepo", mode: "manual" });
  const card = (await c.until((m) => m.type === "agent.event" && m.data.workspaceId === "beepo" && m.data.event.kind === "approval")).data.event;
  expect(lastCwd).toBe(join(tmp, "state", "buddies", "beepo")); // not inside any of your projects
  c.ask("agent.approve", { workspaceId: "beepo", approvalId: card.id, optionId: "allow" });
  await c.until((m) => m.type === "agent.event" && m.data.workspaceId === "beepo" && m.data.event.kind === "done");
  c.close();

  const again = await connect(); // a new connection, as after the app restarts
  again.ask("agent.history", { workspaceId: "beepo" });
  const h = (await again.until((m) => m.type === "agent.history.result")).data;
  expect(h.workspaceId).toBe("beepo");
  expect(h.lines.map((l: any) => [l.role, l.text])).toEqual([["you", "hello beepo"], ["agent", "working"]]);
  again.ask("agent.send", { workspaceId: "nobody", engine: "claude", text: "hi" });
  expect((await again.until((m) => m.type === "agent.refused" && m.data.workspaceId === "nobody")).data.why).toContain("gone or archived");
  again.close();
});

test("a client that connects while a card is open can ask for it (the app restarted): the same options, gone once answered", async () => {
  const c = await connect();
  c.ask("agent.send", { workspaceId: "beepo", engine: "claude", text: "again beepo", mode: "manual" });
  const card = (await c.until((m) => m.type === "agent.event" && m.data.workspaceId === "beepo" && m.data.event.kind === "approval")).data.event;
  c.close();
  const again = await connect();
  again.ask("agent.cards");
  const r = (await again.until((m) => m.type === "agent.cards.result")).data;
  expect(r.cards).toEqual([{ workspaceId: "beepo", event: card }]);
  again.ask("agent.approve", { workspaceId: "beepo", approvalId: card.id, optionId: "allow" });
  await again.until((m) => m.type === "agent.event" && m.data.event.kind === "done");
  again.ask("agent.cards");
  const last = [...again.got].reverse().find((m) => m.type === "agent.cards.result");
  await again.until((m) => m.type === "agent.cards.result" && again.got.filter((x) => x.type === "agent.cards.result").length >= 2);
  expect([...again.got].reverse().find((m) => m.type === "agent.cards.result").data.cards).toEqual([]);
  void last;
  again.close();
});

test("the run limit and your own agents are set over the socket; a bad command is refused in words", async () => {
  const c = await connect();
  c.ask("agent.limit", { max: 3 });
  await c.until((m) => m.type === "pong");
  c.ask("agents.custom.list");
  expect((await c.until((m) => m.type === "agents.custom.result")).data.agents).toEqual([]);
  c.ask("agents.custom.add", { name: "Mine", command: "a | b" });
  expect((await c.until((m) => m.type === "agents.custom.refused")).data.why).toContain("Pipes");
  c.ask("agent.limit", { max: 0 }); // out of range is not a known request
  await c.until((m) => m.type === "error");
  c.close();
});

test("accounts: the system login of each agent is listed and default; unknown ones are refused in words", async () => {
  const c = await connect();
  c.ask("accounts.list");
  const r = (await c.until((m) => m.type === "accounts.result")).data;
  expect(r.accounts.map((a: any) => [a.id, a.isDefault])).toEqual([["default-claude", true], ["default-codex", true]]);
  expect(r.accounts[0].auth).toBe("signed-in"); // what the (fake) CLI said
  expect(r.accounts[1].auth).toBe("unknown"); // codex is not installed in this test
  c.ask("accounts.default", { id: "ac-gone123" });
  expect((await c.until((m) => m.type === "accounts.refused")).data.why).toContain("gone");
  c.ask("accounts.insight", { id: "ac-gone123" });
  await c.until((m) => m.type === "accounts.refused" && m.data.why.includes("gone"));
  c.close();
});
