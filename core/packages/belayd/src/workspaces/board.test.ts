import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardRequest, BoardEvent } from "@belay/protocol";
import { Board } from "./board";
import { gitRun } from "./git";
import { Workspaces } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-board-")));
const repo = join(tmp, "repo");
const state = join(tmp, "state");
const root = join(tmp, "worktrees");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
let ws: Workspaces;
let board: Board;
const archived: string[] = [];

const make = async (title: string) => { const r = await ws.createWorkspace("repo", title, ""); if (!r.ok) throw new Error(r.why); return r.value; };
const commitIn = async (cwd: string, file: string) => { writeFileSync(join(cwd, file), "x\n"); await git(["add", "-A"], cwd); await git(["commit", "-m", `add ${file}`], cwd); };

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "Test"]);
  await git(["config", "user.email", "t@example.com"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  await git(["add", "-A"]);
  await git(["commit", "-m", "init"]);
  ws = new Workspaces({ stateDir: state, root, run: gitRun });
  const added = await ws.addProject(repo);
  if (!added.ok) throw new Error(added.why);
  board = new Board({ stateDir: state, ws, run: gitRun, archive: async (id, rm) => { archived.push(id); return ws.archive(id, rm); } });
});

test("the protocol accepts the board messages and refuses a bad group name length", () => {
  expect(BoardRequest.safeParse({ type: "workspace.pin", id: "ws-abc123", pinned: true }).success).toBe(true);
  expect(BoardRequest.safeParse({ type: "workspace.bulk", action: "delete", ids: ["ws-abc123"] }).success).toBe(true);
  expect(BoardRequest.safeParse({ type: "workspace.bulk", action: "wipe", ids: ["ws-abc123"] }).success).toBe(false);
  expect(BoardRequest.safeParse({ type: "workspace.bulk", action: "archive", ids: [] }).success).toBe(false);
  expect(BoardRequest.safeParse({ type: "workspace.group", ids: ["ws-abc123"], group: "x".repeat(41) }).success).toBe(false);
  expect(BoardEvent.safeParse({ type: "workspace.board.result", pinned: [], groups: {} }).success).toBe(true);
});

test("pin and group persist in board.json and survive a restart; unknown ids are refused", async () => {
  const a = await make("pin me");
  const b = await make("group me");
  expect(board.pin("ws-nope00", true).ok).toBe(false);
  expect(board.pin(a.id, true).ok).toBe(true);
  expect(board.group([a.id, b.id], "  Login work  ").ok).toBe(true);
  expect(board.state().pinned).toEqual([a.id]);
  expect(board.state().groups).toEqual({ [a.id]: "Login work", [b.id]: "Login work" });
  const reborn = new Board({ stateDir: state, ws, run: gitRun, archive: async () => ({ ok: false, why: "x" }) });
  expect(reborn.state().pinned).toEqual([a.id]);
  expect(reborn.state().groups[b.id]).toBe("Login work");
  expect(JSON.parse(readFileSync(join(state, "board.json"), "utf8")).pinned).toEqual([a.id]);
  board.pin(a.id, false);
  board.group([b.id], "");
  expect(board.state().pinned).toEqual([]);
  expect(board.state().groups).toEqual({ [a.id]: "Login work" });
  expect(board.group([a.id], "a\u0000b\n").ok && board.state().groups[a.id]).toBe("ab");
});

test("preview lists dirty files and unpushed commits per workspace and changes nothing", async () => {
  const clean = await make("clean one");
  const dirty = await make("dirty one");
  const ahead = await make("ahead one");
  writeFileSync(join(dirty.path, "wip.txt"), "wip\n");
  writeFileSync(join(dirty.path, "a.txt"), "changed\n");
  await commitIn(ahead.path, "done.txt");
  const before = archived.length;
  const r = await board.preview("delete", [clean.id, dirty.id, ahead.id]);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const by = Object.fromEntries(r.value.items.map((i) => [i.id, i]));
  expect(by[clean.id]).toMatchObject({ dirty: 0, unpushed: 0, blocked: "" });
  expect(by[dirty.id]!.dirty).toBe(2);
  expect(by[dirty.id]!.dirtyFiles.sort()).toEqual(["a.txt", "wip.txt"]);
  expect(by[dirty.id]!.blocked).toContain("uncommitted");
  expect(by[ahead.id]).toMatchObject({ dirty: 0, unpushed: 1, blocked: "" });
  // Nothing was touched by the preview.
  expect(archived.length).toBe(before);
  expect(existsSync(dirty.path) && existsSync(ahead.path) && existsSync(clean.path)).toBe(true);
  expect(ws.workspace(ahead.id)?.archived).toBe(false);
});

