// T-46 stress: the connection drops again and again in the middle of a streaming turn. Whatever the app applies at the end must be every delta,
// once, in order. The client below follows the same rules the Mac app does (EventCursor.swift): drop duplicates, replay on a gap, reload on reset.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRun } from "../workspaces/git";
import type { Deps } from "../engines/detect";
import { startServer } from "../server";
import type { Proc, Spawn } from "./process";
import { dialBun } from "../transport";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belayd-replay-")));
const sock = join(tmp, "run", "b.sock");
const repo = join(tmp, "repo");
const N = 400;
const deps: Deps = {
  env: { PATH: "/bin", USER: "u" }, home: "/h",
  isExecutable: (p) => p === "/bin/claude",
  exec: async (cmd) => cmd.includes("--version") ? { code: 0, stdout: "9.9\n", stderr: "" } : { code: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "pro" }), stderr: "" },
};

/** A fake claude that answers one message with N numbered words, a few milliseconds apart. */
function streamingClaude(): Proc {
  const queue: string[] = []; let wake: (() => void) | null = null; let ended = false; let resolveExit!: (n: number) => void;
  const exited = new Promise<number>((r) => (resolveExit = r));
  const out = (o: object) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() { while (true) { if (queue.length) { yield queue.shift()!; continue; } if (ended) return; await new Promise<void>((r) => (wake = r)); wake = null; } }
  return {
    lines: lines(), exited, kill() { ended = true; wake?.(); resolveExit(0); },
    write(line) {
      const m = JSON.parse(line);
      if (m.type !== "user") return;
      out({ type: "system", subtype: "init", session_id: "cs-replay", permissionMode: "manual", model: "fake" });
      let i = 0;
      const t = setInterval(() => {
        if (i < N) out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: `d${i++};` } } });
        else { clearInterval(t); out({ type: "result", subtype: "success", is_error: false, result: "ok" }); }
      }, 2);
    },
  };
}

let server: ReturnType<typeof startServer>;
beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  const g = (a: string[]) => gitRun(a, repo);
  await g(["init", "-b", "main"]); await g(["config", "user.name", "T"]); await g(["config", "user.email", "t@e.c"]);
  writeFileSync(join(repo, "a.txt"), "x\n"); await g(["add", "-A"]); await g(["commit", "-m", "init"]);
  const spawn: Spawn = () => streamingClaude();
  server = startServer({ socketPath: sock, deps, spawn, stateDir: join(tmp, "state"), worktreeRoot: join(tmp, "wt"), watch: { intervalMs: 20, timeoutMs: 3000 } });
});
afterAll(() => server.stop());

/** The app's side of the rules: the last number applied, a buffer for events that arrive ahead of a replay. */
class Follower {
  last = 0; epoch: string | undefined; applied: any[] = []; resets = 0; dups = 0; fromReplay = 0;
  private waiting = false; private ahead: { seq: number; event: any }[] = [];
  constructor(private ws: string, private ask: (type: string, data: object) => void) {}
  live(seq: number | undefined, epoch: string | undefined, event: any) {
    if (seq === undefined) return;
    if (this.epoch !== undefined && epoch !== this.epoch) { this.resets++; return; }
    this.epoch ??= epoch;
    if (seq <= this.last) { this.dups++; return; }
    if (seq === this.last + 1 && !this.waiting) { this.last = seq; this.applied.push(event); return; }
    this.ahead.push({ seq, event });
    this.catchUp();
  }
  catchUp() { if (this.waiting) return; this.waiting = true; this.ask("agent.replay", { workspaceId: this.ws, afterSeq: this.last, ...(this.epoch ? { epoch: this.epoch } : {}) }); }
  replayed(d: any) {
    this.waiting = false;
    if (d.reset) { this.resets++; this.epoch = d.epoch; this.last = d.latest; return; }
    this.epoch = d.epoch;
    for (const e of d.events) if (e.seq > this.last) { this.last = e.seq; this.fromReplay++; this.applied.push(e.event); }
    const ahead = this.ahead.sort((a, b) => a.seq - b.seq); this.ahead = [];
    for (const e of ahead) { if (e.seq <= this.last) this.dups++; else if (e.seq === this.last + 1) { this.last = e.seq; this.applied.push(e.event); } else { this.ahead.push(e); } }
    if (this.ahead.length) this.catchUp();
  }
}

