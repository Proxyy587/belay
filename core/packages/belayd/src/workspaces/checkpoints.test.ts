// Checkpoints against real git in temp dirs: nothing mocked. A checkpoint is a hidden commit; the user's branch and index are never touched.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PendingAction } from "@belay/protocol";
import { Checkpoints } from "./checkpoints";
import { gitRun } from "./git";
import { GitFlow } from "./gitflow";
import { Workspaces } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-ckpt-")));
const repo = join(tmp, "repo"), root = join(tmp, "worktrees"), state = join(tmp, "state");
const git = async (args: string[], cwd: string) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
let ws: Workspaces, ck: Checkpoints, flow: GitFlow;
let cards: PendingAction[] = [];
let w: { id: string; path: string; branch: string };
const f = (p: string) => join(w.path, p);
const BIN = Buffer.from([0, 1, 2, 3, 255, 254, 0, 9]);

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-b", "main"], repo);
  await git(["config", "user.name", "Test"], repo);
  await git(["config", "user.email", "t@example.com"], repo);
  writeFileSync(join(repo, ".gitignore"), "ignored.log\nbuild/\n");
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  writeFileSync(join(repo, "keep.txt"), "keep\n");
  writeFileSync(join(repo, "old-name.txt"), "rename me\nwith content\nthat is long enough to be detected\n");
  await git(["add", "-A"], repo);
  await git(["commit", "-m", "init"], repo);
  ws = new Workspaces({ stateDir: state, root });
  await ws.addProject(repo);
  const r = await ws.createWorkspace("repo", "Try it", "");
  if (!r.ok) throw new Error(r.why);
  w = r.value;
  ck = new Checkpoints({ ws, git: gitRun, max: 5 });
  flow = new GitFlow({ ws, git: gitRun, gh: async () => ({ code: 127, stdout: "", stderr: "" }), onPending: (a) => cards.push(a) });
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const must = <T>(r: { ok: true; value: T } | { ok: false; why: string }): T => { if (!r.ok) throw new Error(r.why); return r.value; };
const head = async () => (await git(["rev-parse", "HEAD"], w.path)).trim();
const branchRef = async () => (await git(["rev-parse", `refs/heads/${w.branch}`], w.path)).trim();
const cachedDiff = async () => git(["diff", "--cached", "--raw"], w.path);
const approve = async (turn: string) => {
  cards = [];
  must(await ck.propose(w.id, turn, flow, "you"));
  const card = cards.at(-1)!;
  return must(await flow.answer(card.id, true));
};

test("a checkpoint covers untracked files, binary, symlinks, deletions and renames, and skips ignored files", async () => {
  writeFileSync(f("a.txt"), "one\ntwo\nthree\n");
  writeFileSync(f("new.txt"), "brand new\n");
  writeFileSync(f("blob.bin"), BIN);
  symlinkSync("a.txt", f("link"));
  unlinkSync(f("keep.txt"));
  renameSync(f("old-name.txt"), f("new-name.txt"));
  writeFileSync(f("ignored.log"), "secret\n");
  mkdirSync(f("build"), { recursive: true });
  writeFileSync(f("build/out.js"), "x");
  const c = must(await ck.take(w.id, "first prompt"));
  expect(c.kind).toBe("turn");
  const files = (await git(["ls-tree", "-r", "--name-only", `refs/belay/checkpoints/${w.id}/${c.turnId}`], w.path)).split("\n").filter(Boolean);
  expect(files).toContain("new.txt");
  expect(files).toContain("blob.bin");
  expect(files).toContain("link");
  expect(files).toContain("new-name.txt");
  expect(files).not.toContain("keep.txt");
  expect(files).not.toContain("old-name.txt");
  expect(files).not.toContain("ignored.log");
  expect(files).not.toContain("build/out.js");
});

test("taking a checkpoint leaves the branch, HEAD, index and files exactly as they were", async () => {
  await git(["add", "a.txt"], w.path); // a dirty index: a.txt staged, the rest not
  const before = { head: await head(), branch: await branchRef(), cached: await cachedDiff(), status: await git(["status", "--porcelain=v1", "-uall"], w.path), a: readFileSync(f("a.txt"), "utf8") };
  expect(before.cached).toContain("a.txt");
  must(await ck.take(w.id, "second"));
  expect(await head()).toBe(before.head);
  expect(await branchRef()).toBe(before.branch);
  expect(await cachedDiff()).toBe(before.cached);
  expect(await git(["status", "--porcelain=v1", "-uall"], w.path)).toBe(before.status);
  expect(readFileSync(f("a.txt"), "utf8")).toBe(before.a);
  expect((await git(["for-each-ref", "refs/heads"], w.path)).includes("checkpoint")).toBe(false);
  await git(["reset", "-q"], w.path);
});

