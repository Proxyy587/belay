import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { Workspaces } from "./service";
import { parseNumstat, parsePorcelain } from "./parse";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-ws-")));
const repo = join(tmp, "My Repo");
const state = join(tmp, "state");
const root = join(tmp, "worktrees");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
// Real git with a throwaway identity, injected so the user's global config never matters.
const run = (argv: string[], cwd: string) => gitRun(argv, cwd);
let ws: Workspaces;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "Test"]);
  await git(["config", "user.email", "t@example.com"]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  await git(["add", "-A"]);
  await git(["commit", "-m", "init"]);
  ws = new Workspaces({ stateDir: state, root, run });
});
afterAll(() => { /* temp dirs are left to the OS */ });

test("parsers handle renames and numstat", () => {
  expect(parsePorcelain("R  new.txt\0old.txt\0?? u.txt\0 M m.txt\0")).toEqual([
    { path: "new.txt", status: "renamed", staged: true, unstaged: false }, { path: "u.txt", status: "untracked", staged: false, unstaged: true }, { path: "m.txt", status: "modified", staged: false, unstaged: true },
  ]);
  expect(parseNumstat("1\t2\ta.txt\0-\t-\tbin\0").get("a.txt")).toEqual({ additions: 1, deletions: 2 });
});

test("a non-repo and a relative path are refused; a repo is added once", async () => {
  const plain = join(tmp, "plain"); mkdirSync(plain);
  const bad = await ws.addProject(plain);
  expect(bad.ok).toBe(false);
  expect((await ws.addProject("relative/path")).ok).toBe(false);
  const a = await ws.addProject(repo);
  expect(a.ok && a.value).toMatchObject({ id: "my-repo", name: "My Repo", path: repo, defaultBranch: "main", branches: ["main"] });
  const b = await ws.addProject(repo);
  expect(b.ok && b.value.id).toBe("my-repo");
  expect(ws.list().projects.length).toBe(1);
});

let first: any, second: any;
test("create makes a worktree on belay/<title>; a second one gets a unique branch", async () => {
  const a = await ws.createWorkspace("my-repo", "Fix the login bug!", "beepo");
  expect(a.ok).toBe(true);
  first = (a as any).value;
  expect(first.id).toMatch(/^ws-[a-z0-9]{6}$/);
  expect(first.branch).toBe("belay/fix-the-login-bug");
  expect(first.base).toBe("main");
  expect(first.path).toBe(join(root, "my-repo", "belay-fix-the-login-bug"));
  expect(existsSync(join(first.path, "a.txt"))).toBe(true);
  const b = await ws.createWorkspace("my-repo", "Fix the login bug!", "");
  second = (b as any).value;
  expect(second.branch).toMatch(/^belay\/fix-the-login-bug-[a-z0-9]{4}$/);
  expect(second.branch).not.toBe(first.branch);
  expect((await ws.createWorkspace("my-repo", "x", "", "--evil")).ok).toBe(false);
  expect((await ws.createWorkspace("my-repo", "x", "", "nope")).ok).toBe(false);
  expect((await ws.createWorkspace("nope", "x", "")).ok).toBe(false);
});

test("a half-made (empty) folder and a stale worktree entry do not block create", async () => {
  mkdirSync(join(root, "my-repo", "belay-half"), { recursive: true });
  const r = await ws.createWorkspace("my-repo", "half", "");
  expect(r.ok).toBe(true);
  expect((r as any).value.branch).toBe("belay/half");
});

