// Dev-port detection: the lsof parsers on text in lsof's real -F format, attribution by working folder, and a real server
// started inside a temp workspace that is found, labelled, and stopped only after the card is allowed.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PendingAction, Workspace } from "@belay/protocol";
import { gitRun } from "./git";
import { GitFlow, makeGhRun } from "./gitflow";
import { Ports, ownerOf, parseCwds, parseListeners, portsOf, scanListeners, type Exec } from "./ports";
import { Workspaces } from "./service";

// `lsof -nP -iTCP -sTCP:LISTEN -F pcn` on a Mac: one p/c pair per process, then f/n per socket (IPv4 and IPv6 of one server repeat).
const LISTEN = `p658
crapportd
f10
n*:50125
f11
n*:50125
p4242
cbun
f13
n127.0.0.1:3000
f14
n[::1]:3000
p5151
cnode
f20
n*:5173
p6000
cweird
f3
nnot-a-socket
f4
n*:99999
`;
const CWD = `p658\nn/\np4242\nn/Users/me/ws/web\np5151\nn/Users/me/ws/web/apps/site\n`;

test("parseListeners: pid, program, port, address; one server once; junk skipped", () => {
  expect(parseListeners(LISTEN)).toEqual([
    { pid: 658, command: "rapportd", port: 50125, address: "*" },
    { pid: 4242, command: "bun", port: 3000, address: "127.0.0.1" },
    { pid: 5151, command: "node", port: 5173, address: "*" },
  ]);
  expect(parseListeners("")).toEqual([]);
});

test("parseCwds: pid to folder", () => {
  expect([...parseCwds(CWD)]).toEqual([[658, "/"], [4242, "/Users/me/ws/web"], [5151, "/Users/me/ws/web/apps/site"]]);
});

const mk = (id: string, path: string): Workspace => ({ id, projectId: "p", title: id, branch: "b", base: "main", path, buddy: "", createdAt: "2026-01-01T00:00:00.000Z", archived: false, local: false });

test("a port belongs to the workspace whose folder holds the process, the deepest one wins, others get nothing", () => {
  const web = mk("ws-aaaaaa", "/Users/me/ws/web");
  const site = mk("ws-bbbbbb", "/Users/me/ws/web/apps/site"); // nested inside web
  const other = mk("ws-cccccc", "/Users/me/ws/other");
  const all = [web, site, other];
  const listeners = parseListeners(LISTEN).map((l) => ({ ...l, cwd: parseCwds(CWD).get(l.pid)! }));
  expect(ownerOf("/Users/me/ws/webby", all)).toBeUndefined(); // a sibling folder with the same prefix is not inside
  const labels = new Map([[3000, "Frontend"]]);
  expect(portsOf(web, all, listeners, labels)).toEqual([{ port: 3000, pid: 4242, process: "bun", address: "127.0.0.1", label: "Frontend", url: "http://localhost:3000" }]);
  expect(portsOf(site, all, listeners, labels).map((p) => p.port)).toEqual([5173]);
  expect(portsOf(other, all, listeners, labels)).toEqual([]);
});

test("lsof missing or silent: no ports, no throw", async () => {
  const dead: Exec = async () => ({ code: 127, stdout: "" });
  expect(await scanListeners(dead, "darwin")).toEqual([]);
});

// ---- a real server in a real workspace folder

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-ports-")));
const repo = join(tmp, "repo");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
let ws: Workspaces;
let flow: GitFlow;
let ports: Ports;
let wid: string;
let server: ReturnType<typeof Bun.spawn> | undefined;
let port = 0;
const cards: PendingAction[] = [];

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  await git(["init", "-b", "main"]); await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.com"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt"), home: tmp });
  const p = await ws.addProject(repo);
  if (!p.ok) throw new Error(p.why);
  const w = await ws.createWorkspace(p.value.id, "dev server", "");
  if (!w.ok) throw new Error(w.why);
  wid = w.value.id;
  const gh = makeGhRun({ PATH: "/usr/bin:/bin" }, tmp, []);
  flow = new GitFlow({ ws, git: gitRun, gh, onPending: (a) => cards.push(a) });
  ports = new Ports({ ws, flow });
  // The server is started from inside the workspace folder, the way `bun dev` in a workspace terminal is.
  server = Bun.spawn(["bun", "-e", "const s = Bun.serve({ port: 0, fetch: () => new Response('ok') }); console.log(s.port); setInterval(() => {}, 1000);"], { cwd: w.value.path, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  const reader = (server.stdout as ReadableStream<Uint8Array>).getReader();
  port = Number(new TextDecoder().decode((await reader.read()).value).trim());
});
afterAll(() => { server?.kill(); rmSync(tmp, { recursive: true, force: true }); });

