// Per-turn diffs: a snapshot at turn start, another at turn end, the git diff between them. Real git in temp dirs.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { TurnDiffs } from "./turndiffs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-turn-")));
const repo = join(tmp, "repo");
const store = join(tmp, "state");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
const WS = "ws-abc123";
const T1 = "run-0123456789";
const T2 = "run-abcdef0123";
const mk = (over: Partial<ConstructorParameters<typeof TurnDiffs>[0]> = {}) => new TurnDiffs({ dir: store, cwdOf: (id) => (id === WS ? repo : null), ...over });

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-q", "-b", "main"]);
  await git(["config", "user.email", "t@t"]); await git(["config", "user.name", "t"]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(repo, "gone.txt"), "bye\n");
  writeFileSync(join(repo, ".gitignore"), "ignored.log\n");
  await git(["add", "-A"]); await git(["commit", "-q", "-m", "init"]);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("a turn that edits, adds and deletes is recorded with counts", async () => {
  const d = mk();
  await d.begin(WS, T1, "fix things");
  writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\nfour\n");
  writeFileSync(join(repo, "new.txt"), "hello\n");
  writeFileSync(join(repo, "ignored.log"), "noise\n");
  rmSync(join(repo, "gone.txt"));
  const t = await d.end(WS, T1);
  expect(t).not.toBeNull();
  const by = Object.fromEntries(t!.files.map((f) => [f.path, f]));
  expect(Object.keys(by).sort()).toEqual(["a.txt", "gone.txt", "new.txt"]);
  expect(by["a.txt"]).toMatchObject({ added: 2, removed: 1 });
  expect(by["new.txt"]).toMatchObject({ added: 1, removed: 0 });
  expect(by["gone.txt"]).toMatchObject({ added: 0, removed: 1 });
  expect(t!.added).toBe(3); expect(t!.removed).toBe(2);
  expect(t!.prompt).toBe("fix things");
  // the real index and HEAD were not touched
  expect((await git(["status", "--porcelain"])).includes("?? new.txt")).toBe(true);
  expect(await git(["diff", "--cached", "--name-only"])).toBe("");
  const g = d.get(WS, T1)!;
  expect(g.diff).toContain("+TWO");
  expect(d.get(WS, T1, "new.txt")!.diff).toContain("+hello");
  expect(d.get(WS, T1, "new.txt")!.diff).not.toContain("TWO");
});

test("only what the turn changed shows: a second turn does not repeat the first", async () => {
  const d = mk();
  await d.begin(WS, T2, "again");
  writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\nfour\nfive\n");
  const t = await d.end(WS, T2);
  expect(t!.files.map((f) => f.path)).toEqual(["a.txt"]);
  expect(t!.added).toBe(1);
  // the list survives a restart, newest first
  const again = mk();
  expect(again.list(WS).map((x) => x.turnId)).toEqual([T2, T1]);
});

test("a turn with no change records nothing", async () => {
  const d = mk();
  await d.begin(WS, "run-1111111111", "look around");
  expect(await d.end(WS, "run-1111111111")).toBeNull();
});

test("binary files are counted as binary", async () => {
  const d = mk();
  await d.begin(WS, "run-2222222222", "pic");
  writeFileSync(join(repo, "p.bin"), Buffer.from([0, 1, 2, 0, 255, 0]));
  const t = await d.end(WS, "run-2222222222");
  expect(t!.files[0]).toMatchObject({ path: "p.bin", binary: true });
});

test("a huge patch is cut at the cap and says so", async () => {
  const d = mk({ maxPatchBytes: 2000 });
  await d.begin(WS, "run-3333333333", "big");
  writeFileSync(join(repo, "big.txt"), Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n") + "\n");
  const t = await d.end(WS, "run-3333333333");
  expect(t!.truncated).toBe(true);
  const g = d.get(WS, "run-3333333333")!;
  expect(g.truncated).toBe(true);
  expect(g.diff.length).toBeLessThanOrEqual(2100);
});

test("only the newest turns are kept", async () => {
  const d = mk({ keep: 2 });
  for (const id of ["run-4444444441", "run-4444444442", "run-4444444443"]) {
    await d.begin(WS, id, "n");
    writeFileSync(join(repo, "k.txt"), id);
    await d.end(WS, id);
  }
  expect(d.list(WS).map((x) => x.turnId)).toEqual(["run-4444444443", "run-4444444442"]);
  expect(d.get(WS, "run-4444444441")).toBeNull();
  expect(existsSync(join(store, WS, "run-4444444441.patch"))).toBe(false);
});

test("not a git folder, an unknown workspace and bad ids do nothing", async () => {
  const plain = join(tmp, "plain"); mkdirSync(plain);
  const d = mk({ cwdOf: (id) => (id === WS ? plain : null) });
  await d.begin(WS, T1, "x");
  expect(await d.end(WS, T1)).toBeNull();
  await d.begin("nope", T1, "x");
  expect(await d.end("nope", T1)).toBeNull();
  expect(mk().get(WS, "../../etc/passwd")).toBeNull();
  expect(mk().get("../x", T1)).toBeNull();
  expect(mk().get(WS, T1, "../secret")).toBeNull();
});

test("a symlink out of the worktree is recorded as a link, never followed", async () => {
  writeFileSync(join(tmp, "outside-secret.txt"), "TOP-SECRET\n");
  const d = mk();
  await d.begin(WS, "run-5555555555", "link");
  symlinkSync(join(tmp, "outside-secret.txt"), join(repo, "lnk"));
  const t = await d.end(WS, "run-5555555555");
  expect(t!.files.map((f) => f.path)).toEqual(["lnk"]);
  expect(d.get(WS, "run-5555555555")!.diff).not.toContain("TOP-SECRET");
  expect(readFileSync(join(tmp, "outside-secret.txt"), "utf8")).toBe("TOP-SECRET\n");
});
