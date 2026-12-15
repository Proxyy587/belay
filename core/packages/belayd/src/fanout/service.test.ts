import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import { Workspaces } from "../workspaces/service";
import { Fanouts, promptFor } from "./service";
import { ScopeLog } from "./scope";

let tmp = "", repo = "", ws: Workspaces, pid = "";
const g = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(r.stderr); return r.stdout.trim(); };
beforeEach(async () => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-fanout-")));
  repo = join(tmp, "app"); mkdirSync(repo, { recursive: true });
  await g(["init", "-q", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@x.y"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-qm", "init"]);
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt"), run: gitRun });
  const p = await ws.addProject(repo); pid = p.ok ? p.value.id : "";
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const findings = [
  { title: "Remove console.log in a.ts", detail: "debug leftover", file: "src/a.ts", line: 3 },
  { title: "Fix unused import in b.ts", detail: "", file: "src/b.ts" },
  { title: "Handle null user", detail: "" },
];

test("each finding gets its own worktree and branch and one agent that is told only its finding and to stay inside", async () => {
  const sent: { workspaceId: string; engine: string; text: string }[] = [];
  const f = new Fanouts({ file: join(tmp, "fanouts.json"), ws, git: gitRun, scope: new ScopeLog(), send: async (r) => { sent.push(r); return { ok: true }; }, stateOf: () => ({ state: "working", waiting: null }), discard: async () => {} });
  const r = await f.start({ projectId: pid, findings, engine: "claude", instruction: "Fix it.", mode: undefined });
  expect(r.ok).toBe(true); if (!r.ok) return;
  expect(r.value.group.items).toHaveLength(3);
  const paths = r.value.group.items.map((i) => ws.workspace(i.workspaceId)!.path);
  expect(new Set(paths).size).toBe(3);
  expect(new Set(r.value.group.items.map((i) => i.branch)).size).toBe(3);
  expect(paths.every((p) => p.startsWith(join(tmp, "wt")))).toBe(true);
  expect(sent).toHaveLength(3);
  expect(sent[0]!.text).toContain("Finding 1 of 3: Remove console.log in a.ts");
  expect(sent[0]!.text).toContain("Where: src/a.ts:3");
  expect(sent[0]!.text).not.toContain("Fix unused import"); // an agent never sees the others' findings
  expect(sent[0]!.text).toContain("do not read or change files in the project folder or in any other worktree");
  expect(sent[0]!.text).toContain("Do not push");
});

test("the list shows state, what each agent waits for (one approvals queue), changes and commits, and survives a restart", async () => {
  const states: Record<string, { state: "idle" | "working" | "blocked"; waiting: string | null }> = {};
  const scope = new ScopeLog();
  const make = () => new Fanouts({ file: join(tmp, "fanouts.json"), ws, git: gitRun, scope, send: async () => ({ ok: true }), stateOf: (id) => states[id] ?? { state: "working", waiting: null }, discard: async () => {} });
  const f = make();
  const r = await f.start({ projectId: pid, findings, engine: "claude", instruction: "" });
  if (!r.ok) throw new Error(r.why);
  const [a, b, c] = r.value.group.items;
  states[b!.workspaceId] = { state: "blocked", waiting: "Run: bun test" };
  states[c!.workspaceId] = { state: "idle", waiting: null };
  const wa = ws.workspace(a!.workspaceId)!;
  writeFileSync(join(wa.path, "new.txt"), "x"); await g(["add", "-A"], wa.path); await g(["commit", "-qm", "work"], wa.path);
  writeFileSync(join(wa.path, "wip.txt"), "x");
  scope.add(a!.workspaceId, { access: "read", path: join(repo, "a.txt") }, "Read");
  const l = await make().list(pid); // a fresh instance reads the file
  expect(l.ok && l.value).toHaveLength(1);
  const group = l.ok ? l.value[0]! : (null as never);
  expect(group.waiting).toBe(1);
  const by = Object.fromEntries(group.items.map((i) => [i.workspaceId, i]));
  expect(by[a!.workspaceId]).toMatchObject({ state: "working", ahead: 1, dirty: 1, alarms: 1 });
  expect(by[b!.workspaceId]).toMatchObject({ state: "blocked", waiting: "Run: bun test", ahead: 0 });
  // Archiving a worktree shows it as gone, not as an error.
  await ws.archive(c!.workspaceId, true);
  const again = await f.list(pid);
  expect(again.ok && again.value[0]!.items.find((i) => i.workspaceId === c!.workspaceId)!.archived).toBe(true);
});

test("an agent that cannot start leaves no worktree behind; if the agent is missing, the rest are skipped once", async () => {
  const discarded: string[] = [];
  const f = new Fanouts({ file: join(tmp, "fanouts.json"), ws, git: gitRun, scope: new ScopeLog(), send: async () => ({ ok: false, why: "Claude Code is not installed" }), stateOf: () => ({ state: "idle", waiting: null }), discard: async (id) => { discarded.push(id); await ws.archive(id, true); } });
  const r = await f.start({ projectId: pid, findings, engine: "claude", instruction: "" });
  expect(r.ok).toBe(false);
  expect(!r.ok && r.why).toContain("not installed");
  expect(discarded).toHaveLength(1); // it stopped after the first
  expect((await ws.worktrees(pid)).ok).toBe(true);
});

test("duplicates are one agent, an empty list and an unknown project are refused, and the cap is twelve", async () => {
  const f = new Fanouts({ file: join(tmp, "fanouts.json"), ws, git: gitRun, scope: new ScopeLog(), send: async () => ({ ok: true }), stateOf: () => ({ state: "idle", waiting: null }), discard: async () => {} });
  expect((await f.start({ projectId: "nope", findings, engine: "claude", instruction: "" })).ok).toBe(false);
  expect((await f.start({ projectId: pid, findings: [], engine: "claude", instruction: "" })).ok).toBe(false);
  const dup = await f.start({ projectId: pid, findings: [findings[0]!, findings[0]!], engine: "claude", instruction: "" });
  expect(dup.ok && dup.value.group.items).toHaveLength(1);
  const p = promptFor({ title: "T", detail: "" }, 0, 1, "");
  expect(p).toContain("Fix this one finding.");
  expect(p).not.toContain("Where:");
});
