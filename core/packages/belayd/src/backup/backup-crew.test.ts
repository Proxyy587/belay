import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collect, exportBackup, openBackup, restoreBackup } from "./backup";
import { Registry } from "../crew/registry";
import { Routines } from "../crew/routines";
import { loadTasks, saveTasks } from "../tasks/store";
import * as M from "../tasks/machine";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-bk-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const PW = "a-long-enough-password";

test("buddies, routines and tasks are in the backup and come back after a restore", () => {
  const a = tmp();
  const reg = new Registry(join(a, "crew.json"));
  reg.create("you", { name: "pip", sprite: "sprout", job: "plans" } as never);
  new Routines(undefined, join(a, "routines.json")).create("pip", "plan my day", { kind: "every", minutes: 60 });
  const w: M.World = { engineReady: true, tradingEnabled: false, now: new Date() };
  const t = M.create("pip", "tidy notes", undefined, w);
  saveTasks(join(a, "tasks.json"), new Map([[t.id, t]]));
  expect(collect(a)).toEqual(["crew.json", "routines.json", "tasks.json"]);

  const out = exportBackup(a, PW);
  if (!out.ok) throw new Error(out.why);
  const files = openBackup(out.value.bytes, PW);
  if (!files.ok) throw new Error(files.why);
  const b = tmp();
  restoreBackup(b, files.value);
  expect(new Registry(join(b, "crew.json")).get("pip")).toBeDefined();
  expect(new Routines(undefined, join(b, "routines.json")).all.map((r) => r.goal)).toEqual(["plan my day"]);
  expect([...loadTasks(join(b, "tasks.json")).keys()]).toEqual([t.id]);
});

test("an older backup without routines or tasks still restores, and leaves the new files alone", () => {
  const a = tmp();
  writeFileSync(join(a, "crew.json"), "[]");
  const out = exportBackup(a, PW);
  if (!out.ok) throw new Error(out.why);
  const files = openBackup(out.value.bytes, PW);
  if (!files.ok) throw new Error(files.why);
  const b = tmp();
  writeFileSync(join(b, "routines.json"), '{"n":1,"routines":[]}');
  restoreBackup(b, files.value);
  expect(readFileSync(join(b, "routines.json"), "utf8")).toBe('{"n":1,"routines":[]}');
});
