import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolSelections, offered, clean } from "./selection";

describe("tool selection", () => {
  test("only-allow offers just the list, and an empty list offers nothing", () => {
    expect(offered({ only: true, allow: ["web_search", "read_*"], exclude: [] }, "web_search")).toBe(true);
    expect(offered({ only: true, allow: ["web_search", "read_*"], exclude: [] }, "read_report")).toBe(true);
    expect(offered({ only: true, allow: ["web_search"], exclude: [] }, "web_fetch")).toBe(false);
    expect(offered({ only: true, allow: [], exclude: [] }, "web_search")).toBe(false);
  });
  test("exclude wins, and without only everything else stays", () => {
    expect(offered({ only: false, allow: [], exclude: ["browser_*"] }, "browser_open")).toBe(false);
    expect(offered({ only: false, allow: [], exclude: ["browser_*"] }, "web_search")).toBe(true);
    expect(offered({ only: true, allow: ["web_*"], exclude: ["web_fetch"] }, "web_fetch")).toBe(false);
  });
  test("selectors are cleaned and junk is refused", () => {
    expect(clean([" a ", "a", "", "b*"])).toEqual(["a", "b*"]);
    expect(clean(["a b"])).toBeNull();
    expect(clean(["x;rm"])).toBeNull();
    expect(clean("nope")).toBeNull();
  });
  test("is kept per buddy in a private file, and a plain selection is not stored", () => {
    const file = join(mkdtempSync(join(tmpdir(), "sel-")), "s.json");
    const s = new ToolSelections(file);
    s.set("b1", { only: true, allow: ["web_search"], exclude: [] });
    expect(new ToolSelections(file).get("b1").allow).toEqual(["web_search"]);
    expect(new ToolSelections(file).get("b2").only).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    s.set("b1", { only: false, allow: [], exclude: [] });
    expect(new ToolSelections(file).get("b1")).toEqual({ only: false, allow: [], exclude: [] });
    expect(s.set("b1", { only: true, allow: ["bad name"], exclude: [] })).toBeNull();
  });
});
