import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { binaryNames, extraBinDirs, pathDelimiter, searchDirsFor } from "./binaries";

describe("where CLIs live, per OS", () => {
  test("mac: Homebrew and user folders, ':' separator, bare names", () => {
    expect(extraBinDirs("darwin", "/Users/u", {})).toContain("/opt/homebrew/bin");
    expect(pathDelimiter("darwin")).toBe(":");
    expect(binaryNames("darwin", "claude")).toEqual(["claude"]);
  });
  test("linux: user and /usr/local folders, no Homebrew-only guess", () => {
    const d = extraBinDirs("linux", "/home/u", {});
    expect(d).toContain(join("/home/u", ".local/bin"));
    expect(d).toContain("/usr/local/bin");
    expect(binaryNames("linux", "codex")).toEqual(["codex"]);
  });
  test("windows: npm and bun folders, ';' separator, .exe/.cmd/.bat names", () => {
    const d = extraBinDirs("win32", "C:\\Users\\u", { APPDATA: "C:\\Users\\u\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" });
    expect(d.some((x) => x.includes("npm"))).toBe(true);
    expect(d.some((x) => x.includes(".bun"))).toBe(true);
    expect(pathDelimiter("win32")).toBe(";");
    expect(binaryNames("win32", "claude")).toEqual(["claude.exe", "claude.cmd", "claude.bat", "claude"]);
  });
  test("PATH comes first, split on the OS delimiter, no repeats", () => {
    expect(searchDirsFor("linux", { PATH: "/a:/b:/a" }, "/home/u").slice(0, 2)).toEqual(["/a", "/b"]);
    expect(searchDirsFor("win32", { PATH: "C:\\x;C:\\y" }, "C:\\Users\\u").slice(0, 2)).toEqual(["C:\\x", "C:\\y"]);
    const all = searchDirsFor("darwin", { PATH: "/usr/bin" }, "/Users/u");
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("no OS-specific folders outside platform/", () => {
  const src = join(import.meta.dir, "..");
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? (n === "platform" || n === "node_modules" ? [] : walk(p)) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
  });
  test("engines/, agents/, connectors/, workspaces/ never spell out /opt/homebrew", () => {
    const bad = walk(src).filter((f) => readFileSync(f, "utf8").includes("/opt/homebrew"));
    expect(bad).toEqual([]);
  });
});
