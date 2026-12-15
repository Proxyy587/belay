import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ScopeLog, scopeBreach } from "./scope";

// Under the repo's own folder, not the OS temp dir (which is deliberately never an alarm).
let base = "", wt = "", main = "";
const env = { HOME: "" };
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(process.cwd(), ".scope-test-")));
  wt = join(base, "worktree"); main = join(base, "main");
  mkdirSync(join(wt, "src"), { recursive: true }); mkdirSync(join(main, "src"), { recursive: true });
  writeFileSync(join(main, "secret.txt"), "x"); writeFileSync(join(wt, "src/a.ts"), "x");
  env.HOME = base;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test("file tools inside the worktree are quiet; outside is an alarm with the access kind", () => {
  expect(scopeBreach("Read", { file_path: join(wt, "src/a.ts") }, wt, env)).toBeNull();
  expect(scopeBreach("Read", { file_path: "src/a.ts" }, wt, env)).toBeNull();
  expect(scopeBreach("Edit", { file_path: join(wt, "src/new.ts") }, wt, env)).toBeNull();
  expect(scopeBreach("Read", { file_path: join(main, "secret.txt") }, wt, env)).toEqual({ access: "read", path: join(main, "secret.txt") });
  expect(scopeBreach("Write", { file_path: join(main, "src/x.ts") }, wt, env)).toEqual({ access: "write", path: join(main, "src/x.ts") });
  expect(scopeBreach("Edit", { file_path: "../main/src/x.ts" }, wt, env)?.access).toBe("write");
  expect(scopeBreach("Grep", { pattern: "x", path: main }, wt, env)?.access).toBe("read");
});

test("a symlink out of the worktree does not hide a breach", () => {
  const { symlinkSync } = require("node:fs") as typeof import("node:fs");
  symlinkSync(main, join(wt, "link"));
  expect(scopeBreach("Read", { file_path: join(wt, "link/secret.txt") }, wt, env)?.access).toBe("read");
});

test("shell commands: reads and writes outside, redirects, ~ and .. ; quiet inside and for system programs", () => {
  expect(scopeBreach("Bash", { command: "ls src && cat src/a.ts" }, wt, env)).toBeNull();
  expect(scopeBreach("Bash", { command: `cat ${join(wt, "src/a.ts")}` }, wt, env)).toBeNull();
  expect(scopeBreach("Bash", { command: `cat ${join(main, "secret.txt")}` }, wt, env)).toEqual({ access: "read", path: join(main, "secret.txt") });
  expect(scopeBreach("Bash", { command: "cat ../main/secret.txt" }, wt, env)?.access).toBe("read");
  expect(scopeBreach("Bash", { command: "cat ~/main/secret.txt" }, wt, env)?.path).toBe(join(base, "main/secret.txt"));
  expect(scopeBreach("Bash", { command: `echo hi > ${join(main, "src/out.txt")}` }, wt, env)).toEqual({ access: "write", path: join(main, "src/out.txt") });
  expect(scopeBreach("Bash", { command: `cp src/a.ts ${join(main, "src/a.ts")}` }, wt, env)?.access).toBe("write");
  expect(scopeBreach("Bash", { command: "cat /usr/share/dict/words > /dev/null" }, wt, env)).toBeNull();
  expect(scopeBreach("Bash", { command: "/usr/bin/env bun test" }, wt, env)).toBeNull();
  expect(scopeBreach("Bash", { command: "echo $(pwd)/x && cat $FOO/y" }, wt, env)).toBeNull(); // cannot tell: not an alarm
  expect(scopeBreach("Bash", { command: "curl https://example.com/x" }, wt, env)).toBeNull();
  expect(scopeBreach("Bash", { command: "sed 's/a/b/' src/a.ts" }, wt, env)).toBeNull();
});

test("a path that does not exist is not read, and the OS temp folder is not an alarm", () => {
  expect(scopeBreach("Bash", { command: `cat ${join(main, "nothing-here")}` }, wt, env)).toBeNull();
  expect(scopeBreach("Write", { file_path: join(require("node:os").tmpdir(), "scratch.txt") }, wt, env)).toBeNull();
});

test("the log keeps the newest alarms, collapses an immediate repeat and counts per workspace", () => {
  let t = 0;
  const log = new ScopeLog(3, () => ++t);
  expect(log.add("ws-a", { access: "read", path: "/x/1" }, "Read")).not.toBeNull();
  expect(log.add("ws-a", { access: "read", path: "/x/1" }, "Read")).toBeNull();
  for (const n of [2, 3, 4]) log.add("ws-a", { access: "write", path: `/x/${n}` }, "Edit");
  expect(log.list("ws-a").map((a) => a.path)).toEqual(["/x/2", "/x/3", "/x/4"]);
  expect(log.count("ws-b")).toBe(0);
  log.forget("ws-a");
  expect(log.count("ws-a")).toBe(0);
});
