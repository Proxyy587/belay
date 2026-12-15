// The race requests over the real socket, with a fake `claude` that writes one file and finishes.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "../agents/process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-race-srv-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};
function fake(cwd: string): Proc {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let done!: (n: number) => void;
  const exited = new Promise<number>((r) => (done = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited, kill() { ended = true; wake?.(); done(0); },
    write(line) {
      if (JSON.parse(line).type !== "user") return;
      out({ type: "system", subtype: "init", session_id: "s-" + cwd.length, permissionMode: "manual", model: "fake" });
      writeFileSync(join(cwd, "made-" + cwd.slice(-1) + ".txt"), "x\n");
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
  const spawn: Spawn = (_c, o) => fake(o.cwd);
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt") });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("create, follow by push, compare, diff, pick over the socket; bad requests are refused in words", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;

  c.ask("race.create", { projectId: proj.id, title: "Socket race", prompt: "go", contenders: [{ engine: "claude" }] }); // one is not a race
  expect((await c.until((m) => m.type === "error")).data.message).toContain("invalid request race.create");

  c.ask("race.create", { projectId: proj.id, title: "Socket race", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude", model: "m" }], verify: "test -f a.txt" });
  const race = (await c.until((m) => m.type === "race.create.result")).data.race;
  expect(race.contenders.length).toBe(2);
  await c.until((m) => m.type === "race.updated" && m.data.race.id === race.id && m.data.race.status === "finished" && m.data.race.contenders.every((x: any) => x.verify.state === "passed"));

  c.ask("race.list");
  expect((await c.until((m) => m.type === "race.list.result")).data.races.map((r: any) => r.id)).toEqual([race.id]);
  c.ask("race.compare", { id: race.id });
  const cmp = (await c.until((m) => m.type === "race.compare.result")).data.compare;
  expect(cmp.files.map((f: any) => f.path).sort()).toEqual(["made-1.txt", "made-2.txt"]);
  const [w1, w2] = race.contenders.map((x: any) => x.workspaceId);
  c.ask("race.diff", { id: race.id, workspaceId: w1, path: "made-1.txt" });
  expect((await c.until((m) => m.type === "race.diff.result")).data.diff).toContain("+x");

  c.ask("race.pick", { id: race.id, winner: "ws-nope12" });
  expect((await c.until((m) => m.type === "race.refused")).data.why).toContain("not in this race");
  c.ask("race.pick", { id: race.id, winner: w1, files: [{ from: w2, path: "made-2.txt" }] });
  const picked = (await c.until((m) => m.type === "race.pick.result")).data;
  expect(picked.race.status).toBe("picked");
  expect(picked.kept).toEqual([]);
  c.ask("race.status", { id: "race-zzzzzz" });
  await c.until((m) => m.type === "race.refused" && m.data.why === "no such race");
  c.close();
});
