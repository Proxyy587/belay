import { beforeAll, describe, expect, test } from "bun:test";
import { Routines } from "./routines";

beforeAll(() => { process.env.TZ = "UTC"; });
let clock = new Date("2026-11-27T07:00:00Z");
const mk = () => new Routines(() => clock);
const set = (s: string) => { clock = new Date(s); };

describe("routines", () => {
  test("a daily routine is due at its time, once", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    const r = rs.create("beepo", "summarise my inbox", { kind: "daily", time: "08:30", days: [] });
    expect(r.ok).toBe(true);
    expect(rs.due()).toEqual([]);
    set("2026-11-27T08:31:00Z");
    expect(rs.due().map((x) => x.goal)).toEqual(["summarise my inbox"]);
    expect(rs.due()).toEqual([]); // not again until tomorrow
    set("2026-11-28T08:31:00Z");
    expect(rs.due().length).toBe(1);
  });
  test("missed runs collapse into one", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    rs.create("beepo", "tidy", { kind: "every", minutes: 60 });
    set("2026-11-27T19:00:00Z"); // the Mac slept for twelve hours
    expect(rs.due().length).toBe(1);
    expect(rs.due().length).toBe(0);
  });
  test("a paused routine never fires, and resuming doesn't owe the time paused", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    const r = rs.create("beepo", "tidy", { kind: "every", minutes: 60 });
    if (!r.ok) throw new Error();
    rs.setPaused(r.value.id, true);
    set("2026-11-27T12:00:00Z");
    expect(rs.due()).toEqual([]);
    rs.setPaused(r.value.id, false);
    expect(rs.due()).toEqual([]); // counted from now
    set("2026-11-27T13:05:00Z");
    expect(rs.due().length).toBe(1);
  });
  test("a one-off runs once and goes", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    rs.create("beepo", "remind me", { kind: "once", at: "2026-11-27T09:00:00Z" });
    set("2026-11-27T09:01:00Z");
    expect(rs.due().length).toBe(1);
    expect(rs.all.length).toBe(0);
  });
  test("refuses past one-offs, too-frequent runs and a full list", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    expect(rs.create("beepo", "x", { kind: "once", at: "2026-11-27T06:00:00Z" }).ok).toBe(false);
    expect(rs.create("beepo", "x", { kind: "every", minutes: 1 }).ok).toBe(true);
    for (let i = 0; i < 20; i++) rs.create("beepo", `g${i}`, { kind: "every", minutes: 60 });
    expect(rs.create("beepo", "one more", { kind: "every", minutes: 60 }).ok).toBe(false);
  });
  test("event routines are never due by the clock", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    rs.create("beepo", "when done", { kind: "event", name: "session.done" });
    set("2027-01-01T00:00:00Z");
    expect(rs.due()).toEqual([]);
  });
  test("removing a buddy removes its routines", () => {
    set("2026-11-27T07:00:00Z");
    const rs = mk();
    rs.create("sprout", "a", { kind: "every", minutes: 60 });
    rs.create("beepo", "b", { kind: "every", minutes: 60 });
    expect(rs.removeFor("sprout").length).toBe(1);
    expect(rs.all.map((r) => r.goal)).toEqual(["b"]);
  });
});

