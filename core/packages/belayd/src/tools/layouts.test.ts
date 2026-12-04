import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LayoutStore } from "./layouts";

test("a layout is remembered per workspace and survives a new store", () => {
  const file = join(mkdtempSync(join(tmpdir(), "belay-layouts-")), "l.json");
  const a = new LayoutStore(file);
  expect(a.get("ws-aaaaaa")).toBeNull();
  a.set("ws-aaaaaa", '{"tabs":1}');
  a.set("ws-bbbbbb", '{"tabs":2}');
  const b = new LayoutStore(file);
  expect(b.get("ws-aaaaaa")).toBe('{"tabs":1}');
  expect(b.get("ws-bbbbbb")).toBe('{"tabs":2}');
});

test("a damaged file starts empty instead of failing", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "belay-layouts-")), "l.json");
  await Bun.write(file, "{nope");
  expect(new LayoutStore(file).get("x")).toBeNull();
});
