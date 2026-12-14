// The right panel's git, against a real temp repo with a real bare "origin" (no network, no agent).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import * as pg from "./panelgit";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-panelgit-")));
const repo = join(tmp, "repo");
const bare = join(tmp, "origin.git");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + ": " + r.stderr); return r.stdout; };

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await gitRun(["init", "--bare", "-b", "main", bare], tmp);
  await git(["init", "-b", "main"]);
  await git(["config", "user.email", "t@t"]); await git(["config", "user.name", "t"]);
  writeFileSync(join(repo, "a.txt"), "1\n");
  await git(["add", "-A"]); await git(["commit", "-m", "first"]);
  await git(["remote", "add", "origin", bare]); await git(["push", "-u", "origin", "main"]);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("branches: the current one first, with its upstream", async () => {
  const r = await pg.listBranches(gitRun, repo);
  expect(r.ok && r.value.current).toBe("main");
  expect(r.ok && r.value.branches[0]).toEqual({ name: "main", current: true, upstream: "origin/main" });
});

test("create: bad names are refused in plain words, a good one is made and switched to", async () => {
  for (const bad of ["", "-x", "a b", "a..b", "x/", "HEAD", "a:b", "--detach"]) {
    const r = await pg.createBranch(gitRun, repo, bad);
    expect(r.ok).toBe(false);
  }
  const r = await pg.createBranch(gitRun, repo, "feat/Panel-1");
  expect(r).toEqual({ ok: true, value: "feat/Panel-1" });
  const l = await pg.listBranches(gitRun, repo);
  expect(l.ok && l.value.current).toBe("feat/Panel-1");
  const dup = await pg.createBranch(gitRun, repo, "main");
  expect(!dup.ok && dup.why).toBe("A branch with that name already exists.");
});

test("switch: refused with a dirty tree, allowed when clean, and unknown names are refused", async () => {
  writeFileSync(join(repo, "a.txt"), "dirty\n");
  const dirty = await pg.switchBranch(gitRun, repo, "main");
  expect(!dirty.ok && dirty.why).toBe("You have uncommitted changes in 1 file. Commit them first, then switch branches.");
  expect((await pg.listBranches(gitRun, repo)).ok && (await pg.listBranches(gitRun, repo) as any).value.current).toBe("feat/Panel-1");
  await git(["checkout", "--", "a.txt"]);
  expect(await pg.switchBranch(gitRun, repo, "nope")).toEqual({ ok: false, why: "There is no branch with that name here." });
  expect(await pg.switchBranch(gitRun, repo, "--help")).toEqual({ ok: false, why: "That is not a usable branch name." });
  expect(await pg.switchBranch(gitRun, repo, "main")).toEqual({ ok: true, value: "main" });
  // An untracked file never blocks a switch.
  writeFileSync(join(repo, "new.txt"), "x\n");
  expect((await pg.switchBranch(gitRun, repo, "feat/Panel-1")).ok).toBe(true);
  rmSync(join(repo, "new.txt"));
});

test("rename: renames the current branch, refuses the same name or a taken one", async () => {
  expect((await pg.renameBranch(gitRun, repo, "feat/Panel-1"))).toEqual({ ok: false, why: "That is already its name." });
  expect((await pg.renameBranch(gitRun, repo, "main"))).toEqual({ ok: false, why: "A branch with that name already exists." });
  const r = await pg.renameBranch(gitRun, repo, "feat/panel-two");
  expect(r).toEqual({ ok: true, value: { from: "feat/Panel-1", to: "feat/panel-two", hadUpstream: false } });
  expect((await git(["symbolic-ref", "--short", "HEAD"])).trim()).toBe("feat/panel-two");
});

