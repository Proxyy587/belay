// The commits a branch has made since its base, and one commit's diff (B-107). Real git in a temp dir.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { commitDiff, listCommits, validBase } from "./commits";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-commits-")));
const repo = join(tmp, "repo");
const git = async (args: string[]) => { const r = await gitRun(args, repo); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
let second = "";

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-q", "-b", "main"]);
  await git(["config", "user.email", "t@t"]); await git(["config", "user.name", "Tess"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  await git(["add", "-A"]); await git(["commit", "-q", "-m", "init"]);
  await git(["checkout", "-q", "-b", "feat"]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  await git(["commit", "-q", "-am", "add two"]);
  writeFileSync(join(repo, "b.txt"), "bee\n");
  await git(["add", "-A"]); await git(["commit", "-q", "-m", "add b\n\nlong body"]);
  second = (await git(["rev-parse", "HEAD"])).trim();
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("lists base..HEAD newest first with subject, author and counts", async () => {
  const r = await listCommits(repo, "main");
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.commits.map((c) => c.subject)).toEqual(["add b", "add two"]);
  expect(r.commits[0]!.sha).toBe(second);
  expect(r.commits[0]!.author).toBe("Tess");
  expect(r.commits[0]).toMatchObject({ added: 1, removed: 0, files: 1 });
  expect(Date.parse(r.commits[0]!.at)).toBeGreaterThan(0);
});

test("a branch with nothing new lists nothing; an unknown base is a plain refusal", async () => {
  const none = await listCommits(repo, "feat");
  expect(none).toEqual({ ok: true, commits: [], truncated: false });
  const bad = await listCommits(repo, "no-such-branch");
  expect(bad.ok).toBe(false);
});

test("base names that look like options or contain odd characters are refused before git runs", async () => {
  for (const b of ["--output=/tmp/x", "-x", "a b", "a;b", "", "a..b", "$(x)"]) expect(validBase(b)).toBe(false);
  expect(validBase("main")).toBe(true);
  expect(validBase("origin/release-1.2")).toBe(true);
  expect((await listCommits(repo, "--all")).ok).toBe(false);
});

test("a commit's diff comes back, only for commits on the branch", async () => {
  const d = await commitDiff(repo, "main", second);
  expect(d.ok).toBe(true);
  if (d.ok) { expect(d.diff).toContain("+bee"); expect(d.diff).not.toContain("+two"); expect(d.truncated).toBe(false); }
  const base = (await git(["rev-parse", "main"])).trim();
  expect((await commitDiff(repo, "main", base)).ok).toBe(false);   // the base itself is not "since base"
  expect((await commitDiff(repo, "main", "zzzz")).ok).toBe(false);
  expect((await commitDiff(repo, "main", "--stat")).ok).toBe(false);
});

test("a large commit diff is cut at the cap and says so", async () => {
  const d = await commitDiff(repo, "main", second, 20);
  expect(d.ok && d.truncated && d.diff.length === 20).toBe(true);
});
