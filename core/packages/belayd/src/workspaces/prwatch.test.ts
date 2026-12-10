// B-070 part 4 (d): PR watching. A workspace can watch its PR; belayd polls at a calm, backing-off pace and offers notices through the
// notification policy (quiet hours, mutes, focus) on failure, requested changes and merge. Fake status source; no gh here.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrInfo } from "@belay/protocol";
import { NotifyPolicy, type Candidate } from "../notify/policy";
import { PrWatcher, nextDelay } from "./prwatch";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-prwatch-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
beforeAll(() => {});

const pr = (o: Partial<PrInfo> = {}): PrInfo => ({ number: 5, url: "u", title: "Add thing", state: "open", draft: false, review: "none", mergeable: "yes", checks: [{ name: "build", state: "pass" }], checksState: "pass", behind: false, baseBranch: "main", ...o });

test("nextDelay: calm in front, slower in the background, backs off while nothing changes, capped", () => {
  expect(nextDelay(30_000, { background: false, unchanged: 0 })).toBe(30_000);
  expect(nextDelay(30_000, { background: true, unchanged: 0 })).toBe(120_000);
  expect(nextDelay(30_000, { background: false, unchanged: 3 })).toBe(60_000);
  expect(nextDelay(30_000, { background: false, unchanged: 100 })).toBe(120_000);
  expect(nextDelay(30_000, { background: true, unchanged: 100 })).toBe(480_000);
  expect(nextDelay(120_000, { background: true, unchanged: 100 })).toBe(600_000);
});

function setup(opts: { background?: () => boolean; file?: string | null } = {}) {
  let current: PrInfo | null = pr();
  let fail = false;
  const sent: Candidate[] = [];
  const w = new PrWatcher({
    file: opts.file === undefined ? null : opts.file,
    status: async () => (fail ? { ok: false as const, why: "offline" } : { ok: true as const, value: { pr: current } }),
    workspace: (id) => (id === "ws-aaaaaa" ? { id, title: "Add thing", buddy: "bud1" } : null),
    notify: (c) => { sent.push(c); },
    baseMs: 30_000,
    background: opts.background ?? (() => false),
  });
  return { w, sent, set: (p: PrInfo | null) => { current = p; }, offline: (v: boolean) => { fail = v; } };
}

test("the first look only records; a failing check then offers one notice, and does not repeat", async () => {
  const t = setup();
  t.w.set("ws-aaaaaa", true);
  await t.w.tick();
  expect(t.sent).toEqual([]);
  t.set(pr({ checksState: "fail", checks: [{ name: "build", state: "fail" }, { name: "lint", state: "fail" }, { name: "ok", state: "pass" }] }));
  await t.w.tick();
  expect(t.sent).toHaveLength(1);
  expect(t.sent[0]).toMatchObject({ kind: "failed", buddy: "bud1", link: { workspaceId: "ws-aaaaaa" } });
  expect(t.sent[0]!.title).toContain("#5");
  expect(t.sent[0]!.body).toContain("build");
  expect(t.sent[0]!.body).toContain("lint");
  await t.w.tick();
  expect(t.sent).toHaveLength(1);
  // fixed, then broken again: a new notice
  t.set(pr());
  await t.w.tick();
  t.set(pr({ checksState: "fail", checks: [{ name: "build", state: "fail" }] }));
  await t.w.tick();
  expect(t.sent).toHaveLength(2);
});

test("requested changes and merged each offer one notice; merged stops watching; closed stops quietly", async () => {
  const t = setup();
  t.w.set("ws-aaaaaa", true);
  await t.w.tick();
  t.set(pr({ review: "changes-requested" }));
  await t.w.tick(); await t.w.tick();
  expect(t.sent.map((c) => c.kind)).toEqual(["question"]);
  expect(t.sent[0]!.title.toLowerCase()).toContain("changes");
  t.set(pr({ state: "merged", review: "approved" }));
  await t.w.tick();
  expect(t.sent.map((c) => c.kind)).toEqual(["question", "finished"]);
  expect(t.sent[1]!.result).toBeTruthy();
  expect(t.w.list()).toEqual([]);
  const c = setup();
  c.w.set("ws-aaaaaa", true);
  await c.w.tick();
  c.set(pr({ state: "closed" }));
  await c.w.tick();
  expect(c.sent).toEqual([]);
  expect(c.w.list()).toEqual([]);
});

test("a failed look (offline, no PR yet) changes nothing and notifies nothing", async () => {
  const t = setup();
  t.w.set("ws-aaaaaa", true);
  await t.w.tick();
  t.offline(true);
  await t.w.tick();
  t.offline(false); t.set(null);
  await t.w.tick();
  expect(t.sent).toEqual([]);
  expect(t.w.list()).toEqual(["ws-aaaaaa"]);
});

test("watching survives a restart, without repeating a notice already given; unknown workspaces are dropped", async () => {
  const file = join(tmp, "pr-watch.json");
  const a = setup({ file });
  a.w.set("ws-aaaaaa", true);
  await a.w.tick();
  a.set(pr({ checksState: "fail", checks: [{ name: "build", state: "fail" }] }));
  await a.w.tick();
  expect(a.sent).toHaveLength(1);
  const b = setup({ file });
  expect(b.w.list()).toEqual(["ws-aaaaaa"]);
  b.set(pr({ checksState: "fail", checks: [{ name: "build", state: "fail" }] }));
  await b.w.tick();
  expect(b.sent).toEqual([]);
  const j = JSON.parse(readFileSync(file, "utf8"));
  expect(j.ids).toEqual(["ws-aaaaaa"]);
  b.w.set("ws-aaaaaa", false);
  expect(b.w.list()).toEqual([]);
  b.w.set("ws-nothere", true);
  await b.w.tick();
  expect(b.w.list()).toEqual([]);
});

test("notices go through the real policy: quiet hours and a muted Crew buddy keep them back", async () => {
  const policy = new NotifyPolicy(null, () => new Date(2026, 11, 10, 23, 30));
  const shown: unknown[] = [];
  const mk = () => new PrWatcher({
    file: null, baseMs: 30_000, background: () => false,
    status: async () => ({ ok: true as const, value: { pr: cur } }),
    workspace: (id) => ({ id, title: "x", buddy: "bud1" }),
    notify: (c) => { const d = policy.decide(c); if (d.show) shown.push(d.notice); },
  });
  let cur: PrInfo | null = pr();
  const w = mk();
  w.set("ws-aaaaaa", true);
  await w.tick();
  policy.set({ ...policy.settings, quiet: { ...policy.settings.quiet, enabled: true } });
  cur = pr({ checksState: "fail", checks: [{ name: "build", state: "fail" }] });
  await w.tick();
  expect(shown).toEqual([]); // 23:30 is inside 22:00 to 07:00
  policy.set({ ...policy.settings, quiet: { ...policy.settings.quiet, enabled: false }, mutedBuddies: ["bud1"] });
  cur = pr({ review: "changes-requested" });
  await w.tick();
  expect(shown).toEqual([]);
  policy.set({ ...policy.settings, mutedBuddies: [] });
  cur = pr({ state: "merged" });
  await w.tick();
  expect(shown).toHaveLength(1);
});
