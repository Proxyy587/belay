import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Task } from "@belay/protocol";
import * as M from "./machine";
import { loadTasks, saveTasks } from "./store";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-tasks-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const w: M.World = { engineReady: true, tradingEnabled: false, now: new Date("2026-12-14T10:00:00Z") };

test("tasks come back after a restart, with their steps and status", () => {
  const f = join(tmp(), "tasks.json");
  const t = M.plan(M.create("pip", "tidy my notes", undefined, w), [{ id: "s1", label: "list notes", kind: "observe" }], w);
  saveTasks(f, new Map([[t.id, t]]));
  const back = loadTasks(f);
  expect([...back.values()]).toEqual([t]);
});

test("an entry that no longer fits the schema is dropped, the rest are kept", () => {
  const d = tmp(); const f = join(d, "tasks.json");
  const good = M.create("pip", "ok goal", undefined, w);
  writeFileSync(f, JSON.stringify([good, { id: "bad" }]));
  expect([...loadTasks(f).keys()]).toEqual([good.id]);
});

test("a broken file is moved aside, not crashed on", () => {
  const d = tmp(); const f = join(d, "tasks.json");
  writeFileSync(f, "nope");
  expect(loadTasks(f).size).toBe(0);
  expect(readdirSync(d).some((n) => n.startsWith("tasks.json.broken-"))).toBe(true);
});

test("new task ids continue after the loaded ones, never repeat", () => {
  const f = join(tmp(), "tasks.json");
  const t: Task = { ...M.create("pip", "a goal", undefined, w), id: "t57" };
  saveTasks(f, new Map([[t.id, t]]));
  M.resumeCounter(loadTasks(f).values());
  expect(M.create("pip", "next goal", undefined, w).id).toBe("t58");
});

test("a task that was running when belayd stopped comes back stopped, not running forever", () => {
  const f = join(tmp(), "tasks.json");
  const t = M.approvePlan(M.plan(M.create("pip", "tidy my notes", undefined, w), [{ id: "s1", label: "list notes", kind: "observe" }], w), w);
  expect(t.status).toBe("running");
  saveTasks(f, new Map([[t.id, t]]));
  const back = [...loadTasks(f).values()][0]!;
  expect(back.status).toBe("stopped");
  expect(back.note).toContain("restart");
  expect(back.steps.some((s) => s.status === "doing")).toBe(false);
});
