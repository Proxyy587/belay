// Over the socket: a turn's changes appear as turn.diff.*, and review comments sent mid-turn wait for the next turn.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "../agents/process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-turndiff-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude: on a user message it edits a file in its folder, asks for approval, and ends the turn when answered. */
function fakeClaude(cwd: string): Proc & { sent: any[] } {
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
        const n = sent.filter((x) => x.type === "user").length;
        if (n === 1) writeFileSync(join(cwd, "a.txt"), "x\nsecond\nthird\n");
        out({ type: "system", subtype: "init", session_id: "cs-td", permissionMode: "manual", model: "fake" });
        out({ type: "control_request", request_id: "rq" + n, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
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
  const spawn: Spawn = (_cmd, opts) => (agent = fakeClaude(opts.cwd));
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

test("a turn's changes are listed and fetched; comments sent mid-turn queue as the next message", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Turn diffs", buddy: "", local: true });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;

  c.ask("agent.send", { workspaceId: ws.id, engine: "claude", text: "add two lines", mode: "manual" });
  const card = (await c.until((m) => m.type === "agent.event" && m.data.event.kind === "approval")).data.event;

  // A comment on lines 2 to 3, sent while the agent is still working: queued, nothing interrupts it.
  c.ask("workspace.review.add", { id: ws.id, path: "a.txt", line: 2, endLine: 3, side: "new", text: "name these better", lineText: "second" });
  await c.until((m) => m.type === "workspace.review.result");
  c.ask("workspace.review.send", { id: ws.id, engine: "claude", mode: "manual" });
  const sent = await c.until((m) => m.type === "workspace.review.sent");
  expect(sent.data.queued).toBe(true);
  expect(agent.sent.filter((m) => m.type === "user").length).toBe(1);

  c.ask("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: "allow" });
  const upd = await c.until((m) => m.type === "turn.diff.updated");
  expect(upd.data.turn.files).toEqual([{ path: "a.txt", added: 2, removed: 0, binary: false }]);

  // After the turn the queued message goes out as the next one, and the comment is marked sent.
  await c.until(() => agent.sent.filter((m) => m.type === "user").length === 2);
  const second = agent.sent.filter((m) => m.type === "user")[1].message.content[0].text as string;
  expect(second).toContain("lines 2 to 3");
  expect(second).toContain("name these better");

  c.ask("turn.diff.list", { id: ws.id });
  const list = (await c.until((m) => m.type === "turn.diff.list.result")).data.turns;
  expect(list.length).toBe(1);
  c.ask("turn.diff.get", { id: ws.id, turnId: list[0].turnId, path: "a.txt" });
  const got = (await c.until((m) => m.type === "turn.diff.get.result")).data;
  expect(got.diff).toContain("+second");
  expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("x\nsecond\nthird\n");

  c.ask("turn.diff.get", { id: ws.id, turnId: "run-ffffffffff" });
  expect((await c.until((m) => m.type === "workspace.refused" || m.type === "turn.diff.refused")).data.why).toContain("gone");

  // context.breakdown answers even when the agent reports nothing: all null, source none or meter, never invented figures.
  c.ask("context.breakdown", { id: ws.id });
  const cb = (await c.until((m) => m.type === "context.breakdown.result", 6000)).data.breakdown;
  expect(cb.id).toBe(ws.id); expect(cb.categories).toEqual([]); expect(["none", "meter", "agent"]).toContain(cb.source);

  // Undo: the file changed since is refused; as the turn left it, it goes back and the turn is pushed again with `undone`.
  const wsPath = ws.path as string;
  const file = join(wsPath, "a.txt");
  const mine = readFileSync(file, "utf8");
  writeFileSync(file, mine + "mine\n");
  c.ask("turn.file.undo", { id: ws.id, turnId: list[0].turnId, path: "a.txt" });
  await c.until((m) => m.type === "workspace.refused" && String(m.data.why).includes("changed since"));
  expect(readFileSync(file, "utf8")).toBe(mine + "mine\n");
  writeFileSync(file, mine);
  c.ask("turn.file.undo", { id: ws.id, turnId: list[0].turnId, path: "a.txt" });
  const ur = await c.until((m) => m.type === "turn.file.undo.result");
  expect(ur.data.turn.files[0].undone).toBe(true);
  expect(readFileSync(file, "utf8")).toBe("x\n");
  c.close();
});
