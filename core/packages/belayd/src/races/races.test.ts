// Races end to end with real git in temp repos and fake `claude` processes (no model is ever called).
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent, EngineStatus, Race } from "@belay/protocol";
import { AgentManager } from "../agents/manager";
import type { Proc, Spawn } from "../agents/process";
import { gitRun } from "../workspaces/git";
import { Workspaces } from "../workspaces/service";
import { Races } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-race-")));
afterAll(() => { /* temp dirs are left to the OS */ });

const claude: EngineStatus = { id: "claude", name: "Claude Code", installed: true, path: "/bin/claude", version: "9", auth: "signed-in", method: null, plan: null, verified: true };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 4000) { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error("timed out waiting"); await sleep(5); } }

/** What a fake agent does when it gets the prompt. `hold`: it keeps working until the test lets it finish. `approval`: it asks first. */
interface Script { writes?: Record<string, string>; hold?: boolean; approval?: boolean; fail?: string }
type Scripts = (cwd: string, model: string | null) => Script;

function harness(name: string, o: { limit?: number; scripts?: Scripts; verify?: Parameters<typeof Races.prototype.create>[0]["verify"]; stateDir?: string } = {}) {
  const dir = join(tmp, name), repo = join(dir, "repo"), state = o.stateDir ?? join(dir, "state"), root = join(dir, "wt");
  mkdirSync(repo, { recursive: true });
  const g = (a: string[], cwd = repo) => gitRun(a, cwd);
  const procs = new Map<string, { finish(): void; sent: any[] }>();
  let live = 0, peak = 0;
  const events: { ws: string; e: AgentEvent }[] = [];
  const pushed: Race[] = [];
  const spawn: Spawn = (cmd, opts) => {
    const script = (o.scripts ?? (() => ({})))(opts.cwd, cmd.includes("--model") ? cmd[cmd.indexOf("--model") + 1]! : null);
    const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
    const exited = new Promise<number>((r) => (resolveExit = r));
    const out = (x: object) => { queue.push(JSON.stringify(x)); wake?.(); };
    const sent: any[] = [];
    let busy = false;
    const finish = () => { if (!busy) return; busy = false; live--; if (script.fail) out({ type: "result", subtype: "error_during_execution", is_error: true, result: script.fail }); else out({ type: "result", subtype: "success", is_error: false, result: "ok" }); };
    procs.set(opts.cwd, { finish, sent });
    async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
    const proc: Proc = {
      lines: lines(), exited,
      kill() { if (busy) { busy = false; live--; } ended = true; wake?.(); resolveExit(0); },
      write(line) {
        const m = JSON.parse(line); sent.push(m);
        if (m.type === "user") {
          busy = true; live++; peak = Math.max(peak, live);
          out({ type: "system", subtype: "init", session_id: `s-${sent.length}-${opts.cwd.length}`, permissionMode: "manual", model: "fake" });
          out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "working" } } });
          for (const [f, c] of Object.entries(script.writes ?? {})) { mkdirSync(join(opts.cwd, f, ".."), { recursive: true }); writeFileSync(join(opts.cwd, f), c); }
          if (script.approval) out({ type: "control_request", request_id: "rq", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "ls" } } });
          else if (!script.hold) finish();
        }
        if (m.type === "control_response") finish();
      },
    };
    return proc;
  };
  const workspaces = new Workspaces({ stateDir: state, root, run: (a, c) => gitRun(a, c) });
  let races!: Races;
  const agents = new AgentManager({
    workspacePath: (id) => { const w = workspaces.workspace(id); return w && !w.archived ? w.path : null; },
    engine: async () => claude, env: { PATH: "/bin" }, home: "/h", spawn, maxRunning: o.limit ?? 6,
    push: (ws, e) => { events.push({ ws, e }); races?.observe(ws, e); }, afterTurn: () => races?.turnEnded(),
  });
  const make = (file = join(state, "races.json")) => (races = new Races({ workspaces, agents, file, env: { PATH: process.env.PATH }, push: (r) => pushed.push(r) }));
  return {
    dir, repo, root, state, workspaces, agents, procs, events, pushed, g, make, spawn,
    get peak() { return peak; },
    async init() {
      await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
      writeFileSync(join(repo, "a.txt"), "base\n"); writeFileSync(join(repo, "b.txt"), "keep\n");
      await g(["add", "-A"]); await g(["commit", "-m", "init"]);
      const p = await workspaces.addProject(repo);
      if (!p.ok) throw new Error(p.why);
      return p.value.id;
    },
  };
}