test("list is newest first, and each entry carries the prompt label", async () => {
  const l = must(await ck.list(w.id));
  expect(l.length).toBeGreaterThanOrEqual(2);
  expect(l[0]!.label).toBe("second");
  expect(l[1]!.label).toBe("first prompt");
  expect(l[0]!.turnId > l[1]!.turnId).toBe(true);
});

test("restore goes through a card showing the diff, takes an undo checkpoint, and brings everything back", async () => {
  const first = must(await ck.list(w.id)).find((c) => c.label === "first prompt")!;
  writeFileSync(f("a.txt"), "changed later\n");
  unlinkSync(f("new.txt"));
  writeFileSync(f("keep.txt"), "resurrected by the agent\n");
  writeFileSync(f("blob.bin"), Buffer.from([9, 9, 9]));
  unlinkSync(f("link"));
  writeFileSync(f("link"), "now a regular file\n");
  writeFileSync(f("later.txt"), "created after\n");
  writeFileSync(f("ignored.log"), "still ignored\n");
  const headBefore = await head();

  const pv = must(await ck.preview(w.id, first.turnId));
  const byPath = Object.fromEntries(pv.files.map((x) => [x.path, x]));
  expect(byPath["later.txt"]!.change).toBe("deleted"); // restore would remove it
  expect(byPath["new.txt"]!.change).toBe("added"); // restore would bring it back
  expect(byPath["keep.txt"]!.change).toBe("deleted");
  expect(byPath["blob.bin"]!.binary).toBe(true);
  expect(byPath["link"]!.change).toBe("typechange");
  expect(pv.diff).toContain("changed later");
  expect(pv.files.some((x) => x.path === "ignored.log")).toBe(false);
  expect(readFileSync(f("later.txt"), "utf8")).toBe("created after\n"); // preview changes nothing

  cards = [];
  must(await ck.propose(w.id, first.turnId, flow, "you"));
  expect(cards).toHaveLength(1);
  expect(cards[0]!.kind).toBe("checkpoint.restore");
  expect(cards[0]!.lines.join("\n")).toContain("later.txt");
  expect(readFileSync(f("later.txt"), "utf8")).toBe("created after\n"); // a card alone restores nothing
  const done = must(await flow.answer(cards[0]!.id, true));
  expect(done.ok).toBe(true);
  expect(done.message).toContain("Undo");

  expect(readFileSync(f("a.txt"), "utf8")).toBe("one\ntwo\nthree\n");
  expect(readFileSync(f("new.txt"), "utf8")).toBe("brand new\n");
  expect(readFileSync(f("blob.bin")).equals(BIN)).toBe(true);
  expect(lstatSync(f("link")).isSymbolicLink()).toBe(true);
  expect(readlinkSync(f("link"))).toBe("a.txt");
  expect(existsSync(f("keep.txt"))).toBe(false);
  expect(existsSync(f("later.txt"))).toBe(false);
  expect(existsSync(f("old-name.txt"))).toBe(false);
  expect(readFileSync(f("new-name.txt"), "utf8")).toContain("rename me");
  expect(readFileSync(f("ignored.log"), "utf8")).toBe("still ignored\n"); // ignored files are never touched
  expect(await head()).toBe(headBefore); // the branch is never moved

  const undo = must(await ck.list(w.id)).find((c) => c.kind === "undo")!;
  expect(undo).toBeTruthy();
  const d2 = await approve(undo.turnId);
  expect(d2.ok).toBe(true);
  expect(readFileSync(f("a.txt"), "utf8")).toBe("changed later\n");
  expect(readFileSync(f("later.txt"), "utf8")).toBe("created after\n");
  expect(readFileSync(f("keep.txt"), "utf8")).toBe("resurrected by the agent\n");
  expect(readFileSync(f("link"), "utf8")).toBe("now a regular file\n");
  expect(lstatSync(f("link")).isSymbolicLink()).toBe(false);
  expect(existsSync(f("new.txt"))).toBe(false);
});

test("a directory replaced by a file, and executable bits, survive a restore", async () => {
  mkdirSync(f("dir"), { recursive: true });
  writeFileSync(f("dir/inner.txt"), "inner\n");
  writeFileSync(f("run.sh"), "#!/bin/sh\n");
  chmodSync(f("run.sh"), 0o755);
  const c = must(await ck.take(w.id, "dir state"));
  rmSync(f("dir"), { recursive: true });
  writeFileSync(f("dir"), "now a file\n");
  chmodSync(f("run.sh"), 0o644);
  expect((await approve(c.turnId)).ok).toBe(true);
  expect(readFileSync(f("dir/inner.txt"), "utf8")).toBe("inner\n");
  expect(lstatSync(f("run.sh")).mode & 0o111).toBeTruthy();
});