describe("routines on disk", () => {
  const { mkdtempSync, rmSync, readdirSync, writeFileSync, statSync } = require("node:fs") as typeof import("node:fs");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const { join } = require("node:path") as typeof import("node:path");
  const dir = () => mkdtempSync(join(tmpdir(), "belay-routines-"));

  test("a restart brings back the same routines, paused flag, last run and next id", () => {
    const d = dir(); const f = join(d, "routines.json");
    set("2026-11-27T07:00:00Z");
    const a = new Routines(() => clock, f);
    const r1 = a.create("pip", "plan my day", { kind: "daily", time: "08:30", days: [] });
    const r2 = a.create("pip", "tidy", { kind: "every", minutes: 60 });
    if (!r1.ok || !r2.ok) throw new Error("create failed");
    a.setPaused(r2.value.id, true);
    set("2026-11-27T08:31:00Z");
    a.due();
    const b = new Routines(() => clock, f); // belayd restarted
    expect(b.all).toEqual(a.all);
    expect(b.get(r2.value.id)?.paused).toBe(true);
    expect(b.get(r1.value.id)?.lastRunAt).not.toBeNull();
    expect(b.next(b.get(r1.value.id)!)?.toISOString()).toBe(a.next(a.get(r1.value.id)!)?.toISOString());
    const r3 = b.create("pip", "third", { kind: "every", minutes: 30 });
    expect(r3.ok && r3.value.id).toBe("r3"); // ids never repeat
    rmSync(d, { recursive: true, force: true });
  });

  test("removing a routine is saved at once", () => {
    const d = dir(); const f = join(d, "routines.json");
    const a = new Routines(() => clock, f);
    const r = a.create("pip", "x", { kind: "every", minutes: 30 });
    if (!r.ok) throw new Error("create failed");
    a.remove(r.value.id);
    expect(new Routines(() => clock, f).all).toEqual([]);
    expect(readdirSync(d).filter((n) => n.endsWith(".tmp"))).toEqual([]);
    rmSync(d, { recursive: true, force: true });
  });

  test.skipIf(process.platform === "win32")("the file is 0600", () => {
    const d = dir(); const f = join(d, "routines.json");
    new Routines(() => clock, f).create("pip", "x", { kind: "every", minutes: 30 });
    expect(statSync(f).mode & 0o777).toBe(0o600);
    rmSync(d, { recursive: true, force: true });
  });

  test("a broken file is moved aside and the core starts with none", () => {
    const d = dir(); const f = join(d, "routines.json");
    writeFileSync(f, "}{");
    expect(new Routines(() => clock, f).all).toEqual([]);
    expect(readdirSync(d).some((n) => n.startsWith("routines.json.broken-"))).toBe(true);
    rmSync(d, { recursive: true, force: true });
  });
});

describe("budgets (T-24)", () => {
  const { mkdtempSync } = require("node:fs") as typeof import("node:fs");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const { join } = require("node:path") as typeof import("node:path");
  test("caps are saved, can be changed and cleared with null, and survive a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "rt-")); const f = join(dir, "r.json");
    const a = new Routines(() => new Date("2026-12-14T10:00:00Z"), f);
    a.create("pip", "x", { kind: "every", minutes: 5 }, { costCapUsd: 2, maxRunsPerDay: 10 });
    expect(a.get("r1")).toMatchObject({ costCapUsd: 2, maxRunsPerDay: 10 });
    a.update("r1", { costCapUsd: 3, maxRunsPerDay: null });
    a.pauseFor("r1", "Spent $3.10 of its $3 daily cost cap.");
    const b = new Routines(() => new Date("2026-12-14T10:00:00Z"), f);
    expect(b.get("r1")).toMatchObject({ costCapUsd: 3, maxRunsPerDay: null, paused: true, pausedWhy: "Spent $3.10 of its $3 daily cost cap." });
    b.update("r1", { costCapUsd: null });
    expect(b.get("r1")!.costCapUsd).toBeNull();
  });
  test("refuses nonsense caps", () => {
    const a = new Routines(() => new Date());
    expect(a.create("pip", "x", { kind: "every", minutes: 5 }, { costCapUsd: 0 }).ok).toBe(false);
    expect(a.create("pip", "x", { kind: "every", minutes: 5 }, { maxRunsPerDay: 0 }).ok).toBe(false);
    expect(a.create("pip", "x", { kind: "every", minutes: 5 }, { maxRunsPerDay: 1.5 }).ok).toBe(false);
  });
});

test("onRemove fires for every way a routine goes away", () => {
  const rs = mk(); const gone: string[] = []; rs.onRemove = (id) => gone.push(id);
  const a = rs.create("b1", "x", { kind: "daily", at: "07:00" } as any);
  const b = rs.create("b2", "y", { kind: "daily", at: "07:00" } as any);
  if (!a.ok || !b.ok) throw new Error("add failed");
  rs.remove(a.value.id); rs.removeFor("b2");
  expect(gone).toEqual([a.value.id, b.value.id]);
});
