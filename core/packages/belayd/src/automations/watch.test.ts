import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AutomationSpec } from "@belay/protocol";
import { Automations, type ExecDeps } from "./service";
import { Debounce, ignored, newGitEvents, realWatch, type Timers } from "./watch";

/** A clock and timers the test moves by hand. */
function manual() {
  let now = 0, id = 0;
  const pending = new Map<number, { at: number; f: () => void }>();
  const timers: Timers = { set: (f, ms) => { pending.set(++id, { at: now + ms, f }); return id; }, clear: (t) => void pending.delete(t as number) };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      now = next[1].at; pending.delete(next[0]); next[1].f();
    }
    now = end;
  };
  return { timers, advance, now: () => now };
}

test("ignores .git, node_modules and Finder litter at any depth", () => {
  for (const p of [".git/index", "a/.git/HEAD", "node_modules/x/y.js", "packages/a/node_modules/z", ".DS_Store", "src/.DS_Store"]) expect(ignored(p)).toBe(true);
  for (const p of ["src/a.ts", "README.md", ".github/ci.yml", "gitlike/x", "my.git.txt"]) expect(ignored(p)).toBe(false);
});

test("a burst of changes is one call, after the quiet", () => {
  const m = manual(); const calls: string[][] = [];
  const d = new Debounce(500, (p) => calls.push(p), m.now, m.timers);
  d.poke("a"); m.advance(300); d.poke("b"); m.advance(300); d.poke("a");
  expect(calls).toEqual([]);
  m.advance(499);
  expect(calls).toEqual([]);
  m.advance(2);
  expect(calls).toEqual([["a", "b"]]);
  d.poke("c"); m.advance(600);
  expect(calls).toEqual([["a", "b"], ["c"]]);
});

test("a steady stream still fires after the max wait", () => {
  const m = manual(); const calls: string[][] = [];
  const d = new Debounce(1000, (p) => calls.push(p), m.now, m.timers, 5000);
  for (let i = 0; i < 20; i++) { d.poke(`f${i}`); m.advance(400); }
  expect(calls.length).toBeGreaterThanOrEqual(1);
  expect(calls[0]!.length).toBeLessThan(20);
});

test("cancel drops what is waiting", () => {
  const m = manual(); const calls: string[][] = [];
  const d = new Debounce(100, (p) => calls.push(p), m.now, m.timers);
  d.poke("a"); d.cancel(); m.advance(1000);
  expect(calls).toEqual([]);
});

test("git events: a moved branch, a new branch, a new tag; the baseline fires nothing", () => {
  const prev = new Map([["refs/heads/main", "a1"], ["refs/tags/v1", "a1"]]);
  const next = new Map([["refs/heads/main", "b2"], ["refs/heads/feat", "c3"], ["refs/tags/v1", "a1"], ["refs/tags/v2", "b2"]]);
  expect(newGitEvents(prev, next, "commit", "main").map((e) => e.ref)).toEqual(["main"]);
  expect(newGitEvents(prev, next, "commit").map((e) => e.ref).sort()).toEqual(["feat", "main"]);
  expect(newGitEvents(prev, next, "tag").map((e) => e.ref)).toEqual(["v2"]);
  expect(newGitEvents(next, next, "commit")).toEqual([]);
});

const dir = realpathSync(mkdtempSync(join(tmpdir(), "belayd-watch-")));
const quiet: ExecDeps = {
  createWorkspace: async () => ({ ok: true, value: "ws-w1" }), projectAlive: () => true, workspaceAlive: () => true,
  send: async () => ({ ok: true }), stop: () => true, changed: async () => [], emit: () => {},
};
const spec = (path: string): AutomationSpec => ({ name: "Watch", prompt: "Look at what changed", target: { kind: "project", projectId: "p" }, agent: { engine: "claude" }, trigger: { kind: "files", path, debounceMs: 200 }, enabled: true, limits: { maxRunsPerDay: 50, overlap: "skip" } });

test("the file trigger watches its folder, drops ignored paths, and starts one run for a burst", async () => {
  const sent: string[] = [];
  let push: (rel: string) => void = () => {};
  let closed = 0;
  const svc = new Automations({
    file: join(dir, "a.json"), socketPath: "/tmp/x.sock", exec: { ...quiet, send: async (a) => (sent.push(a.text), { ok: true }) },
    watch: (_d, cb) => { push = cb; return { close: () => void closed++ }; },
  });
  const r = svc.create(spec(dir));
  if (!r.ok) throw new Error(r.why);
  push(".git/index"); push("node_modules/a/b.js");
  await new Promise((res) => setTimeout(res, 350));
  expect(sent).toEqual([]);
  push("src/a.ts"); push("src/b.ts"); push("src/a.ts");
  await new Promise((res) => setTimeout(res, 350));
  expect(sent.length).toBe(1);
  expect(sent[0]).toContain("<untrusted-data");
  expect(sent[0]).toContain("src/a.ts");
  // Its own edits right after a run ends do not start another.
  const run = svc.runsOf(r.value.id)[0]!;
  svc.onAgentEvent(run.workspaceId!, { kind: "done", reason: "end", message: null });
  await new Promise((res) => setTimeout(res, 20));
  await svc.fileEvent(r.value.id, ["src/c.ts"]);
  expect(svc.runsOf(r.value.id).length).toBe(1);
  // Switching off closes the watcher.
  svc.setEnabled(r.value.id, false);
  expect(closed).toBe(1);
  svc.close();
});

test("the real watcher sees a file written in a folder, and the trigger ignores .git inside it", async () => {
  const root = join(dir, "real");
  mkdirSync(join(root, ".git"), { recursive: true });
  const seen: string[] = [];
  const w = realWatch(root, (rel) => { if (!ignored(rel)) seen.push(rel); });
  await new Promise((res) => setTimeout(res, 100));
  writeFileSync(join(root, ".git", "x"), "1");
  writeFileSync(join(root, "hello.txt"), "1");
  await new Promise((res) => setTimeout(res, 500));
  w.close();
  expect(seen).toContain("hello.txt");
  expect(seen.some((s) => s.startsWith(".git"))).toBe(false);
});
