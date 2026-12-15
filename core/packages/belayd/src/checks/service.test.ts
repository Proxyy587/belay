import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckRow } from "@belay/protocol";
import { detectChecks } from "./detect";
import { ChecksService, realExec, runCheck, type CheckExec } from "./service";

const dirs: string[] = [];
const tmp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), "belay-checks-"))); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });

function setup(scripts: Record<string, string>, extra: Record<string, string> = {}) {
  const d = tmp();
  writeFileSync(join(d, "package.json"), pkg(scripts));
  writeFileSync(join(d, "bun.lock"), "");
  for (const [f, t] of Object.entries(extra)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), t); }
  return d;
}

test("a check that exits 0 passes, one that exits 1 fails with its parsed failures", async () => {
  const d = setup({ typecheck: "x", test: "y" }, { "src/a.ts": "1\n2\n3\n" });
  const defs = detectChecks(d);
  const exec: CheckExec = async (argv) => argv[2] === "typecheck" ? { code: 2, out: "src/a.ts(2,1): error TS2322: bad", timedOut: false } : { code: 0, out: "", timedOut: false };
  const rows = await Promise.all(defs.map((x) => runCheck(x, d, exec)));
  expect(rows.map((r) => r.state)).toEqual(["fail", "pass"]);
  expect(rows[0]!.failures[0]).toMatchObject({ file: "src/a.ts", line: 2, col: 1 });
  expect(rows[0]!.tail).toContain("TS2322");
  expect(rows[1]!.durationMs).toBeGreaterThanOrEqual(0);
});

test("a missing tool and a policy refusal are 'blocked', not failures; a hang is stopped", async () => {
  const d = setup({ test: "y" });
  const def = detectChecks(d)[0]!;
  const missing = await runCheck(def, d, async () => ({ code: 127, out: "ENOENT: bun", timedOut: false, missing: true }));
  expect(missing.state).toBe("blocked");
  expect(missing.note).toContain("Could not start bun");
  const refused = await runCheck(def, d, async () => { throw new Error("must not run"); }, { refuse: (c) => (c.includes("test") ? "the policy blocks it" : null) });
  expect(refused).toMatchObject({ state: "blocked", note: "the policy blocks it" });
  const hung = await runCheck(def, d, async () => ({ code: 143, out: "waiting", timedOut: true }));
  expect(hung.state).toBe("fail");
  expect(hung.note).toContain("five minutes");
});

test("the service lists every detected check as idle until run, then publishes each result", async () => {
  const d = setup({ typecheck: "x", lint: "y", test: "z" });
  const pushed: { type: string; rows: CheckRow[] }[] = [];
  const exec: CheckExec = async (argv) => { await sleep(argv[2] === "lint" ? 20 : 1); return { code: argv[2] === "lint" ? 1 : 0, out: "", timedOut: false }; };
  const svc = new ChecksService({ folder: (id) => (id === "ws-aaaaaa" ? d : null), push: (type, data) => pushed.push({ type, ...(data as { rows: CheckRow[] }) }), exec });
  expect(svc.state("ws-aaaaaa")!.rows.map((r) => [r.kind, r.state])).toEqual([["typecheck", "idle"], ["lint", "idle"], ["test", "idle"]]);
  expect(svc.state("ws-zzzzzz")).toBeNull();
  expect((await svc.run("ws-zzzzzz")).ok).toBe(false);
  expect((await svc.run("ws-aaaaaa")).ok).toBe(true);
  const last = pushed.at(-1)!;
  expect(last.type).toBe("checks.state.result");
  expect(last.rows.map((r) => r.state)).toEqual(["pass", "fail", "pass"]);
  // The first publish already shows them running.
  expect(pushed[0]!.rows.every((r) => r.state === "running")).toBe(true);
  // Running one check leaves the others' results alone.
  await svc.run("ws-aaaaaa", [":test"]);
  expect(svc.state("ws-aaaaaa")!.rows.map((r) => r.state)).toEqual(["pass", "fail", "pass"]);
});

test("a folder with nothing to run says so in words", async () => {
  const d = tmp();
  const svc = new ChecksService({ folder: () => d, push: () => {}, exec: async () => ({ code: 0, out: "", timedOut: false }) });
  const r = await svc.run("ws-aaaaaa");
  expect(r.ok).toBe(false);
  expect(!r.ok && r.why).toContain("no checks");
});

test("auto re-run: edits are debounced into one run, edits during a run cause one more, a quiet tree does not run", async () => {
  const d = setup({ test: "z" });
  let runs = 0;
  let release: () => void = () => {};
  const gate = () => new Promise<void>((r) => { release = r; });
  let hold: Promise<void> | null = null;
  const exec: CheckExec = async () => { runs++; if (hold) await hold; return { code: 0, out: "", timedOut: false }; };
  let fire: () => void = () => {};
  const svc = new ChecksService({ folder: () => d, push: () => {}, exec, debounceMs: 30, watcher: (_dir, cb) => { fire = () => cb("src/a.ts"); return { close() { fire = () => {}; } }; } });
  svc.watch("ws-aaaaaa", true);
  expect(svc.state("ws-aaaaaa")!.watching).toBe(true);
  fire(); fire(); fire();
  await sleep(120);
  expect(runs).toBe(1); // three edits, one run
  await sleep(900); // past the quiet moment after a run
  hold = gate();
  fire();
  await sleep(60);
  expect(runs).toBe(2);
  fire(); // an edit while it is running
  release(); hold = null;
  await sleep(150);
  expect(runs).toBe(3); // exactly one more
  await sleep(100);
  expect(runs).toBe(3);
  svc.watch("ws-aaaaaa", false);
  fire();
  await sleep(80);
  expect(runs).toBe(3);
  svc.close();
});

test("real run: bun test output in a fixture project becomes a clickable failure and an unhandled-error group", async () => {
  const d = setup({ test: "bun test" }, {
    "a.test.ts": `import { test, expect } from "bun:test";\ntest("adds", () => { expect(1 + 1).toBe(3); });\n`,
    "b.test.ts": `import { test } from "bun:test";\nthrow new Error("top-level boom");\n`,
  });
  const def = detectChecks(d)[0]!;
  expect(def.argv).toEqual(["bun", "run", "test"]);
  const row = await runCheck(def, d, realExec);
  expect(row.state).toBe("fail");
  const t = row.failures.find((f) => f.kind === "test")!;
  expect(t).toMatchObject({ title: "adds", file: "a.test.ts", line: 2 });
  const u = row.failures.find((f) => f.kind === "unhandled")!;
  expect(u).toMatchObject({ file: "b.test.ts", line: 2 });
  expect(u.title).toContain("Unhandled error between tests");
  expect(u.stack.length).toBeGreaterThan(0);
});
