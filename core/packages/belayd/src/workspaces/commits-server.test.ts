// Over the socket: workspace.commits lists what the branch has committed since its base, and workspace.commits.diff returns one patch.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-commits-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[], cwd = repo) => gitRun(a, cwd);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt") });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("commits of a workspace branch are listed and one is fetched; bad asks are refused", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "Commits", buddy: "" });
  const ws = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;

  c.ask("workspace.commits", { id: ws.id });
  const empty = await c.until((m) => m.type === "workspace.commits.result");
  expect(empty.data.commits).toEqual([]);

  writeFileSync(join(ws.path, "b.txt"), "bee\n");
  await gitRun(["add", "-A"], ws.path); await gitRun(["commit", "-m", "add b"], ws.path);
  c.ask("workspace.commits", { id: ws.id });
  const r = await c.until((m) => m.type === "workspace.commits.result" && m.data.commits.length === 1);
  expect(r.data.commits[0].subject).toBe("add b");
  expect(r.data.base).toBe(ws.base);

  c.ask("workspace.commits.diff", { id: ws.id, sha: r.data.commits[0].sha });
  const d = await c.until((m) => m.type === "workspace.commits.diff.result");
  expect(d.data.diff).toContain("+bee");

  c.ask("workspace.commits.diff", { id: ws.id, sha: "--stat" });
  const bad = await c.until((m) => m.type === "workspace.refused");
  expect(bad.data.why).toBe("that is not a commit");
  c.ask("workspace.commits", { id: "ws-zzzzzz" });
  await c.until((m) => m.type === "workspace.refused" && m.data.why === "that workspace is gone");
  c.close();
});
