// T-42 and T-47 over the socket, the way the app sends them: checks, recipes, merge-back and a fan-out whose agent is not installed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreReply, ShellRequest } from "@belay/protocol";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-fanout-")));
const sock = join(tmp, "run", "f.sock");
const repo = join(tmp, "repo");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;
const git = async (a: string[], cwd = repo) => { const r = await gitRun(a, cwd); if (r.code) throw new Error(r.stderr); return r.stdout.trim(); };

beforeAll(async () => {
  mkdirSync(join(repo, "src"), { recursive: true });
  await git(["init", "-b", "main"]); await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { test: "bun test" } })); writeFileSync(join(repo, "bun.lock"), "");
  writeFileSync(join(repo, "src/a.ts"), "// TODO fix\nexport const a = 1;\n");
  writeFileSync(join(repo, "a.test.ts"), `import { test, expect } from "bun:test";\ntest("ok", () => { expect(1).toBe(1); });\n`);
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => { expect(ShellRequest.safeParse({ type, ...data }).success).toBe(true); s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"); }, close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 20000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("checks, recipes, merge-back and a refused fan-out, over the socket (every reply matches the protocol)", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  c.ask("workspace.create", { projectId: proj.id, title: "add b", buddy: "" });
  const w = (await c.until((m) => m.type === "workspace.create.result")).data.workspace;

  // Checks: detected, idle, then run; the result arrives as a push and a failing test links to its line.
  c.ask("checks.state", { workspaceId: w.id });
  const idle = await c.until((m) => m.type === "checks.state.result");
  expect(idle.data.rows.map((r: any) => [r.id, r.state])).toEqual([[":test", "idle"]]);
  writeFileSync(join(w.path, "a.test.ts"), `import { test, expect } from "bun:test";\ntest("bad", () => { expect(1).toBe(2); });\n`);
  c.ask("checks.run", { workspaceId: w.id });
  const done = await c.until((m) => m.type === "checks.state.result" && m.data.rows[0]?.state === "fail");
  expect(done.data.rows[0].failures[0]).toMatchObject({ kind: "test", title: "bad", file: "a.test.ts", line: 2 });
  for (const m of c.got) expect(CoreReply.safeParse({ type: m.type, ...m.data }).success).toBe(true);
  c.ask("checks.watch", { workspaceId: w.id, on: true });
  await c.until((m) => m.type === "checks.state.result" && m.data.watching === true);
  c.ask("checks.watch", { workspaceId: w.id, on: false });
  await c.until((m) => m.type === "checks.state.result" && m.data.watching === false);
  c.ask("checks.state", { workspaceId: "ws-nope00" });
  expect((await c.until((m) => m.type === "checks.refused")).data.why).toContain("no such workspace");

  // Recipes: save, run, accept, and the review is remembered.
  c.ask("recipe.save", { projectId: proj.id, recipe: { id: "todo", name: "TODOs", kind: "grep", pattern: "TODO", globs: ["src/**"], fix: "" } });
  expect((await c.until((m) => m.type === "recipe.list.result")).data.recipes[0].id).toBe("todo");
  c.ask("recipe.run", { projectId: proj.id, id: "todo" });
  const found = (await c.until((m) => m.type === "recipe.run.result")).data.findings;
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ file: "src/a.ts", line: 1, decision: "pending" });
  c.ask("recipe.review", { projectId: proj.id, id: "todo", key: found[0].key, decision: "accept" });
  c.ask("recipe.run", { projectId: proj.id, id: "todo" });
  await c.until((m) => m.type === "recipe.run.result" && m.data.findings[0]?.decision === "accept");
  c.ask("recipe.save", { projectId: proj.id, recipe: { id: "bad", name: "bad", kind: "grep", pattern: "(", globs: [], fix: "" } });
  expect((await c.until((m) => m.type === "fanout.refused")).data.why).toContain("regular expression");

  // Scope alarms start empty.
  c.ask("scope.list", { workspaceId: w.id });
  expect((await c.until((m) => m.type === "scope.list.result")).data.alarms).toEqual([]);

  // Merge-back: commit something in the worktree, then merge with checks on the result. The test in the worktree is bad, so first fix it.
  writeFileSync(join(w.path, "a.test.ts"), `import { test, expect } from "bun:test";\ntest("ok", () => { expect(1).toBe(1); });\n`);
  writeFileSync(join(w.path, "b.txt"), "b\n");
  await git(["add", "-A"], w.path); await git(["commit", "-qm", "add b"], w.path);
  c.ask("merge.plan", { workspaceId: w.id });
  const plan = (await c.until((m) => m.type === "merge.plan.result")).data.plan;
  expect(plan).toMatchObject({ branch: w.branch, base: "main", blocked: null });
  expect(plan.commits.map((x: any) => x.subject)).toEqual(["add b"]);
  c.ask("merge.run", { workspaceId: w.id, runChecks: true });
  const merged = (await c.until((m) => m.type === "merge.result")).data.result;
  expect(merged.outcome).toBe("merged");
  expect(merged.checks.map((r: any) => r.state)).toEqual(["pass"]);
  expect(existsSync(join(repo, "b.txt"))).toBe(true);
  expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("b\n");

  // Fan-out with no agent installed: refused in words, and no worktree is left behind.
  c.ask("fanout.start", { projectId: proj.id, findings: [{ title: "one", detail: "" }, { title: "two", detail: "" }], engine: "claude", instruction: "" });
  const refused = (await c.until((m) => m.type === "fanout.refused" && /No agent could start/.test(m.data.why))).data.why;
  expect(refused).toContain("not installed");
  c.ask("fanout.list", { projectId: proj.id });
  expect((await c.until((m) => m.type === "fanout.list.result")).data.groups).toEqual([]);
  c.close();
});