test("suggest: one file, a few, many in one folder, mixed kinds, staged only", async () => {
  expect(pg.summarize([{ path: "src/a.ts", status: "modified" }])).toBe("Update a.ts");
  expect(pg.summarize([{ path: "a.ts", status: "untracked" }, { path: "b.ts", status: "added" }])).toBe("Add a.ts and b.ts");
  expect(pg.summarize([{ path: "a", status: "deleted" }, { path: "b", status: "deleted" }, { path: "c", status: "deleted" }])).toBe("Remove a, b and c");
  expect(pg.summarize(["1", "2", "3", "4"].map((n) => ({ path: `src/ui/${n}.ts`, status: "modified" as const })))).toBe("Update src (4 files)");
  expect(pg.summarize(["1", "2", "3", "4"].map((n) => ({ path: `d${n}/x.ts`, status: "modified" as const })))).toBe("Update 4 files");
  expect(pg.summarize([{ path: "a", status: "added" }, { path: "b", status: "modified" }])).toBe("Update a and b");
  expect(pg.summarize([])).toBe("");
  const empty = await pg.suggestMessage(gitRun, repo, false);
  expect(empty).toEqual({ ok: false, why: "There is nothing to describe yet." });
  writeFileSync(join(repo, "a.txt"), "two\n"); writeFileSync(join(repo, "b.txt"), "b\n");
  const all = await pg.suggestMessage(gitRun, repo, false);
  expect(all).toEqual({ ok: true, value: "Update a.txt and b.txt" });
  expect(await pg.suggestMessage(gitRun, repo, true)).toEqual({ ok: false, why: "Nothing is staged yet." });
  await git(["add", "b.txt"]);
  expect(await pg.suggestMessage(gitRun, repo, true)).toEqual({ ok: true, value: "Add b.txt" });
  await git(["add", "-A"]); await git(["commit", "-m", "Second thing"]);
});

test("log: newest first, marks what is pushed, and pull fast-forwards only", async () => {
  const l1 = await pg.recentLog(gitRun, repo);
  // This branch has no remote copy yet: pushed is unknown, never a guess.
  expect(l1.ok && l1.value.upstream).toBeNull();
  expect(l1.ok && l1.value.commits.map((c) => [c.subject, c.pushed])).toEqual([["Second thing", null], ["first", null]]);
  expect(await pg.pull(gitRun, repo)).toEqual({ ok: false, why: "This branch has no remote copy yet. Push it first." });

  await git(["switch", "main"]);
  const other = join(tmp, "other");
  await git(["clone", "-q", bare, other], tmp);
  await git(["config", "user.email", "t@t"], other); await git(["config", "user.name", "t"], other);
  writeFileSync(join(other, "c.txt"), "c\n");
  await git(["add", "-A"], other); await git(["commit", "-m", "from elsewhere"], other); await git(["push", "-q"], other);
  const up = await pg.pull(gitRun, repo);
  expect(up).toEqual({ ok: true, value: "Pulled the latest." });
  expect(await pg.pull(gitRun, repo)).toEqual({ ok: true, value: "Already up to date." });
  const l2 = await pg.recentLog(gitRun, repo);
  expect(l2.ok && l2.value.upstream).toBe("origin/main");
  expect(l2.ok && l2.value.commits[0]).toMatchObject({ subject: "from elsewhere", pushed: true });

  // Both sides moved: a merge would be needed, so Belay refuses instead.
  writeFileSync(join(repo, "d.txt"), "d\n"); await git(["add", "-A"]); await git(["commit", "-m", "mine"]);
  writeFileSync(join(other, "e.txt"), "e\n"); await git(["add", "-A"], other); await git(["commit", "-m", "theirs"], other); await git(["push", "-q"], other);
  const div = await pg.pull(gitRun, repo);
  expect(!div.ok && div.why.startsWith("Your branch and its remote copy have both moved on")).toBe(true);
  const l3 = await pg.recentLog(gitRun, repo);
  expect(l3.ok && l3.value.commits[0]).toMatchObject({ subject: "mine", pushed: false });
});

test("scripts: package.json and Makefile, the right runner, only safe names", async () => {
  const dir = join(tmp, "proj"); mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite", "build:prod": "x", "--evil": "x", "a b": "x", bad: 5 } }));
  writeFileSync(join(dir, "bun.lock"), "");
  writeFileSync(join(dir, "Makefile"), ".PHONY: all\nall: build\n\nbuild:\n\tcc\nVAR := 1\n%.o: %.c\n\tcc\ntest: build\n\techo\nbuild:\n");
  const list = pg.listScripts(dir);
  expect(list.map((s) => s.id)).toEqual(["pkg:dev", "pkg:build:prod", "make:all", "make:build", "make:test"]);
  expect(list[0]).toEqual({ id: "pkg:dev", name: "dev", source: "package.json", command: "bun run dev" });
  expect(pg.scriptById(dir, "pkg:dev")?.shell).toBe("bun run dev");
  expect(pg.scriptById(dir, "pkg:evil; rm -rf /")).toBeNull();
  expect(pg.listScripts(join(tmp, "nothing-here"))).toEqual([]);
});
