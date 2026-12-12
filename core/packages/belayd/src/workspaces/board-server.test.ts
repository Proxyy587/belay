// Over the socket: pin, group and bulk delete (preview first, confirm with its token) as the shell will send them.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "./git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-board-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const deps: Deps = { env: { PATH: "/bin", USER: "u" }, home: "/h", isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) };
let server: ReturnType<typeof startServer>;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  server = startServer({ socketPath: sock, deps, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

async function connect() {
  const got: any[] = []; let buf = "";
  const s = await dialBun(sock, { data(_s, c) { buf += c.toString(); let nl; while ((nl = buf.indexOf("\n")) >= 0) { got.push(JSON.parse(buf.slice(0, nl))); buf = buf.slice(nl + 1); } } });
  let n = 0;
  return { got, ask: (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n"), close: () => s.end(),
    until: async (f: (m: any) => boolean, ms = 4000) => { const t = Date.now(); while (!got.some(f)) { if (Date.now() - t > ms) throw new Error("timeout: " + JSON.stringify(got.map((g) => g.type))); await new Promise((r) => setTimeout(r, 5)); } return got.find(f); } };
}

test("pin, group, and a two-step bulk delete over the socket", async () => {
  const c = await connect();
  c.ask("workspace.project.add", { path: repo });
  const proj = (await c.until((m) => m.type === "workspace.project.add.result")).data.project;
  const made: any[] = [];
  for (const title of ["one", "two"]) {
    const before = c.got.length;
    c.ask("workspace.create", { projectId: proj.id, title, buddy: "" });
    const m = await c.until((x) => x.type === "workspace.create.result" && c.got.indexOf(x) >= before);
    made.push(m.data.workspace);
  }
  const [a, b] = made;

  c.ask("workspace.pin", { id: a.id, pinned: true });
  c.ask("workspace.group", { ids: [a.id, b.id], group: "Checkout" });
  await c.until((m) => m.type === "workspace.board.result" && m.data.groups[b.id] === "Checkout");
  c.ask("workspace.board.get");
  const board = (await c.until((m) => m.type === "workspace.board.result" && m.data.pinned.includes(a.id) && c.got.filter((g) => g.type === "workspace.board.result").length >= 3)).data;
  expect(board.pinned).toEqual([a.id]);

  writeFileSync(join(b.path, "wip.txt"), "wip\n");
  c.ask("workspace.bulk", { action: "delete", ids: [a.id, b.id] });
  const prev = (await c.until((m) => m.type === "workspace.bulk.preview")).data;
  expect(prev.items.find((i: any) => i.id === b.id).dirty).toBe(1);
  expect(existsSync(a.path) && existsSync(b.path)).toBe(true); // a preview removes nothing

  c.ask("workspace.bulk", { action: "delete", ids: [a.id, b.id], token: prev.token });
  const res = (await c.until((m) => m.type === "workspace.bulk.result")).data;
  expect(res.done).toEqual([a.id]);
  expect(res.skipped.map((s: any) => s.id)).toEqual([b.id]);
  expect(existsSync(a.path)).toBe(false);
  expect(existsSync(join(b.path, "wip.txt"))).toBe(true);

  c.ask("workspace.bulk", { action: "delete", ids: [a.id, b.id], token: prev.token }); // single use
  expect((await c.until((m) => m.type === "workspace.refused")).data.why).toContain("expired");
  c.close();
});