test("a server started in the workspace is listed with its url and an imported/ports.json label", async () => {
  mkdirSync(join(ws.workspace(wid)!.path, ".paradev"), { recursive: true });
  writeFileSync(join(ws.workspace(wid)!.path, ".paradev", "ports.json"), JSON.stringify({ ports: [{ port, label: "Dev server" }] }));
  const r = await ports.list(wid);
  if (!r.ok) throw new Error(r.why);
  expect(r.value).toContainEqual(expect.objectContaining({ port, pid: server!.pid, label: "Dev server", url: `http://localhost:${port}` }));
  expect((await ports.list("ws-zzzzzz")).ok).toBe(false);
});

test("stopping it is a card: nothing dies until allowed, and a denied card leaves it running", async () => {
  expect((await ports.proposeKill(wid, 1, port, "you")).ok).toBe(false); // never pid 1
  expect((await ports.proposeKill(wid, server!.pid, port + 1, "you")).ok).toBe(false); // a port it does not hold
  expect((await ports.proposeKill(wid, process.pid, port, "you")).ok).toBe(false); // never belayd itself

  const made = await ports.proposeKill(wid, server!.pid, port, "you");
  expect(made.ok).toBe(true);
  const card = cards.at(-1)!;
  expect(card).toMatchObject({ kind: "port.kill", workspaceId: wid, origin: "you" });
  expect(card.lines[0]).toBe(`kill -TERM ${server!.pid}`);
  await new Promise((r) => setTimeout(r, 150));
  expect(server!.killed || server!.exitCode !== null).toBe(false); // proposing did nothing

  const denied = await flow.answer(card.id, false);
  expect(denied.ok && denied.value.ok).toBe(false);
  expect(server!.exitCode).toBeNull();

  await ports.proposeKill(wid, server!.pid, port, "you");
  const allowed = await flow.answer(cards.at(-1)!.id, true);
  expect(allowed.ok && allowed.value).toMatchObject({ ok: true, kind: "port.kill" });
  await server!.exited;
  expect(server!.signalCode).toBe("SIGTERM");
  // and the port is gone from the list
  const after = await ports.list(wid);
  expect(after.ok && after.value.some((p) => p.port === port)).toBe(false);
});

test("if the process no longer owns the port when the card is answered, nothing is stopped", async () => {
  const killed: number[] = [];
  const stale = new Ports({ ws, flow, os: "darwin", kill: (pid) => { killed.push(pid); }, exec: async (argv) => (argv.includes("-F") && argv.includes("pcn") ? { code: 0, stdout: `p7777\ncfake\nf1\nn*:${port}\n` } : { code: 0, stdout: `p7777\nn${ws.workspace(wid)!.path}\n` }) });
  expect((await stale.proposeKill(wid, 7777, port, "you")).ok).toBe(true);
  const id = cards.at(-1)!.id;
  // A scan in which that pid no longer listens cannot even make a card.
  const gone = new Ports({ ws, flow, os: "darwin", kill: (pid) => { killed.push(pid); }, exec: async () => ({ code: 0, stdout: "" }) });
  expect((await gone.proposeKill(wid, 7777, port, "you")).ok).toBe(false);
  expect(killed).toEqual([]);
  const ok = await flow.answer(id, true); // the first card's own re-check still sees pid 7777, so it runs, only through the injected kill
  expect(ok.ok && ok.value.ok).toBe(true);
  expect(killed).toEqual([7777]);
});
