// Undo of one file of one turn: puts it back exactly, and refuses (writing nothing) when the file is not as the turn left it.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import { TurnDiffs } from "./turndiffs";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-undo-")));
const WS = "ws-abc123";
let n = 0, repo = "", d!: TurnDiffs;
const git = async (args: string[]) => { const r = await gitRun(args, repo); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
const T = () => `run-${String(++n).padStart(10, "0")}`;
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
beforeEach(async () => {
  repo = join(tmp, `repo${++n}`); mkdirSync(repo, { recursive: true });
  d = new TurnDiffs({ dir: join(tmp, `state${n}`), cwdOf: (id) => (id === WS ? repo : null) });
  await git(["init", "-q", "-b", "main"]); await git(["config", "user.email", "t@t"]); await git(["config", "user.name", "t"]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\nthree\n"); writeFileSync(join(repo, "b.txt"), "bee\n"); writeFileSync(join(repo, "gone.txt"), "bye\n");
  await git(["add", "-A"]); await git(["commit", "-q", "-m", "init"]);
});
async function turn(edit: () => void) { const id = T(); await d.begin(WS, id, "x"); edit(); return (await d.end(WS, id))!; }

test("undo puts an edited, an added and a deleted file back, one at a time", async () => {
  const t = await turn(() => { writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\n"); writeFileSync(join(repo, "b.txt"), "BEE\n"); writeFileSync(join(repo, "new.txt"), "hi\n"); rmSync(join(repo, "gone.txt")); });
  const r = await d.undoFile(WS, t.turnId, "a.txt");
  expect(r.ok).toBe(true);
  expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\ntwo\nthree\n");
  expect(readFileSync(join(repo, "b.txt"), "utf8")).toBe("BEE\n"); // others untouched
  expect(r.ok && r.turn.files.find((f) => f.path === "a.txt")?.undone).toBe(true);
  expect(d.list(WS)[0]!.files.find((f) => f.path === "a.txt")?.undone).toBe(true); // kept
  expect((await d.undoFile(WS, t.turnId, "new.txt")).ok).toBe(true); expect(existsSync(join(repo, "new.txt"))).toBe(false);
  expect((await d.undoFile(WS, t.turnId, "gone.txt")).ok).toBe(true); expect(readFileSync(join(repo, "gone.txt"), "utf8")).toBe("bye\n");
});

test("a file edited since the turn is refused and left exactly as it is", async () => {
  const t = await turn(() => writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\n"));
  writeFileSync(join(repo, "a.txt"), "one\nTWO\nthree\nmine\n");
  const r = await d.undoFile(WS, t.turnId, "a.txt");
  expect(r.ok).toBe(false); expect(!r.ok && r.why).toContain("changed since");
  expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("one\nTWO\nthree\nmine\n");
  expect(d.list(WS)[0]!.files[0]!.undone).toBeUndefined();
});

test("a second undo, an unknown file, a bad turn and a path outside are refused", async () => {
  const t = await turn(() => writeFileSync(join(repo, "a.txt"), "x\n"));
  expect((await d.undoFile(WS, t.turnId, "a.txt")).ok).toBe(true);
  expect((await d.undoFile(WS, t.turnId, "a.txt")).ok).toBe(false);
  expect((await d.undoFile(WS, t.turnId, "b.txt")).ok).toBe(false);
  expect((await d.undoFile(WS, "run-ffffffffff", "a.txt")).ok).toBe(false);
  expect((await d.undoFile(WS, t.turnId, "../etc/passwd")).ok).toBe(false);
  expect((await d.undoFile("ws-nope00", t.turnId, "a.txt")).ok).toBe(false);
});

test("a binary file is refused", async () => {
  const t = await turn(() => writeFileSync(join(repo, "p.bin"), Buffer.from([0, 1, 2, 0, 255, 0])));
  const r = await d.undoFile(WS, t.turnId, "p.bin");
  expect(r.ok).toBe(false); expect(existsSync(join(repo, "p.bin"))).toBe(true);
});
