// The whole path: socket request, a real git repo, a fresh worktree per run, a fake `claude`, the webhook socket, and a restart.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "../agents/process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-auto-srv-")));
const sock = join(tmp, "run", "b.sock");
const hooks = join(tmp, "run", "h.sock");
const repo = join(tmp, "repo");
const state = join(tmp, "state");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude: answers a user message with a word and a result, or asks first when the prompt says "ask". */
function fakeClaude(): Proc {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited, kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line);
      if (m.type === "user") {
        out({ type: "system", subtype: "init", session_id: "cs-auto", permissionMode: "manual", model: "fake" });
        if (JSON.stringify(m).includes("ask first")) out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
        else { out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "reviewed" } } }); out({ type: "result", subtype: "success", is_error: false, result: "reviewed" }); }
      }
      if (m.type === "control_response") out({ type: "result", subtype: "success", is_error: false, result: "ok" });
    },
  };
}

let server: ReturnType<typeof startServer>;
const prompts: string[] = [];
const modes: string[] = [];
const spawn: Spawn = (cmd, opts) => { modes.push(cmd.join(" ")); return fakeClaude(); };
const start = () => startServer({ socketPath: sock, hooksPath: hooks, deps, spawn, stateDir: state, worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 }, tickMs: 50 });
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  server = start();
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type + ":" + (g.data?.run?.status ?? "")))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("a weekday schedule is understood, an automation is made, run now makes a worktree and the run is recorded; a restart keeps it", async () => {
  const c = await connect();
  c.ask("automation.parse", { text: "weekdays at 8:30" });
  const p = await c.until((m) => m.type === "automation.parse.result");
  expect(p.data).toMatchObject({ ok: true, words: "weekdays 08:30", schedule: { kind: "daily", time: "08:30", days: [1, 2, 3, 4, 5] } });

  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  const spec = { name: "Review", prompt: "Review the repo", target: { kind: "project", projectId: proj.id }, agent: { engine: "claude" }, trigger: { kind: "manual" } };
  c.ask("automation.create", { spec: { ...spec, agent: { engine: "claude", mode: "bypassPermissions" } } });
  expect((await c.until((m) => m.type === "automation.refused")).data.why).toContain("skips questions");

  c.ask("automation.create", { spec });
  const st = await c.until((m) => m.type === "automation.state" && m.data.automations.length === 1);
  const id = st.data.automations[0].id;
  expect(JSON.stringify(st.data)).not.toMatch(/[0-9a-f]{48}/);
  c.ask("automation.run", { id });
  const fin = await c.until((m) => m.type === "automation.run.updated" && m.data.run.status === "done");
  expect(fin.data.run).toMatchObject({ outcome: "reviewed", source: "manual" });
  expect(fin.data.run.workspaceId).toMatch(/^ws-/);
  expect(modes.some((m) => m.includes("manual"))).toBe(true);
  c.ask("workspace.list");
  const list = (await c.until((m) => m.type === "workspace.list.result")).data;
  const ws = list.workspaces.find((w: any) => w.id === fin.data.run.workspaceId);
  expect(ws).toMatchObject({ local: false, buddy: "beepo" });
  c.close();

  server.stop();
  server = start();
  const c2 = await connect();
  c2.ask("automation.runs", { id });
  const runs = (await c2.until((m) => m.type === "automation.runs.result")).data.runs;
  expect(runs[0]).toMatchObject({ status: "done", outcome: "reviewed" });
  c2.close();
});

test("a run blocked on a question is needs-you until the user answers; the webhook socket takes an authorised post", async () => {
  const c = await connect();
  c.ask("workspace.list");
  const proj = (await c.until((m) => m.type === "workspace.list.result")).data.projects[0];
  c.ask("automation.create", { spec: { name: "Hooked", prompt: "Please ask first", target: { kind: "project", projectId: proj.id }, agent: { engine: "claude" }, trigger: { kind: "webhook", source: "webhook", event: "deploy.done" } } });
  const st = await c.until((m) => m.type === "automation.state" && m.data.automations.some((a: any) => a.name === "Hooked"));
  const id = st.data.automations.find((a: any) => a.name === "Hooked").id;
  c.ask("automation.secret", { id });
  const sec = (await c.until((m) => m.type === "automation.secret.result")).data;
  expect(sec.socket).toBe(hooks);

  const hit = (headers: Record<string, string>) => fetch(`http://localhost/hook/${id}`, { method: "POST", body: '{"env":"prod"}', headers, unix: hooks } as RequestInit);
  expect((await hit({ authorization: "Bearer nope", "x-belay-event": "deploy.done" })).status).toBe(401);
  expect((await hit({ authorization: `Bearer ${sec.secret}`, "x-belay-event": "deploy.done" })).status).toBe(202);
  const blocked = await c.until((m) => m.type === "automation.run.updated" && m.data.run.status === "needs-you");
  expect(blocked.data.run).toMatchObject({ source: "webhook", waiting: "Ran ls" });
  // The same approval card the workspace chat shows: only the user's answer settles it.
  const card = await c.until((m) => m.type === "agent.event" && m.data.event.kind === "approval");
  c.ask("agent.approve", { workspaceId: blocked.data.run.workspaceId, approvalId: card.data.event.id, optionId: card.data.event.options.find((o: any) => o.allow).id });
  await c.until((m) => m.type === "automation.run.updated" && m.data.run.id === blocked.data.run.id && m.data.run.status === "done");
  c.close();
});