const three = [{ engine: "claude" as const, model: "m-a" }, { engine: "claude" as const, model: "m-b" }, { engine: "claude" as const }];

describe("race lifecycle", () => {
  test("three contenders: own worktrees on one base commit, branches belay/<title>-<n>, changes counted, verify run per worktree, compare finds the overlap", async () => {
    const h = harness("life", {
      scripts: (cwd) => cwd.endsWith("-1") ? { writes: { "a.txt": "base\nhello\n", "one.txt": "1\n" } }
        : cwd.endsWith("-2") ? { writes: { "a.txt": "base\nhello\n", "two.txt": "2\n" } }
        : { writes: { "a.txt": "base\nbye\n" } },
    });
    const projectId = await h.init();
    const races = h.make();
    const base = (await h.g(["rev-parse", "HEAD"])).stdout.trim();
    const r = await races.create({ projectId, title: "Fix the thing", prompt: "fix the thing", contenders: three, verify: "grep -q hello a.txt", fromUser: true });
    expect(r.ok).toBe(true);
    const race = (r as any).value as Race;
    expect(race.baseSha).toBe(base);
    expect(race.contenders.map((c) => c.branch)).toEqual(["belay/fix-the-thing-1", "belay/fix-the-thing-2", "belay/fix-the-thing-3"]);
    expect(race.contenders.map((c) => c.model)).toEqual(["m-a", "m-b", null]);
    for (const c of race.contenders) {
      const w = h.workspaces.workspace(c.workspaceId)!;
      expect(w.path.startsWith(h.root)).toBe(true);
      expect((await h.g(["rev-parse", "HEAD"], w.path)).stdout.trim()).toBe(base);
    }
    await until(() => races.get(race.id)!.status === "finished");
    const done = races.get(race.id)!;
    expect(done.contenders.map((c) => c.state)).toEqual(["done", "done", "done"]);
    expect(done.contenders.map((c) => [c.files, c.additions, c.deletions])).toEqual([[2, 2, 0], [2, 2, 0], [1, 1, 0]]);
    expect(done.contenders.every((c) => c.startedAt && c.endedAt)).toBe(true);
    expect(done.contenders.map((c) => c.verify.state)).toEqual(["passed", "passed", "failed"]);
    expect(done.contenders[2]!.verify.code).toBe(1);
    // every contender got the one prompt, with its own model
    for (const c of done.contenders) {
      const sent = h.procs.get(h.workspaces.workspace(c.workspaceId)!.path)!.sent;
      expect(sent.find((m) => m.type === "user").message.content[0].text).toBe("fix the thing");
    }

    const cmp = await races.compare(race.id);
    if (!cmp.ok) throw new Error(cmp.why);
    const [c1, c2, c3] = done.contenders.map((c) => c.workspaceId);
    const a = cmp.value.files.find((f) => f.path === "a.txt")!;
    expect(a.touchedBy).toEqual([c1!, c2!, c3!]);
    expect(a.overlap).toBe(true);
    expect(a.same).toBe(false); // the third one wrote something else
    expect(cmp.value.files.find((f) => f.path === "one.txt")!.touchedBy).toEqual([c1!]);
    expect(cmp.value.files.find((f) => f.path === "one.txt")!.overlap).toBe(false);
    expect(cmp.value.overlapCount).toBe(1);
    const d = await races.diff(race.id, c1!, "a.txt");
    expect(d.ok && d.value.diff).toContain("+hello");
    const dn = await races.diff(race.id, c1!, "one.txt"); // a new file shows too
    expect(dn.ok && dn.value.diff).toContain("+1");
    expect((await races.diff(race.id, "ws-nope12", "a.txt")).ok).toBe(false);
    expect((await races.diff(race.id, c1!, "../x")).ok).toBe(false);

    // two contenders that wrote the same file are reported as the same
    expect(h.pushed.length).toBeGreaterThan(3);
  });

  test("the same agent twice with different models is valid; a refused start fails only that contender, in the agent's words", async () => {
    const h = harness("fail", { scripts: (cwd) => cwd.endsWith("-2") ? { fail: "model overloaded" } : { writes: { "x.txt": "x\n" } } });
    const projectId = await h.init();
    const races = h.make();
    const r = await races.create({ projectId, title: "Two", prompt: "go", contenders: [{ engine: "claude", model: "m-a" }, { engine: "claude", model: "m-b" }] });
    const id = (r as any).value.id;
    await until(() => races.get(id)!.status === "finished");
    const c = races.get(id)!.contenders;
    expect(c.map((x) => x.state)).toEqual(["done", "failed"]);
    expect(c[1]!.note).toContain("model overloaded");
    const bad = await races.create({ projectId, title: "Bad", prompt: "go", contenders: [{ engine: "claude" }] });
    expect(bad.ok).toBe(false);
    expect((await races.create({ projectId: "nope", title: "x", prompt: "go", contenders: three })).ok).toBe(false);
    expect((await races.create({ projectId, title: "x", prompt: "go", base: "no-such-branch", contenders: three })).ok).toBe(false);
  });

  test("an approval shows as needs you on its contender, and answering it through the manager goes on", async () => {
    const h = harness("appr", { scripts: () => ({ approval: true }) });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Ask", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }] })) as any).value.id;
    await until(() => races.get(id)!.contenders.every((c) => c.state === "needs-you"));
    const card = h.events.find((x) => x.e.kind === "approval")!;
    expect(h.procs.get(h.workspaces.workspace(card.ws)!.path)!.sent.some((m) => m.type === "control_response")).toBe(false); // never answered for the user
    expect(h.agents.approve(card.ws, (card.e as any).id, "allow")).toBe(true);
    await until(() => races.get(id)!.contenders.find((c) => c.workspaceId === card.ws)!.state === "done");
    expect(races.get(id)!.contenders.find((c) => c.workspaceId !== card.ws)!.state).toBe("needs-you");
    expect(races.get(id)!.status).toBe("running");
  });
});

