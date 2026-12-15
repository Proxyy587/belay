import { expect, test } from "bun:test";
import { defaultShell, hasDotDot, lastSegment, relativeTo, shellArgv } from "./pathutil";

test("dot-dot and last segment are found in both separator styles", () => {
  expect(hasDotDot("a/../b")).toBe(true);
  expect(hasDotDot("a\\..\\b")).toBe(true);
  expect(hasDotDot("a/..b/c")).toBe(false);
  expect(lastSegment("C:\\Users\\me\\proj\\")).toBe("proj");
  expect(lastSegment("/Users/me/proj")).toBe("proj");
});

test("relativeTo shortens paths inside the root, in either style, and leaves others alone", () => {
  expect(relativeTo("/w", "/w/src/a.ts")).toBe("src/a.ts");
  expect(relativeTo("/w/", "/w/src/a.ts")).toBe("src/a.ts");
  expect(relativeTo("/w", "/w2/a.ts")).toBe("/w2/a.ts");
  expect(relativeTo("C:\\Work\\p", "c:\\work\\p\\src\\a.ts")).toBe("src/a.ts");
  expect(relativeTo("C:\\Work\\p", "D:\\x\\a.ts")).toBe("D:\\x\\a.ts");
  expect(relativeTo("", "x")).toBe("x");
});

test("the default shell is the user's, else one the OS has, and the argv never needs a second shell", () => {
  expect(defaultShell({ SHELL: "/usr/bin/fish" }, "linux")).toBe("/usr/bin/fish");
  expect(defaultShell({}, "linux")).toBe("/bin/sh");
  expect(defaultShell({}, "darwin")).toBe("/bin/zsh");
  expect(defaultShell({ COMSPEC: "C:\\Windows\\System32\\cmd.exe" }, "win32")).toBe("C:\\Windows\\System32\\cmd.exe");
  expect(defaultShell({}, "win32")).toBe("powershell.exe");
  expect(shellArgv("/bin/zsh", "ls -la", "darwin")).toEqual(["/bin/zsh", "-lc", "ls -la"]);
  expect(shellArgv("powershell.exe", "dir", "win32")).toEqual(["powershell.exe", "-NoProfile", "-Command", "dir"]);
  expect(shellArgv("cmd.exe", "dir", "win32")).toEqual(["cmd.exe", "/d", "/s", "/c", "dir"]);
});