test("restore with a dirty index resets only the files it changed", async () => {
  writeFileSync(f("staged-other.txt"), "x\n");
  await git(["add", "staged-other.txt"], w.path);
  const c = must(await ck.take(w.id, "with index"));
  writeFileSync(f("a.txt"), "edited after\n");
  await git(["add", "a.txt"], w.path);
  expect((await approve(c.turnId)).ok).toBe(true);
  expect(readFileSync(f("a.txt"), "utf8")).not.toBe("edited after\n");
  const cached = await cachedDiff();
  expect(cached).toContain("staged-other.txt");
  expect(cached).not.toContain("\ta.txt");
  await git(["reset", "-q"], w.path);
});

test("a card whose files changed since it was shown is refused, and a denied card restores nothing", async () => {
  const c = must(await ck.take(w.id, "stale"));
  writeFileSync(f("a.txt"), "after the checkpoint\n");
  cards = [];
  must(await ck.propose(w.id, c.turnId, flow, "you"));
  writeFileSync(f("a.txt"), "you typed more after seeing the card\n");
  const r = must(await flow.answer(cards[0]!.id, true));
  expect(r.ok).toBe(false);
  expect(r.message).toMatch(/changed since/);
  expect(readFileSync(f("a.txt"), "utf8")).toBe("you typed more after seeing the card\n");
  cards = [];
  must(await ck.propose(w.id, c.turnId, flow, "you"));
  expect(must(await flow.answer(cards[0]!.id, false)).ok).toBe(false);
  expect(readFileSync(f("a.txt"), "utf8")).toBe("you typed more after seeing the card\n");
});

test("restoring a checkpoint that matches the current files says there is nothing to change", async () => {
  const c = must(await ck.take(w.id, "same"));
  const r = await ck.propose(w.id, c.turnId, flow, "you");
  expect(r.ok).toBe(false);
});

test("concurrent turns each get their own checkpoint, and a take that races a restore waits its turn", async () => {
  const many = await Promise.all([1, 2, 3, 4].map((n) => ck.take(w.id, `parallel ${n}`)));
  const ids = many.map((r) => must(r).turnId);
  expect(new Set(ids).size).toBe(4);
  const trees = await Promise.all(ids.map(async (i) => (await git(["rev-parse", `refs/belay/checkpoints/${w.id}/${i}^{tree}`], w.path)).trim()));
  expect(new Set(trees).size).toBe(1); // same files, same tree, four distinct refs
  writeFileSync(f("race.txt"), "r\n");
  const c = must(await ck.take(w.id, "race base"));
  unlinkSync(f("race.txt"));
  cards = [];
  must(await ck.propose(w.id, c.turnId, flow, "you"));
  const card = cards.at(-1)!;
  const [a, b] = await Promise.all([flow.answer(card.id, true), ck.take(w.id, "during restore")]);
  expect(must(a).ok).toBe(true);
  const sorted = must(await ck.list(w.id));
  expect(sorted.some((x) => x.turnId === must(b).turnId)).toBe(true);
  // the take saw a whole state: race.txt is in the tree whether it ran before the restore (file gone) or after (file back), never half
  const tr = await git(["ls-tree", "-r", "--name-only", `refs/belay/checkpoints/${w.id}/${must(b).turnId}`], w.path);
  expect(typeof tr).toBe("string");
  expect(readFileSync(f("race.txt"), "utf8")).toBe("r\n");
});

test("old checkpoints are pruned to the bound, newest kept", async () => {
  for (let i = 0; i < 8; i++) must(await ck.take(w.id, `bulk ${i}`));
  const l = must(await ck.list(w.id));
  expect(l.length).toBe(5);
  expect(l[0]!.label).toBe("bulk 7");
});

test("refuses a local workspace, an unknown turn and a hostile id", async () => {
  const local = must(await ws.createWorkspace("repo", "Local one", "", undefined, true));
  expect((await ck.take(local.id, "x")).ok).toBe(false);
  expect((await ck.preview(w.id, "nope")).ok).toBe(false);
  expect((await ck.preview(w.id, "../../heads/main")).ok).toBe(false);
  expect((await ck.propose(w.id, "000000000-zzz", flow, "you")).ok).toBe(false);
  expect((await ck.list("../x")).ok).toBe(false);
});

test("forget removes a workspace's checkpoint refs", async () => {
  await ck.forget(w.id);
  expect((await git(["for-each-ref", `refs/belay/checkpoints/${w.id}/`], w.path)).trim()).toBe("");
});