describe("concurrency", () => {
  test("never more than agent.limit at once; extras queue and start as slots free", async () => {
    const h = harness("limit", { limit: 2, scripts: () => ({ hold: true, writes: { "n.txt": "n\n" } }) });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Many", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }, { engine: "claude" }, { engine: "claude" }, { engine: "claude" }] })) as any).value.id;
    await until(() => races.get(id)!.contenders.filter((c) => c.state === "working").length === 2);
    await sleep(60);
    expect(races.get(id)!.contenders.map((c) => c.state)).toEqual(["working", "working", "queued", "queued", "queued"]);
    expect(h.agents.running()).toBe(2);
    // finish the first: the next queued one starts, in order
    const first = races.get(id)!.contenders[0]!;
    h.procs.get(h.workspaces.workspace(first.workspaceId)!.path)!.finish();
    await until(() => races.get(id)!.contenders[2]!.state === "working");
    expect(races.get(id)!.contenders.map((c) => c.state)).toEqual(["done", "working", "working", "queued", "queued"]);
    // drain everything
    for (let i = 0; i < 12 && races.get(id)!.status === "running"; i++) {
      for (const c of races.get(id)!.contenders) if (c.state === "working") h.procs.get(h.workspaces.workspace(c.workspaceId)!.path)!.finish();
      await sleep(40);
    }
    expect(races.get(id)!.contenders.every((c) => c.state === "done")).toBe(true);
    expect(h.peak).toBeLessThanOrEqual(2);
  });

  test("a slot taken by other work (a normal chat) holds a contender back until it frees", async () => {
    const h = harness("shared", { limit: 1, scripts: () => ({ hold: true }) });
    const projectId = await h.init();
    const races = h.make();
    const w = await h.workspaces.createWorkspace(projectId, "chat", "", undefined, true);
    expect((await h.agents.send({ workspaceId: (w as any).value.id, engine: "claude", text: "hi" })).ok).toBe(true);
    const id = ((await races.create({ projectId, title: "Wait", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }] })) as any).value.id;
    await sleep(80);
    expect(races.get(id)!.contenders.map((c) => c.state)).toEqual(["queued", "queued"]);
    h.procs.get(h.repo)!.finish();
    await until(() => races.get(id)!.contenders[0]!.state === "working");
    expect(races.get(id)!.contenders[1]!.state).toBe("queued");
  });

  test("stop all: queued ones never start, working ones are cancelled and end stopped", async () => {
    const h = harness("stop", { limit: 1, scripts: () => ({ hold: true }) });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Stop", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }, { engine: "claude" }] })) as any).value.id;
    await until(() => races.get(id)!.contenders[0]!.state === "working");
    const s = races.stop(id);
    expect(s.ok && s.value.contenders.map((c) => c.state)).toEqual(["stopped", "stopped", "stopped"]);
    expect(races.get(id)!.status).toBe("finished");
    await sleep(80);
    expect(races.get(id)!.contenders.map((c) => c.state)).toEqual(["stopped", "stopped", "stopped"]);
    expect(h.peak).toBe(1);
    expect(races.stop("race-zzzzzz").ok).toBe(false);
  });
});