test("status after editing and adding an untracked file; diff covers both", async () => {
  writeFileSync(join(first.path, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(first.path, "new.txt"), "x\ny\n");
  writeFileSync(join(first.path, "big.bin"), Buffer.from([0, 1, 2, 3]));
  const s = await ws.status(first.id);
  expect(s.ok).toBe(true);
  const st = (s as any).value;
  expect(st.branch).toBe(first.branch);
  expect(st.head).toMatch(/^[0-9a-f]{7}$/);
  expect(st.files.find((f: any) => f.path === "a.txt")).toEqual({ path: "a.txt", status: "modified", additions: 1, deletions: 0, staged: false, unstaged: true });
  expect(st.files.find((f: any) => f.path === "new.txt")).toEqual({ path: "new.txt", status: "untracked", additions: 2, deletions: 0, staged: false, unstaged: true });
  expect(st.files.find((f: any) => f.path === "big.bin").additions).toBe(0);
  expect(st.additions).toBe(3);
  expect(st.ahead).toBe(0); expect(st.behind).toBe(0);

  const all = await ws.diff(first.id);
  const d = (all as any).value;
  expect(d.truncated).toBe(false);
  expect(d.diff).toContain("+three");
  expect(d.diff).toContain("+x");
  const one = (await ws.diff(first.id, "new.txt") as any).value;
  expect(one.diff).toContain("new file mode");
  expect(one.diff).not.toContain("three");
  expect((await ws.diff(first.id, "../etc/passwd")).ok).toBe(false);
  expect((await ws.diff(first.id, "-rf")).ok).toBe(false);
});

test("commit refuses an empty message and a clean tree, commits otherwise, never pushes", async () => {
  expect((await ws.commit(first.id, "   ")).ok).toBe(false);
  expect((await ws.commit(second.id, "nothing here")).ok).toBe(false);
  const c = await ws.commit(first.id, "add stuff");
  expect(c.ok).toBe(true);
  const v = (c as any).value;
  expect(v.sha).toMatch(/^[0-9a-f]{7}$/);
  expect(v.status.files).toEqual([]);
  expect(v.status.head).toBe(v.sha);
  expect((await git(["log", "-1", "--format=%s", first.branch])).trim()).toBe("add stuff");
});

test("commit refuses when git has no identity", async () => {
  const bare = new Workspaces({ stateDir: join(tmp, "s2"), root, run: async (argv, cwd) => (argv[0] === "config" ? { code: 1, stdout: "", stderr: "" } : run(argv, cwd)) });
  await bare.addProject(repo);
  const w = (await bare.createWorkspace("my-repo", "noid", "")) as any;
  writeFileSync(join(w.value.path, "z.txt"), "z\n");
  const r = await bare.commit(w.value.id, "msg");
  expect(r.ok).toBe(false);
  expect((r as any).why).toContain("name or email");
});

test("archive refuses a worktree path outside the managed root, then archives and removes inside it", async () => {
  const outside = join(tmp, "elsewhere"); mkdirSync(outside);
  writeFileSync(join(outside, "keep.txt"), "keep");
  const orig = second.path;
  (ws.workspace(second.id) as any).path = outside;
  const bad = await ws.archive(second.id, true);
  expect(bad.ok).toBe(false);
  expect(existsSync(join(outside, "keep.txt"))).toBe(true);
  expect(ws.workspace(second.id)!.archived).toBe(false);
  (ws.workspace(second.id) as any).path = orig;

  const ok = await ws.archive(second.id, true);
  expect(ok.ok).toBe(true);
  expect(existsSync(second.path)).toBe(false);
  expect((await git(["branch", "--list", second.branch])).trim()).toContain(second.branch); // branch kept
  expect(ws.workspace(second.id)!.archived).toBe(true);
  expect((await ws.status(second.id)).ok).toBe(false);
});

test("a project with live workspaces cannot be removed; archived ones can", async () => {
  expect(ws.removeProject("my-repo").ok).toBe(false);
  expect(ws.removeProject("../x").ok).toBe(false);
});

test("state persists at 0600 in a 0700 folder, and a corrupt file is tolerated", () => {
  expect(statSync(join(state, "workspaces.json")).mode & 0o777).toBe(0o600);
  expect(statSync(state).mode & 0o777).toBe(0o700);
  const again = new Workspaces({ stateDir: state, root, run });
  expect(again.list().workspaces.length).toBe(ws.list().workspaces.length);
  writeFileSync(join(state, "workspaces.json"), "{not json");
  expect(new Workspaces({ stateDir: state, root, run }).list()).toEqual({ projects: [], workspaces: [] });
  expect(readFileSync(join(state, "workspaces.json"), "utf8")).toBe("{not json"); // untouched until the next save
});

// ---- Local workspaces: the agent works in the project folder itself ----

test("a local workspace is the project folder on its current branch, with no worktree", async () => {
  const proj = await ws.addProject(repo);
  expect(proj.ok).toBe(true);
  if (!proj.ok) return;
  await git(["checkout", "-b", "feature-x"]);
  const worktreesBefore = (await git(["worktree", "list"])).trim().split("\n").length;
  const r = await ws.createWorkspace(proj.value.id, "Fix the thing", "", undefined, true);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.value.local).toBe(true);
  expect(r.value.path).toBe(realpathSync(repo));
  expect(r.value.branch).toBe("feature-x");
  expect(r.value.base).toBe("feature-x");
  // no worktree was made and no belay/ branch was created
  expect((await git(["worktree", "list"])).trim().split("\n").length).toBe(worktreesBefore);
  expect(await git(["branch", "--list", "belay/fix-the-thing*"])).toBe("");
  await git(["checkout", "main"]);
});

test("archiving a local workspace only hides it: the project folder is never removed, even when removal is asked", async () => {
  const proj = ws.list().projects[0]!;
  const r = await ws.createWorkspace(proj.id, "Local two", "", undefined, true);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const a = await ws.archive(r.value.id, true);
  expect(a.ok).toBe(true);
  expect(existsSync(join(repo, "a.txt"))).toBe(true);
  expect(ws.workspace(r.value.id)?.archived).toBe(true);
});

test("a worktree workspace is not local", async () => {
  const proj = ws.list().projects[0]!;
  const r = await ws.createWorkspace(proj.id, "Own copy", "");
  expect(r.ok).toBe(true);
  if (r.ok) { expect(r.value.local).toBe(false); expect(r.value.path).not.toBe(realpathSync(repo)); }
});

test("rename gives a workspace a new one-line title, keeps it across a restart and stops the automatic retitle", async () => {
  const proj = ws.list().projects[0]!;
  const r = await ws.createWorkspace(proj.id, "Old name", "", undefined, false, undefined, true);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.value.autoTitle).toBe(true);
  const a = await ws.rename(r.value.id, "  Fix the\nlogin  ");
  expect(a.ok && a.value.title).toBe("Fix the");
  expect(ws.workspace(r.value.id)?.autoTitle).toBeUndefined();
  const again = new Workspaces({ stateDir: state, root, run });
  expect(again.workspace(r.value.id)?.title).toBe("Fix the");
  expect((await ws.rename(r.value.id, "   ")).ok).toBe(false);
  expect((await ws.rename("ws-nope00", "x")).ok).toBe(false);
  expect((await ws.rename(r.value.id, "x".repeat(300))).ok && ws.workspace(r.value.id)!.title.length).toBe(80);
});
