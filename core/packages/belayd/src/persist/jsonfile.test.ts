import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJson, writeJson } from "./jsonfile";

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "belay-json-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

test("writeJson writes through a temp file and leaves no .tmp behind", () => {
  const d = tmp(); const f = join(d, "a.json");
  writeJson(f, { x: 1 });
  expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ x: 1 });
  expect(readdirSync(d).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test.skipIf(process.platform === "win32")("the file is private to you (0600)", () => {
  const d = tmp(); const f = join(d, "a.json");
  writeJson(f, [1]);
  expect(statSync(f).mode & 0o777).toBe(0o600);
});

test("a missing file reads as nothing", () => {
  expect(readJson(join(tmp(), "none.json"))).toBeNull();
});

test("a broken file is moved aside with a warning, not read and not deleted", () => {
  const d = tmp(); const f = join(d, "a.json");
  writeFileSync(f, "{ not json");
  const warned: string[] = [];
  expect(readJson(f, (m) => warned.push(m))).toBeNull();
  expect(existsSync(f)).toBe(false);
  const aside = readdirSync(d).filter((n) => n.startsWith("a.json.broken-"));
  expect(aside.length).toBe(1);
  expect(readFileSync(join(d, aside[0]!), "utf8")).toBe("{ not json");
  expect(warned.length).toBe(1);
});

test("a good file reads back", () => {
  const d = tmp(); const f = join(d, "a.json");
  writeJson(f, { ok: true });
  expect(readJson(f)).toEqual({ value: { ok: true } });
});