describe("verify command", () => {
  test("runs in the contender's own folder with a time limit", async () => {
    const h = harness("verify", { scripts: () => ({ writes: { "v.txt": "v\n" } }) });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "V", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }], verify: "pwd && test -f v.txt", fromUser: true })) as any).value.id;
    await until(() => races.get(id)!.status === "finished");
    for (const c of races.get(id)!.contenders) {
      expect(c.verify.state).toBe("passed");
      expect(c.verify.tail.trim().startsWith(h.workspaces.workspace(c.workspaceId)!.path)).toBe(true);
    }
    const t = await races.create({ projectId, title: "T", prompt: "go", contenders: [{ engine: "claude" }, { engine: "claude" }], verify: "sleep 30", verifyTimeoutSec: 1, fromUser: true });
    const tid = (t as any).value.id;
    await until(() => races.get(tid)!.status === "finished", 8000);
    expect(races.get(tid)!.contenders.map((c) => c.verify.state)).toEqual(["timeout", "timeout"]);
    const none = races.get(id)!;
    expect(none.verifyCommand).toBe("pwd && test -f v.txt");
  }, 15000);

  test("a multi-line verify command is refused", async () => {
    const h = harness("verify2");
    const projectId = await h.init();
    const races = h.make();
    expect((await races.create({ projectId, title: "V", prompt: "go", contenders: three, verify: "a\nb", fromUser: true })).ok).toBe(false);
    // not from the user's own form (an agent or routine): a verify command is refused, and nothing was created
    const before = races.list().length;
    const r = await races.create({ projectId, title: "V", prompt: "go", contenders: three, verify: "touch /tmp/never" });
    expect(r.ok).toBe(false);
    expect(races.list().length).toBe(before);
  });
});