async function open(f: Follower | null, ws: string) {
  const got: any[] = []; let buf = "";
  let me: Follower | null = f;
  const s = await dialBun(sock, { data(_s, c) {
    buf += c.toString(); let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1); got.push(m);
      if (m.type === "agent.event" && m.data.workspaceId === ws) me?.live(m.data.seq, m.data.epoch, m.data.event);
      if (m.type === "agent.replay.result" && m.data.workspaceId === ws) me?.replayed(m.data);
    }
  } });
  let n = 0;
  const ask = (type: string, data: object = {}) => s.write(JSON.stringify({ v: 1, id: String(++n), type, data }) + "\n");
  return { got, ask, close: () => s.end(), bind: (x: Follower) => { me = x; }, until: async (fn: () => boolean, ms = 8000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 5)); } } };
}

test("the connection is cut five times mid-stream: every delta arrives once, in order, none missing", async () => {
  const first = await open(null, "");
  first.ask("workspace.project.add", { path: repo });
  await first.until(() => first.got.some((m) => m.type === "workspace.project.add.result"));
  const proj = first.got.find((m) => m.type === "workspace.project.add.result").data.project;
  first.ask("workspace.create", { projectId: proj.id, title: "Stream", buddy: "", local: true });
  await first.until(() => first.got.some((m) => m.type === "workspace.create.result"));
  const ws = first.got.find((m) => m.type === "workspace.create.result").data.workspace.id;
  first.close();

  let c = await open(null, ws);
  const f = new Follower(ws, (t, d) => c.ask(t, d));
  c.bind(f);
  c.ask("agent.send", { workspaceId: ws, engine: "claude", text: "count", mode: "manual" });
  const doneSeen = () => f.applied.some((e) => e.kind === "done");
  for (let cut = 0; cut < 5; cut++) {
    await c.until(() => doneSeen() || f.applied.filter((e) => e.kind === "text").length >= (cut + 1) * 50);
    if (doneSeen()) break;
    c.close(); // the app loses its connection; belayd keeps streaming
    await new Promise((r) => setTimeout(r, 40 + cut * 15));
    const next = await open(null, ws);
    c = next;
    next.bind(f);
    (f as any).ask = (t: string, d: object) => next.ask(t, d);
    (f as any).waiting = false;
    f.catchUp(); // on connect: "what did I miss?" (the live events racing in behind it are deduped or buffered)
  }
  await c.until(doneSeen);
  const words = f.applied.filter((e) => e.kind === "text").map((e) => e.text).join("");
  const expected = Array.from({ length: N }, (_, i) => `d${i};`).join("");
  expect(words).toBe(expected);
  expect(f.resets).toBe(0);
  expect(f.fromReplay).toBeGreaterThan(5); // the cuts really lost events that the replay then supplied
  const seqs = f.applied.length;
  expect(f.last).toBe(seqs); // contiguous: the last number equals how many events were applied
  c.close();
}, 30_000);

test("a stale epoch or a number from the future asks for a reload instead of guessing", async () => {
  const c = await open(null, "x");
  c.ask("agent.replay", { workspaceId: "nobody", afterSeq: 7 });
  await c.until(() => c.got.some((m) => m.type === "agent.replay.result"));
  expect(c.got.find((m) => m.type === "agent.replay.result").data).toMatchObject({ reset: true, events: [], latest: 0 });
  c.ask("agent.replay", { workspaceId: "nobody", afterSeq: 0, epoch: "old-run" });
  await c.until(() => c.got.filter((m) => m.type === "agent.replay.result").length >= 2);
  expect(c.got.filter((m) => m.type === "agent.replay.result")[1].data.reset).toBe(true);
  c.close();
});
