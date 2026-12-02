import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus } from "@belay/protocol";
import { AgentManager } from "../agents/manager";
import type { Proc, Spawn } from "../agents/process";
import { gitRun } from "../workspaces/git";
import { Workspaces } from "../workspaces/service";
import { ToolHost, type ToolCtx } from "./host";
import { ToolServer } from "./socket";
import { helperTools } from "./helpers";

/** A stand-in for `claude`: every user message gets a streamed answer, then a result. A message that says "ask" first raises a permission request. */
function fakeClaude(): { proc: Proc; spawned: string[] } {
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let resolveExit!: (n: number) => void;
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  let pendingAsk: string | null = null;
  const proc: Proc = {
    write(line) {
      const m = JSON.parse(line);
      if (m.type === "user") {
        const text = m.message.content[0].text as string;
        out({ type: "system", subtype: "init", session_id: "s-1", model: "m", permissionMode: "manual" });
        if (text.includes("ask")) { pendingAsk = "r1"; out({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } }); return; }
        setTimeout(() => { out({ type: "assistant", message: { id: "a", content: [{ type: "text", text: `done: ${text}` }] } }); out({ type: "result", subtype: "success", is_error: false }); }, 30);
      } else if (m.type === "control_response" && pendingAsk) {
        pendingAsk = null;
        out({ type: "assistant", message: { id: "b", content: [{ type: "text", text: m.response.response.behavior === "allow" ? "ran it" : "was refused" }] } });
        out({ type: "result", subtype: "success", is_error: false });
      }
    },
    lines: (async function* () { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } })(),
    kill() { ended = true; wake?.(); resolveExit(0); },
    exited: new Promise<number>((r) => (resolveExit = r)),
  };
  return { proc, spawned: [] };
}

async function setup() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-helpers-")));
  const repo = join(tmp, "repo");
  mkdirSync(repo);
  const git = async (a: string[]) => { const r = await gitRun(a, repo); if (r.code) throw new Error(r.stderr); };
  await git(["init", "-b", "main"]); await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.com"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  const workspaces = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt"), run: (a, c) => gitRun(a, c) });
  const project = await workspaces.addProject(repo);
  if (!project.ok) throw new Error(project.why);
  const pushed: [string, AgentEvent][] = [];
  const spawns: string[][] = [];
  const server = new ToolServer(join(tmp, "t.sock"), new ToolHost());
  const spawn: Spawn = (cmd) => { spawns.push(cmd); return fakeClaude().proc; };
  const agents = new AgentManager({
    workspacePath: (id) => workspaces.workspace(id)?.path ?? null,
    engine: async (id) => ({ id, name: "Claude Code", installed: true, path: "/bin/claude", version: "2", auth: "signed-in", method: "claude.ai", plan: "pro", verified: true } as EngineStatus),
    push: (w, e) => pushed.push([w, e]), env: { PATH: "/usr/bin" }, home: "/h", spawn,
    tools: { server, command: ["belayd"], socketPath: join(tmp, "t.sock"), note: () => {} },
  });
  const host = new ToolHost();
  host.add(...helperTools({ agents, workspaces }));
  const parent = await workspaces.createWorkspace(project.value.id, "parent task", "", undefined, false);
  if (!parent.ok) throw new Error(parent.why);
  const asks: string[] = [];
  const ctx = (thread: string, answer = true): ToolCtx => ({ thread, engine: "claude", mode: "manual", ask: async (q) => { asks.push(q.title); return answer; }, note: () => {} });
  return { workspaces, agents, host, parent: parent.value, ctx, asks, pushed, spawns, project: project.value };
}

