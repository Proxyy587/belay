import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseOutput, stripAnsi, tailOf } from "./parse";

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "belay-parse-")));
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });
  for (const f of ["src/a.ts", "src/b.ts", "src/main.rs", "src/App.swift", "tests/b.test.ts", "tests/a.test.ts", "tests/test_x.py", "src/main.go"]) writeFileSync(join(root, f), "x\n".repeat(50));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("bun test: a failing test links to the stack frame in the test file", () => {
  const out = `a.test.ts:
1 | import { test, expect } from "bun:test";
2 | test("adds", () => { expect(1+1).toBe(3); });
                                     ^
error: expect(received).toBe(expected)

Expected: 3
Received: 2

      at <anonymous> (${root}/tests/a.test.ts:2:34)
(fail) adds [0.64ms]
`;
  const { failures } = parseOutput(out, root, root);
  expect(failures).toHaveLength(1);
  const f = failures[0]!;
  expect(f.kind).toBe("test");
  expect(f.title).toBe("adds");
  expect(f.file).toBe("tests/a.test.ts");
  expect(f.line).toBe(2);
  expect(f.col).toBe(34);
  expect(f.message).toContain("Expected: 3");
  expect(f.stack[0]).toContain("a.test.ts:2:34");
});

test("bun test: an unhandled error between tests is its own group with its stack", () => {
  const out = `b.test.ts:

# Unhandled error between tests
-------------------------------
1 | import { test } from "bun:test";
2 | throw new Error("top-level boom");
              ^
error: top-level boom
      at ${root}/tests/b.test.ts:2:11
      at ${root}/node_modules/foo/index.js:1:1
-------------------------------


 1 pass
`;
  const { failures } = parseOutput(out, root, root);
  expect(failures).toHaveLength(1);
  expect(failures[0]!.kind).toBe("unhandled");
  expect(failures[0]!.title).toBe("Unhandled error between tests: top-level boom");
  expect(failures[0]!.file).toBe("tests/b.test.ts");
  expect(failures[0]!.line).toBe(2);
  expect(failures[0]!.stack).toHaveLength(1); // the node_modules frame is dropped
});

test("bun test: an error after the unhandled section is an ordinary failure again", () => {
  const out = `# Unhandled error between tests
-------------------------------
error: one
      at ${root}/tests/b.test.ts:2:11
-------------------------------
error: two
      at ${root}/tests/a.test.ts:5:1
(fail) later
`;
  const k = parseOutput(out, root, root).failures.map((f) => f.kind);
  expect(k).toEqual(["unhandled", "test"]);
});

test("tsc, plain and pretty", () => {
  const out = `src/a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.
  The expected type comes from here.
src/b.ts:3:9 - error TS2304: Cannot find name 'x'.
src/gone.ts(1,1): error TS1000: not a file here
`;
  const { failures } = parseOutput(out, root, root);
  expect(failures.map((f) => [f.file, f.line, f.col])).toEqual([["src/a.ts", 12, 5], ["src/b.ts", 3, 9], [undefined, undefined, undefined]]);
  expect(failures[0]!.message).toContain("The expected type");
  expect(failures[0]!.title.startsWith("TS2322")).toBe(true);
});

test("eslint stylish keeps errors, ignores warnings", () => {
  const out = `${root}/src/a.ts
  4:7   error    'x' is assigned a value but never used  @typescript-eslint/no-unused-vars
  9:1   warning  Unexpected console statement            no-console

✖ 2 problems (1 error, 1 warning)
`;
  const { failures } = parseOutput(out, root, root);
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({ file: "src/a.ts", line: 4, col: 7 });
  expect(failures[0]!.title).toContain("no-unused-vars");
});

test("cargo, swift, go and pytest", () => {
  const cargo = parseOutput(`error[E0308]: mismatched types\n  --> src/main.rs:3:5\n   |\nerror: could not compile \`x\`\n`, root, root).failures;
  expect(cargo).toHaveLength(1);
  expect(cargo[0]).toMatchObject({ file: "src/main.rs", line: 3, col: 5, title: "mismatched types" });
  const swift = parseOutput(`${root}/src/App.swift:12:5: error: cannot find 'foo' in scope\n${root}/src/App.swift:20:1: warning: unused\n`, root, root).failures;
  expect(swift).toHaveLength(1);
  expect(swift[0]).toMatchObject({ file: "src/App.swift", line: 12, col: 5, message: "cannot find 'foo' in scope" });
  const go = parseOutput(`./src/main.go:7:2: undefined: bar\n`, root, root).failures;
  expect(go[0]).toMatchObject({ file: "src/main.go", line: 7 });
  const py = parseOutput(`FAILED tests/test_x.py::test_a - AssertionError: boom\n`, root, root).failures;
  expect(py[0]).toMatchObject({ kind: "test", file: "tests/test_x.py", title: "test_a", message: "AssertionError: boom" });
});

test("jest and vitest blocks", () => {
  const out = `  ● math › adds

    expect(received).toBe(expected)

    Expected: 3

      at Object.<anonymous> (${root}/tests/a.test.ts:6:19)
      at node_modules/jest/run.js:1:1

Tests:       1 failed, 1 total
`;
  const { failures } = parseOutput(out, root, root);
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({ kind: "test", title: "math › adds", file: "tests/a.test.ts", line: 6 });
  expect(failures[0]!.message).toContain("Expected: 3");
});

test("colour codes are removed, paths outside the workspace never link, and the list is capped", () => {
  expect(stripAnsi("\x1b[31mred\x1b[0m")).toBe("red");
  expect(parseOutput(`/etc/passwd:1:1: error: nope\n`, root, root).failures).toHaveLength(0);
  const many = Array.from({ length: 80 }, (_, i) => `src/a.ts(${i + 1},1): error TS1: e${i}`).join("\n");
  const r = parseOutput(many, root, root);
  expect(r.failures).toHaveLength(60);
  expect(r.more).toBe(20);
  expect(tailOf("a\nb\nc", 2)).toBe("b\nc");
});

test("a path relative to a sub-folder is made relative to the workspace", () => {
  mkdirSync(join(root, "core"), { recursive: true });
  writeFileSync(join(root, "core/z.ts"), "x\n".repeat(5));
  const { failures } = parseOutput(`z.ts(2,1): error TS1: nope\n`, root, join(root, "core"));
  expect(failures[0]!.file).toBe("core/z.ts");
});
