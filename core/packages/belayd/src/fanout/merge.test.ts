import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckRow } from "@belay/protocol";
import { gitRun } from "../workspaces/git";
import { Workspaces } from "../workspaces/service";
import { MergeBack } from "./merge";

let tmp = "", repo = "", remote = "", ws: Workspaces, pid = "";
const g = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(`${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
const row = (state: CheckRow["state"], name = "Tests"): CheckRow => ({ id: name, kind: "test", name, command: "x", dir: "", state, failures: [], more: 0, tail: "" });

beforeEach(async () => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-merge-")));
  repo = join(tmp, "app"); remote = join(tmp, "remote.git");
  mkdirSync(repo, { recursive: true });
  await g(["init", "-q", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@x.y"]);
  writeFileSync(join(repo, "a.txt"), "one\n"); await g(["add", "-A"]); await g(["commit", "-qm", "init"]);
  await g(["init", "-q", "--bare", remote], tmp);
  await g(["remote", "add", "origin", remote]); await g(["push", "-q", "origin", "main"]);
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt"), run: gitRun });
  const p = await ws.addProject(repo);
  pid = p.ok ? p.value.id : "";
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

async function work(title: string, file: string, text: string, commit = true) {
  const w = await ws.createWorkspace(pid, title, "");
  if (!w.ok) throw new Error(w.why);
  writeFileSync(join(w.value.path, file), text);
  if (commit) { await g(["add", "-A"], w.value.path); await g(["commit", "-qm", `add ${file}`], w.value.path); }
  return w.value;
}
const remoteHead = () => g(["rev-parse", "main"], remote);

test("plan lists the branch's commits and files; an empty branch cannot merge", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => [] });
  const p = await mb.plan(w.id);
  expect(p.ok && p.value.commits.map((c) => c.subject)).toEqual(["add b.txt"]);
  expect(p.ok && p.value).toMatchObject({ files: 1, base: "main", blocked: null, dirty: 0 });
  const empty = await ws.createWorkspace(pid, "nothing", "");
  const pe = await mb.plan(empty.ok ? empty.value.id : "");
  expect(pe.ok && pe.value.blocked).toContain("Nothing to merge");
});

test("merge with green checks: a --no-ff merge commit on the base, checks ran on the merge result, nothing pushed", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const before = await remoteHead();
  let sawMerged = false;
  const mb = new MergeBack({ ws, git: gitRun, checks: async (dir) => { sawMerged = existsSync(join(dir, "b.txt")) && existsSync(join(dir, ".git", "MERGE_HEAD")); return [row("pass")]; } });
  const r = await mb.run(w.id, true);
  expect(r.ok && r.value.outcome).toBe("merged");
  expect(sawMerged).toBe(true); // the checks saw the merged files, before the commit existed
  expect(await g(["rev-list", "--parents", "-n", "1", "HEAD"]).then((s) => s.split(" ").length)).toBe(3); // a real merge commit: two parents
  expect(await g(["log", "-1", "--format=%s"])).toBe("Merge belay/add-b into main");
  expect(existsSync(join(repo, "b.txt"))).toBe(true);
  expect(r.ok && r.value.message).toContain("Nothing was pushed");
  expect(await remoteHead()).toBe(before);
  expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
});

test("a failing check aborts the merge and leaves the project folder exactly as it was", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const head = await g(["rev-parse", "HEAD"]);
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => [row("pass", "Lint"), row("fail", "Tests")] });
  const r = await mb.run(w.id, true);
  expect(r.ok && r.value.outcome).toBe("checks-failed");
  expect(r.ok && r.value.message).toContain("Tests failed");
  expect(await g(["rev-parse", "HEAD"])).toBe(head);
  expect(existsSync(join(repo, "b.txt"))).toBe(false);
  expect(await g(["status", "--porcelain"])).toBe("");
});

test("a conflict is reported with the files, and aborted", async () => {
  const w = await work("edit a", "a.txt", "from branch\n");
  writeFileSync(join(repo, "a.txt"), "from main\n"); await g(["commit", "-qam", "main edit"]);
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => [row("pass")] });
  const r = await mb.run(w.id, true);
  expect(r.ok && r.value.outcome).toBe("conflict");
  expect(r.ok && r.value.conflicts).toEqual(["a.txt"]);
  expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("from main\n");
  expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
});

test("refused, with a reason, when the project folder is dirty or on another branch; .belay files do not count", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => [] });
  mkdirSync(join(repo, ".belay")); writeFileSync(join(repo, ".belay/recipes.json"), "{}");
  const clean = await mb.plan(w.id);
  expect(clean.ok && clean.value.blocked).toBeNull();
  writeFileSync(join(repo, "a.txt"), "dirty\n");
  const dirty = await mb.run(w.id, true);
  expect(dirty.ok && dirty.value.outcome).toBe("refused");
  expect(dirty.ok && dirty.value.message).toContain("uncommitted");
  await g(["checkout", "-q", "--", "a.txt"]);
  await g(["checkout", "-q", "-b", "other"]);
  const other = await mb.run(w.id, true);
  expect(other.ok && other.value.message).toContain("not main");
});

test("with checks off it says so; with no checks found it says that", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => { throw new Error("should not run"); } });
  const r = await mb.run(w.id, false);
  expect(r.ok && r.value.outcome).toBe("merged");
  expect(r.ok && r.value.message).toContain("Checks were skipped");
  const w2 = await work("add c", "c.txt", "c\n");
  const none = await new MergeBack({ ws, git: gitRun, checks: async () => [] }).run(w2.id, true);
  expect(none.ok && none.value.message).toContain("no checks to run");
});

test("a check that cannot run aborts the merge instead of committing unchecked work", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const head = await g(["rev-parse", "HEAD"]);
  const r = await new MergeBack({ ws, git: gitRun, checks: async () => { throw new Error("disk gone"); } }).run(w.id, true);
  expect(r.ok && r.value.outcome).toBe("refused");
  expect(await g(["rev-parse", "HEAD"])).toBe(head);
  expect(existsSync(join(repo, ".git", "MERGE_HEAD"))).toBe(false);
});

test("a branch already merged, and a local workspace, are refused plainly", async () => {
  const w = await work("add b", "b.txt", "b\n");
  const mb = new MergeBack({ ws, git: gitRun, checks: async () => [] });
  await mb.run(w.id, false);
  const again = await mb.plan(w.id);
  expect(again.ok && again.value.blocked).toContain("Nothing to merge");
  const local = await ws.createWorkspace(pid, "local one", "", undefined, true);
  const pl = await mb.plan(local.ok ? local.value.id : "");
  expect(pl.ok).toBe(false);
});
