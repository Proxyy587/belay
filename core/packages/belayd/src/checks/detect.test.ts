import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { detectChecks } from "./detect";

const dirs: string[] = [];
const proj = (files: Record<string, string>) => {
  const d = mkdtempSync(join(tmpdir(), "belay-detect-"));
  dirs.push(d);
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), text); }
  return d;
};
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const pkg = (scripts: Record<string, string>) => JSON.stringify({ name: "x", scripts });

test("package.json scripts become checks, run by the lockfile's manager", () => {
  const d = proj({ "package.json": pkg({ typecheck: "tsc", lint: "eslint .", test: "vitest run", build: "x" }), "pnpm-lock.yaml": "" });
  const c = detectChecks(d);
  expect(c.map((x) => [x.id, x.kind, x.argv.join(" ")])).toEqual([[":typecheck", "typecheck", "pnpm run typecheck"], [":lint", "lint", "pnpm run lint"], [":test", "test", "pnpm run test"]]);
  expect(c[0]!.name).toBe("Typecheck");
});

test("bun, yarn and npm", () => {
  expect(detectChecks(proj({ "package.json": pkg({ test: "bun test" }), "bun.lock": "" }))[0]!.argv).toEqual(["bun", "run", "test"]);
  expect(detectChecks(proj({ "package.json": pkg({ test: "jest" }), "yarn.lock": "" }))[0]!.argv).toEqual(["yarn", "run", "test"]);
  expect(detectChecks(proj({ "package.json": pkg({ test: "jest" }) }))[0]!.argv).toEqual(["npm", "run", "test"]);
});

test("npm's placeholder test script is not a test, and a project with nothing declared has no checks", () => {
  expect(detectChecks(proj({ "package.json": pkg({ test: 'echo "Error: no test specified" && exit 1' }) }))).toEqual([]);
  expect(detectChecks(proj({ "README.md": "hi" }))).toEqual([]);
});

test("a local tsc is used when there is a tsconfig and no typecheck script, never downloaded", () => {
  const without = proj({ "package.json": pkg({}), "tsconfig.json": "{}" });
  expect(detectChecks(without)).toEqual([]);
  const withBin = proj({ "package.json": pkg({}), "tsconfig.json": "{}", "node_modules/.bin/tsc": "", "node_modules/.bin/tsc.cmd": "" });
  const c = detectChecks(withBin);
  expect(c).toHaveLength(1);
  expect(c[0]!.argv.slice(1)).toEqual(["--noEmit"]);
});

test("cargo, swift, go and python", () => {
  const c = detectChecks(proj({
    "Cargo.toml": "", "Package.swift": "", "Tests/x.swift": "", "go.mod": "",
    "pyproject.toml": "[tool.ruff]\n[tool.mypy]\n[tool.pytest.ini_options]\n",
  }));
  const cmds = c.map((x) => x.argv.slice(0, 2).join(" "));
  expect(cmds).toEqual(["cargo check", "cargo test", "swift build", "swift test", "go vet", "go test", "ruff check", "mypy .", "python3 -m"]);
  expect(new Set(c.map((x) => x.id)).size).toBe(c.length);
});

test("sub-folders and apps/* are found, named by folder, and run in their own folder", () => {
  const d = proj({ "core/package.json": pkg({ test: "bun test" }), "apps/mac/Package.swift": "", "apps/web/package.json": pkg({ lint: "next lint" }), "node_modules/x/package.json": pkg({ test: "no" }), ".hidden/package.json": pkg({ test: "no" }) });
  const c = detectChecks(d);
  expect(c.map((x) => x.id).sort()).toEqual(["apps/mac:build", "apps/web:lint", "core:test"]);
  expect(c.find((x) => x.id === "core:test")!.cwd).toBe(join(d, "core"));
  expect(c.find((x) => x.id === "core:test")!.name).toBe("core: Tests");
});

test("no more than twelve checks", () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 9; i++) files[`pkg${i}/package.json`] = pkg({ lint: "x", test: "y" });
  expect(detectChecks(proj(files))).toHaveLength(12);
});
