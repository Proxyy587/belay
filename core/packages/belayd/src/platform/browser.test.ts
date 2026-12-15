import { describe, expect, test } from "bun:test";
import { browserOpener, openCommand } from "./browser";

describe("browser opener", () => {
  test("one argv per OS, the address as a single argument", () => {
    const u = "https://auth.example.com/authorize?a=1&b=two words";
    expect(openCommand("darwin", u)).toEqual(["open", "https://auth.example.com/authorize?a=1&b=two%20words"]);
    expect(openCommand("linux", u)![0]).toBe("xdg-open");
    expect(openCommand("win32", u)!.slice(0, 2)).toEqual(["rundll32", "url.dll,FileProtocolHandler"]);
    expect(openCommand("darwin", "tg://resolve?domain=BotFather")).not.toBeNull();
  });
  test("refuses other schemes and junk", () => {
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "ssh://x", "not a url", "https://x\nopen -a Calculator"]) expect(openCommand("darwin", bad)).toBeNull();
  });
  test("runs the command and reports failure without throwing", async () => {
    const seen: string[][] = [];
    expect(await browserOpener("linux", async (a) => { seen.push(a); return { code: 0, stdout: "" }; })("https://x.test/")).toBe(true);
    expect(seen[0]![0]).toBe("xdg-open");
    expect(await browserOpener("linux", async () => ({ code: 3, stdout: "" }))("https://x.test/")).toBe(false);
    expect(await browserOpener("linux", async () => { throw new Error("nope"); })("https://x.test/")).toBe(false);
    expect(await browserOpener("linux", async () => ({ code: 0, stdout: "" }))("file:///x")).toBe(false);
  });
});
