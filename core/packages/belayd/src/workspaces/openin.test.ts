// Existing worktrees, branches and pull requests as workspaces. Real temp repos, a local bare "GitHub" and a fake `gh`.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { GitFlow, makeGhRun } from "./gitflow";
import { parsePrRef, parseWorktrees } from "./parse";
import { Pulls } from "./pulls";
import { Workspaces } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-openin-")));
const repo = join(tmp, "repo");
const bare = join(tmp, "origin.git");
const fake = join(tmp, "fakebin");
const paradevWt = join(tmp, ".paradev", "worktrees", "repo", "add-login"); // where Paradev puts a workspace
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };

const FAKE_GH = `#!/bin/bash
case "$1 $2" in
  "--version "*) exit 0;;
  "auth status") exit 0;;
  "pr view") echo '{"headRefName":"theirs","baseRefName":"main","title":"Theirs","state":"OPEN"}'; exit 0;;
esac
echo "unexpected: $*" >&2; exit 2
`;

let ws: Workspaces;
let pulls: Pulls;
let pid: string;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true }); mkdirSync(fake, { recursive: true });
  await gitRun(["init", "--bare", "-b", "main", bare], tmp);
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.com"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  await git(["config", `url.${bare}.insteadOf`, "https://github.com/acme/widgets.git"]);
  await git(["push", bare, "main"]);
  // A pull request head, and a branch that exists only on the remote.
  await git(["checkout", "-q", "-b", "theirs"]);
  writeFileSync(join(repo, "b.txt"), "new\n"); await git(["add", "-A"]); await git(["commit", "-m", "their work"]);
  await git(["push", bare, "theirs:refs/pull/9/head"]);
  await git(["checkout", "-q", "-b", "remote-only"]);
  writeFileSync(join(repo, "c.txt"), "c\n"); await git(["add", "-A"]); await git(["commit", "-m", "remote only"]);
  await git(["push", bare, "remote-only"]);
  await git(["fetch", "-q", "origin"]);
  await git(["checkout", "-q", "main"]); await git(["branch", "-D", "theirs", "remote-only"]);
  await git(["branch", "local-one", "main"]);
  // A worktree made outside Belay, the way Paradev does it.
  mkdirSync(join(tmp, ".paradev", "worktrees", "repo"), { recursive: true });
  await git(["worktree", "add", "-b", "add-login", paradevWt, "main"]);
  writeFileSync(join(fake, "gh"), FAKE_GH); chmodSync(join(fake, "gh"), 0o755);
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt"), home: tmp });
  const gh = makeGhRun({ PATH: "/usr/bin:/bin", HOME: tmp }, tmp, [fake]);
  pulls = new Pulls({ ws, git: gitRun, gh, flow: new GitFlow({ ws, git: gitRun, gh, onPending: () => {}, ghTtlMs: 0 }) });
  const p = await ws.addProject(repo);
  if (!p.ok) throw new Error(p.why);
  pid = p.value.id;
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("parseWorktrees reads git's porcelain: main, branch, detached, locked, prunable", () => {
  const out = [
    "worktree /Users/me/app\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n",
    "worktree /Users/me/.paradev/worktrees/app/add-login\nHEAD 2222222222222222222222222222222222222222\nbranch refs/heads/feat/add-login\nlocked agent running\n",
    "worktree /Users/me/.superset/worktrees/app/scratch\nHEAD 3333333333333333333333333333333333333333\ndetached\n",
    "worktree /Users/me/gone\nHEAD 4444444444444444444444444444444444444444\nbranch refs/heads/gone\nprunable gitdir file points to non-existent location\n",
  ].join("\n");
  const w = parseWorktrees(out);
  expect(w.map((x) => [x.path, x.branch, x.detached, x.locked, x.prunable])).toEqual([
    ["/Users/me/app", "main", false, false, false],
    ["/Users/me/.paradev/worktrees/app/add-login", "feat/add-login", false, true, false],
    ["/Users/me/.superset/worktrees/app/scratch", "", true, false, false],
    ["/Users/me/gone", "gone", false, false, true],
  ]);
  expect(parseWorktrees("")).toEqual([]);
});

test("parsePrRef: numbers and GitHub addresses, nothing else", () => {
  expect(parsePrRef("42")).toEqual({ number: 42, repo: null });
  expect(parsePrRef(" #7 ")).toEqual({ number: 7, repo: null });
  expect(parsePrRef("https://github.com/acme/widgets/pull/9")).toEqual({ number: 9, repo: "acme/widgets" });
  expect(parsePrRef("https://github.com/acme/widgets/pull/9/files?diff=split#x")).toEqual({ number: 9, repo: "acme/widgets" });
  for (const bad of ["", "abc", "0x1", "http://github.com/a/b/pull/1", "https://evil.example/a/b/pull/1", "https://github.com/a/b/issues/1", "-1", "1; rm -rf /"]) expect(parsePrRef(bad)).toBeNull();
});