describe("helper agents", () => {
  test("spawn asks first; a refusal makes nothing", async () => {
    const s = await setup();
    const r = await s.host.call("spawn_agent", { title: "fix tests", prompt: "do it" }, s.ctx(s.parent.id, false));
    expect(r.error).toBe(true);
    expect(s.workspaces.childrenOf(s.parent.id)).toHaveLength(0);
  });

  test("spawn, wait, read, list: a helper gets its own worktree, parent link and the mcp tools", async () => {
    const s = await setup();
    const c = s.ctx(s.parent.id);
    const r = await s.host.call("spawn_agent", { title: "fix tests", prompt: "please fix" }, c);
    expect(r.error).toBe(false);
    const kid = s.workspaces.childrenOf(s.parent.id)[0]!;
    expect(kid.parent).toBe(s.parent.id);
    expect(kid.branch).toBe("belay/fix-tests");
    expect(kid.path).not.toBe(s.parent.path);
    expect(s.spawns[0]).toContain("--mcp-config");
    expect(s.spawns[0]).toContain("--allowedTools");
    const w = await s.host.call("wait_agent", { id: kid.id, timeout_seconds: 5 }, c);
    expect(w.result.text).toContain(`${kid.id} finished`);
    expect(w.result.text).toContain("done: please fix");
    expect(w.result.text).toContain("Files changed: 0");
    expect((await s.host.call("read_agent", { id: kid.id }, c)).result.text).toContain("done: please fix");
    expect((await s.host.call("list_agents", {}, c)).result.text).toContain("fix tests");
    const more = await s.host.call("message_agent", { id: kid.id, text: "again" }, c);
    expect(more.error).toBe(false);
    expect((await s.host.call("wait_agent", { id: kid.id, timeout_seconds: 5 }, c)).result.text).toContain("done: again");
  });

  test("wait reports blocked when the helper needs you, and never answers for you", async () => {
    const s = await setup();
    const c = s.ctx(s.parent.id);
    await s.host.call("spawn_agent", { title: "needs ok", prompt: "ask me" }, c);
    const kid = s.workspaces.childrenOf(s.parent.id)[0]!;
    const w = await s.host.call("wait_agent", { id: kid.id, timeout_seconds: 5 }, c);
    expect(w.result.text).toContain("waiting for the user");
    expect(s.agents.state(kid.id).state).toBe("blocked");
    // the user, not the parent, answers
    const card = s.pushed.find(([ws, e]) => ws === kid.id && e.kind === "approval")![1] as Extract<AgentEvent, { kind: "approval" }>;
    expect(s.agents.approve(kid.id, card.id, "deny")).toBe(true);
    expect((await s.host.call("wait_agent", { id: kid.id, timeout_seconds: 5 }, c)).result.text).toContain("was refused");
  });

  test("a parent only reaches its own helpers, and helpers stop at the depth and count limits", async () => {
    const s = await setup();
    const c = s.ctx(s.parent.id);
    const other = await s.workspaces.createWorkspace(s.project.id, "other", "", undefined, false);
    if (!other.ok) throw new Error();
    expect((await s.host.call("wait_agent", { id: other.value.id }, c)).error).toBe(true);
    await s.host.call("spawn_agent", { title: "level one", prompt: "go" }, c);
    const one = s.workspaces.childrenOf(s.parent.id)[0]!;
    await s.host.call("spawn_agent", { title: "level two", prompt: "go" }, s.ctx(one.id));
    const two = s.workspaces.childrenOf(one.id)[0]!;
    expect(s.workspaces.depth(two.id)).toBe(2);
    const deeper = await s.host.call("spawn_agent", { title: "level three", prompt: "go" }, s.ctx(two.id));
    expect(deeper.error).toBe(true);
    expect(deeper.result.text).toContain("as deep as helpers go");
  });

  test("a helper never gets a mode that skips questions", async () => {
    const s = await setup();
    const c = { ...s.ctx(s.parent.id), mode: "bypassPermissions" };
    await s.host.call("spawn_agent", { title: "careful", prompt: "go" }, c);
    expect(s.spawns[0]![s.spawns[0]!.indexOf("--permission-mode") + 1]).toBe("manual");
  });
});