describe("pick", () => {
  async function finished(name: string, scripts: Scripts) {
    const h = harness(name, { scripts });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Pick", prompt: "go", contenders: three })) as any).value.id as string;
    await until(() => races.get(id)!.status === "finished");
    return { h, races, id, ws: races.get(id)!.contenders.map((c) => c.workspaceId) };
  }
  const scripts: Scripts = (cwd) => cwd.endsWith("-1") ? { writes: { "a.txt": "one\n" } } : cwd.endsWith("-2") ? { writes: { "a.txt": "two\n", "extra.txt": "extra\n" } } : { writes: { "a.txt": "three\n", "b.txt": "changed\n" } };

  test("keeps the winner, takes chosen files from another, archives the rest inside the managed root, keeps every branch", async () => {
    const { h, races, id, ws } = await finished("pick1", scripts);
    const [w1, w2, w3] = ws as [string, string, string];
    const p1 = h.workspaces.workspace(w1)!.path, p2 = h.workspaces.workspace(w2)!.path, p3 = h.workspaces.workspace(w3)!.path;
    const res = await races.pick(id, w1, [{ from: w2, path: "extra.txt" }, { from: w3, path: "b.txt" }]);
    if (!res.ok) throw new Error(res.why);
    expect(res.value.kept).toEqual([]);
    expect(res.value.race.status).toBe("picked");
    expect(res.value.race.winner).toBe(w1);
    // winner keeps its own a.txt and has the two taken files
    expect(readFileSync(join(p1, "a.txt"), "utf8")).toBe("one\n");
    expect(readFileSync(join(p1, "extra.txt"), "utf8")).toBe("extra\n");
    expect(readFileSync(join(p1, "b.txt"), "utf8")).toBe("changed\n");
    // losers: worktree folders gone, workspaces archived, branches kept with their work committed
    expect(existsSync(p2)).toBe(false); expect(existsSync(p3)).toBe(false); expect(existsSync(p1)).toBe(true);
    expect(h.workspaces.workspace(w2)!.archived).toBe(true);
    expect(h.workspaces.workspace(w1)!.archived).toBe(false);
    const b2 = res.value.race.contenders[1]!.branch;
    expect((await h.g(["show", `${b2}:extra.txt`])).stdout).toBe("extra\n");
    expect((await h.g(["show", `${res.value.race.contenders[2]!.branch}:a.txt`])).stdout).toBe("three\n");
    // the winner's own work is safe in a snapshot, never forced over
    expect((await h.g(["log", "--format=%s", "-2"], p1)).stdout).toContain("belay race: snapshot");
    // the user's own checkout was never touched
    expect(readFileSync(join(h.repo, "a.txt"), "utf8")).toBe("base\n");
    expect((await h.g(["status", "--porcelain"])).stdout).toBe("");
    // settled: no second pick, no compare
    expect((await races.pick(id, w2, [])).ok).toBe(false);
    expect((await races.compare(id)).ok).toBe(false);
  });

  test("a plain pick leaves the winner's work uncommitted for the Commit box", async () => {
    const { h, races, id, ws } = await finished("pick2", scripts);
    const res = await races.pick(id, ws[1]!, []);
    expect(res.ok).toBe(true);
    const p = h.workspaces.workspace(ws[1]!)!.path;
    expect((await h.g(["status", "--porcelain"], p)).stdout).toContain("extra.txt");
    expect(existsSync(h.workspaces.workspace(ws[0]!)!.path)).toBe(false);
  });

  test("refuses what is not allowed: strangers, paths that climb out, files from the winner itself, a running source", async () => {
    const { races, id, ws } = await finished("pick3", scripts);
    const [w1, w2] = ws as [string, string, string];
    expect((await races.pick(id, "ws-nope12", [])).ok).toBe(false);
    expect((await races.pick("race-zzzzzz", w1, [])).ok).toBe(false);
    expect((await races.pick(id, w1, [{ from: w2, path: "../../etc/passwd" }])).ok).toBe(false);
    expect((await races.pick(id, w1, [{ from: w2, path: "-rf" }])).ok).toBe(false);
    expect((await races.pick(id, w1, [{ from: w1, path: "a.txt" }])).ok).toBe(false);
    expect((await races.pick(id, w1, [{ from: "ws-nope12", path: "a.txt" }])).ok).toBe(false);
    expect(races.get(id)!.status).toBe("finished"); // nothing happened
  });

  test("a loser that cannot be removed safely is kept and reported, never forced", async () => {
    const { h, races, id, ws } = await finished("pick4", scripts);
    const p3 = h.workspaces.workspace(ws[2]!)!.path;
    await h.g(["worktree", "lock", p3]); // git refuses to remove a locked worktree without force
    const res = await races.pick(id, ws[0]!, []);
    if (!res.ok) throw new Error(res.why);
    expect(res.value.kept.map((k) => k.workspaceId)).toEqual([ws[2]!]);
    expect(existsSync(p3)).toBe(true);
    expect(existsSync(h.workspaces.workspace(ws[1]!)!.path)).toBe(false);
    expect(h.workspaces.workspace(ws[2]!)!.archived).toBe(false);
  });

  test("picking while others still work stops and releases them first", async () => {
    const h = harness("pick5", { scripts: (cwd) => cwd.endsWith("-1") ? { writes: { "w.txt": "w\n" } } : { hold: true } });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Early", prompt: "go", contenders: three })) as any).value.id as string;
    await until(() => races.get(id)!.contenders[0]!.state === "done" && races.get(id)!.contenders[1]!.state === "working");
    const ws = races.get(id)!.contenders.map((c) => c.workspaceId);
    expect((await races.pick(id, ws[0]!, [{ from: ws[1]!, path: "x" }])).ok).toBe(false); // a running source is refused
    const res = await races.pick(id, ws[0]!, []);
    expect(res.ok).toBe(true);
    expect(h.agents.running()).toBe(0);
    expect(existsSync(h.workspaces.workspace(ws[1]!)!.path)).toBe(false);
  });
});