test("an existing worktree is listed, adopted where it is, and never deleted by archiving", async () => {
  const l = await ws.worktrees(pid);
  if (!l.ok) throw new Error(l.why);
  expect(l.value[0]).toMatchObject({ main: true, adoptable: false });
  const theirs = l.value.find((w) => w.branch === "add-login")!;
  expect(theirs).toMatchObject({ main: false, adoptable: true, workspaceId: null });
  expect(await ws.adoptWorktree(pid, join(tmp, "nowhere"))).toMatchObject({ ok: false });
  expect(await ws.adoptWorktree(pid, repo)).toMatchObject({ ok: false }); // the project folder itself
  expect(await ws.adoptWorktree(pid, "relative/path")).toMatchObject({ ok: false });

  const a = await ws.adoptWorktree(pid, paradevWt);
  if (!a.ok) throw new Error(a.why);
  expect(a.value).toMatchObject({ branch: "add-login", path: realpathSync(paradevWt), local: false, archived: false });
  expect((await ws.status(a.value.id)).ok).toBe(true);
  expect((await ws.adoptWorktree(pid, paradevWt))).toMatchObject({ ok: false }); // already one
  const again = await ws.worktrees(pid);
  expect(again.ok && again.value.find((w) => w.branch === "add-login")).toMatchObject({ workspaceId: a.value.id, adoptable: false });

  // Archiving with "remove the folder" is refused: it is outside Belay's own folder. Plain archiving only hides it.
  const refused = await ws.archive(a.value.id, true);
  expect(refused.ok).toBe(false);
  expect(existsSync(paradevWt)).toBe(true);
  const hidden = await ws.archive(a.value.id, false);
  expect(hidden.ok && hidden.value.archived).toBe(true);
  expect(existsSync(paradevWt)).toBe(true);
});

test("open a local branch, and a branch only the remote has, as workspaces", async () => {
  const a = await ws.openBranch(pid, "local-one");
  if (!a.ok) throw new Error(a.why);
  expect(a.value.created).toBe(true);
  expect(a.value.workspace).toMatchObject({ branch: "local-one", title: "local-one", local: false });
  expect(ws.insideRoot(a.value.workspace.path)).toBe(true);
  const again = await ws.openBranch(pid, "local-one");
  expect(again.ok && again.value).toMatchObject({ created: false, workspace: { id: a.value.workspace.id } });

  const r = await ws.openBranch(pid, "remote-only");
  if (!r.ok) throw new Error(r.why);
  expect(existsSync(join(r.value.workspace.path, "c.txt"))).toBe(true);
  expect((await gitRun(["rev-parse", "--abbrev-ref", "@{upstream}"], r.value.workspace.path)).stdout.trim()).toBe("origin/remote-only");
});

test("open branch refuses what git or the name would not allow", async () => {
  expect(await ws.openBranch(pid, "no-such-branch")).toMatchObject({ ok: false });
  expect(await ws.openBranch(pid, "--upload-pack=x")).toMatchObject({ ok: false });
  expect(await ws.openBranch(pid, "a..b")).toMatchObject({ ok: false });
  expect(await ws.openBranch("nope", "main")).toMatchObject({ ok: false });
  // main is checked out in the project folder: git allows it in one place only, so Belay says where
  const m = await ws.openBranch(pid, "main");
  expect(!m.ok && m.why).toContain("already checked out");
});

test("a pull request by number or by address opens as a workspace; a stranger's address is refused", async () => {
  const byUrl = await pulls.openRef("https://github.com/acme/widgets/pull/9/files");
  if (!byUrl.ok) throw new Error(byUrl.why);
  expect(byUrl.value.created).toBe(true);
  expect(ws.workspace(byUrl.value.workspaceId)).toMatchObject({ branch: "belay/pr-9", title: "Review #9: Theirs" });
  const byNumber = await pulls.openRef("#9", pid);
  expect(byNumber.ok && byNumber.value).toEqual({ workspaceId: byUrl.value.workspaceId, created: false });

  expect(await pulls.openRef("9")).toMatchObject({ ok: false }); // a bare number needs a project
  expect(await pulls.openRef("https://github.com/someone/else/pull/1")).toMatchObject({ ok: false });
  expect(await pulls.openRef("not a pr")).toMatchObject({ ok: false });
  expect(await pulls.openRef("https://github.com/acme/widgets/pull/9", "nope")).toMatchObject({ ok: false });
});