test("confirm needs the preview's token, is single use, and must match the same action and ids", async () => {
  const w = await make("token one");
  expect((await board.confirm("archive", [w.id], "nope")).ok).toBe(false);
  const p = await board.preview("archive", [w.id]);
  if (!p.ok) throw new Error(p.why);
  expect((await board.confirm("delete", [w.id], p.value.token)).ok).toBe(false); // other action
  const other = await make("token two");
  expect((await board.confirm("archive", [w.id, other.id], p.value.token)).ok).toBe(false); // other ids
  const done = await board.confirm("archive", [w.id], p.value.token);
  expect(done.ok && done.value.done).toEqual([w.id]);
  expect(ws.workspace(w.id)?.archived).toBe(true);
  expect(existsSync(w.path)).toBe(false);
  expect((await board.confirm("archive", [w.id], p.value.token)).ok).toBe(false); // used
});

test("a token expires", async () => {
  let now = 1_000_000;
  const b = new Board({ stateDir: state, ws, run: gitRun, archive: async (id, rm) => ws.archive(id, rm), now: () => now });
  const w = await make("expire one");
  const p = await b.preview("archive", [w.id]);
  if (!p.ok) throw new Error(p.why);
  now += 6 * 60_000;
  expect((await b.confirm("archive", [w.id], p.value.token)).ok).toBe(false);
  expect(ws.workspace(w.id)?.archived).toBe(false);
});

test("delete skips a dirty worktree and keeps it; unpushed commits keep their branch", async () => {
  const dirty = await make("dirty del");
  const ahead = await make("ahead del");
  const clean = await make("clean del");
  writeFileSync(join(dirty.path, "wip.txt"), "wip\n");
  await commitIn(ahead.path, "keep.txt");
  const ids = [dirty.id, ahead.id, clean.id];
  const p = await board.preview("delete", ids);
  if (!p.ok) throw new Error(p.why);
  const r = await board.confirm("delete", ids, p.value.token);
  if (!r.ok) throw new Error(r.why);
  expect(r.value.done.sort()).toEqual([ahead.id, clean.id].sort());
  expect(r.value.skipped.map((s) => s.id)).toEqual([dirty.id]);
  expect(r.value.skipped[0]!.why).toContain("uncommitted");
  // dirty: untouched, still listed and on disk
  expect(existsSync(join(dirty.path, "wip.txt"))).toBe(true);
  expect(ws.workspace(dirty.id)?.archived).toBe(false);
  // clean: gone and its merged-nothing branch removed; ahead: record gone, branch (with its commit) kept
  expect(ws.workspace(clean.id)).toBeUndefined();
  expect(ws.workspace(ahead.id)).toBeUndefined();
  expect(await git(["branch", "--list", ahead.branch])).toContain(ahead.branch);
  expect(await git(["branch", "--list", clean.branch])).toBe("");
  expect((await git(["log", "--format=%s", ahead.branch])).split("\n")).toContain("add keep.txt");
});

test("a Local workspace is only hidden: its folder and branch are never removed, even when dirty", async () => {
  const l = await ws.createWorkspace("repo", "local one", "", undefined, true);
  if (!l.ok) throw new Error(l.why);
  writeFileSync(join(repo, "scratch.txt"), "x\n");
  const p = await board.preview("delete", [l.value.id]);
  if (!p.ok) throw new Error(p.why);
  expect(p.value.items[0]).toMatchObject({ local: true, blocked: "" });
  const r = await board.confirm("delete", [l.value.id], p.value.token);
  expect(r.ok && r.value.done).toEqual([l.value.id]);
  expect(existsSync(join(repo, "scratch.txt"))).toBe(true);
  expect(existsSync(repo)).toBe(true);
});

test("unknown ids are skipped with a reason, and pins and groups of deleted workspaces are dropped", async () => {
  const w = await make("drop me");
  board.pin(w.id, true);
  board.group([w.id], "temp");
  const ids = [w.id, "ws-zzzzzz"];
  const p = await board.preview("delete", ids);
  if (!p.ok) throw new Error(p.why);
  expect(p.value.items.find((i) => i.id === "ws-zzzzzz")?.blocked).toBe("no such workspace");
  const r = await board.confirm("delete", ids, p.value.token);
  if (!r.ok) throw new Error(r.why);
  expect(r.value.done).toEqual([w.id]);
  expect(r.value.skipped).toEqual([{ id: "ws-zzzzzz", why: "no such workspace" }]);
  expect(board.state().pinned).not.toContain(w.id);
  expect(board.state().groups[w.id]).toBeUndefined();
});