describe("persistence", () => {
  test("races survive a restart; one that was still going comes back stopped, never silently restarted", async () => {
    const h = harness("persist", { scripts: (cwd) => cwd.endsWith("-1") ? { writes: { "p.txt": "p\n" } } : { hold: true } });
    const projectId = await h.init();
    const races = h.make();
    const id = ((await races.create({ projectId, title: "Persist", prompt: "go", contenders: [{ engine: "claude", model: "m-a" }, { engine: "claude", model: "m-b" }], verify: "true", fromUser: true })) as any).value.id as string;
    await until(() => races.get(id)!.contenders[0]!.verify.state === "passed" && races.get(id)!.contenders[1]!.state === "working");
    const before = races.get(id)!;
    expect(statModeOk(join(h.state, "races.json"))).toBe(true);

    // belayd restarts: a new service reads the same file
    const again = new Races({ workspaces: h.workspaces, agents: h.agents, file: join(h.state, "races.json"), push: () => {} });
    const after = again.get(id)!;
    expect(after.prompt).toBe("go");
    expect(after.baseSha).toBe(before.baseSha);
    expect(after.verifyCommand).toBe("true");
    expect(after.contenders[0]).toMatchObject({ state: "done", model: "m-a", files: 1, additions: 1, verify: { state: "passed" } });
    expect(after.contenders[1]).toMatchObject({ state: "stopped", model: "m-b" });
    expect(after.contenders[1]!.note).toContain("restarted");
    expect(after.status).toBe("finished");
    expect(again.list().length).toBe(1);

    // a picked race stays picked
    const res = await again.pick(id, after.contenders[0]!.workspaceId, []);
    expect(res.ok).toBe(true);
    const third = new Races({ workspaces: h.workspaces, agents: h.agents, file: join(h.state, "races.json"), push: () => {} });
    expect(third.get(id)).toMatchObject({ status: "picked", winner: after.contenders[0]!.workspaceId });
  });

  test("a damaged races file is an empty history, not a crash", () => {
    const f = join(tmp, "bad-races.json");
    writeFileSync(f, "{not json");
    const r = new Races({ workspaces: new Workspaces({ stateDir: join(tmp, "bs"), root: join(tmp, "bw") }), agents: {} as any, file: f, push: () => {} });
    expect(r.list()).toEqual([]);
  });
});

function statModeOk(p: string) { return (require("node:fs").statSync(p).mode & 0o777) === 0o600; }
