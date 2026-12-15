// Which checks a folder has, from file names and package.json script names only. Nothing is guessed and nothing runs here: each check is
// one of a fixed set of commands built from what the project itself declares, as an argv array (never a shell line).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { CheckKind } from "@belay/protocol";
import { localBin } from "../platform/fsutil";

export interface CheckDef {
  /** Stable across runs: `<dir>:<kind>` ("" dir = root, so `:test`). */
  id: string;
  kind: CheckKind;
  name: string;
  argv: string[];
  /** Absolute folder it runs in. */
  cwd: string;
  /** Relative to the workspace root, "" for the root itself. */
  dir: string;
}

const has = (d: string, f: string) => existsSync(join(d, f));
const SKIP = new Set(["node_modules", "dist", "build", "target", "vendor", "coverage", "refs", "third_party", "__pycache__"]);
const CONTAINERS = new Set(["apps", "packages", "crates", "services", "libs", "cmd"]);
/** The most checks one workspace shows: more than this is a monorepo the user should narrow down. */
export const MAX_CHECKS = 12;

function readJson(p: string): Record<string, unknown> | null {
  try { const j = JSON.parse(readFileSync(p, "utf8")); return j && typeof j === "object" ? (j as Record<string, unknown>) : null; } catch { return null; }
}
const fileText = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };

/** The package manager from the lockfile (what the project already uses), and how it runs a script. */
function runner(d: string): { run: (script: string) => string[]; test: string[] | null } {
  const bun = has(d, "bun.lock") || has(d, "bun.lockb"), pnpm = has(d, "pnpm-lock.yaml"), yarn = has(d, "yarn.lock");
  if (bun) return { run: (s) => ["bun", "run", s], test: null };
  if (pnpm) return { run: (s) => ["pnpm", "run", s], test: null };
  if (yarn) return { run: (s) => ["yarn", "run", s], test: null };
  return { run: (s) => ["npm", "run", s], test: null };
}

const SCRIPT_NAMES: Record<"typecheck" | "lint" | "test" | "build", string[]> = {
  typecheck: ["typecheck", "type-check", "check-types", "tsc", "types"],
  lint: ["lint", "eslint"],
  test: ["test", "test:unit", "tests"],
  build: [],
};

function nodeChecks(d: string): Omit<CheckDef, "id" | "cwd" | "dir">[] {
  const pkg = readJson(join(d, "package.json"));
  if (!pkg) return [];
  const scripts = (pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {}) as Record<string, unknown>;
  const r = runner(d);
  const out: Omit<CheckDef, "id" | "cwd" | "dir">[] = [];
  const pick = (names: string[]) => names.find((n) => typeof scripts[n] === "string" && scripts[n]);
  const ts = pick(SCRIPT_NAMES.typecheck);
  if (ts) out.push({ kind: "typecheck", name: "Typecheck", argv: r.run(ts) });
  else if (has(d, "tsconfig.json")) { const tsc = localBin(d, "tsc"); if (tsc) out.push({ kind: "typecheck", name: "Typecheck", argv: [tsc, "--noEmit"] }); }
  const lint = pick(SCRIPT_NAMES.lint);
  if (lint) out.push({ kind: "lint", name: "Lint", argv: r.run(lint) });
  const test = pick(SCRIPT_NAMES.test);
  // npm's placeholder script ("no test specified") is not a test.
  if (test && !/no test specified/.test(String(scripts[test]))) out.push({ kind: "test", name: "Tests", argv: r.run(test) });
  return out;
}

function otherChecks(d: string): Omit<CheckDef, "id" | "cwd" | "dir">[] {
  const out: Omit<CheckDef, "id" | "cwd" | "dir">[] = [];
  if (has(d, "Cargo.toml")) {
    out.push({ kind: "typecheck", name: "Cargo check", argv: ["cargo", "check", "--color", "never"] });
    out.push({ kind: "test", name: "Cargo test", argv: ["cargo", "test", "--color", "never"] });
  }
  if (has(d, "Package.swift")) {
    out.push({ kind: "build", name: "Swift build", argv: ["swift", "build"] });
    if (has(d, "Tests") || has(d, "tests")) out.push({ kind: "test", name: "Swift test", argv: ["swift", "test"] });
  }
  if (has(d, "go.mod")) {
    out.push({ kind: "typecheck", name: "Go vet", argv: ["go", "vet", "./..."] });
    out.push({ kind: "test", name: "Go test", argv: ["go", "test", "./..."] });
  }
  const pyproject = fileText(join(d, "pyproject.toml"));
  if (has(d, "pyproject.toml") || has(d, "pytest.ini") || has(d, "setup.cfg") || has(d, "tox.ini")) {
    if (has(d, "ruff.toml") || has(d, ".ruff.toml") || /\[tool\.ruff/.test(pyproject)) out.push({ kind: "lint", name: "Ruff", argv: ["ruff", "check", "--output-format", "concise"] });
    if (has(d, "mypy.ini") || /\[tool\.mypy/.test(pyproject)) out.push({ kind: "typecheck", name: "Mypy", argv: ["mypy", "."] });
    if (has(d, "pytest.ini") || /\[tool\.pytest/.test(pyproject) || has(d, "tests") || has(d, "conftest.py")) out.push({ kind: "test", name: "Pytest", argv: ["python3", "-m", "pytest", "-q", "--no-header"] });
  }
  return out;
}

/** Folders to look in: the root, its direct children, and the children of `apps/`, `packages/` and the like. */
function candidates(root: string): string[] {
  const list = (d: string) => { try { return readdirSync(d).filter((n) => !n.startsWith(".") && !SKIP.has(n)).filter((n) => { try { return statSync(join(d, n)).isDirectory(); } catch { return false; } }).sort(); } catch { return []; } };
  const out = [root];
  for (const n of list(root)) {
    const d = join(root, n);
    if (CONTAINERS.has(n)) for (const m of list(d)) out.push(join(d, m));
    else out.push(d);
  }
  return out;
}

export function detectChecks(root: string): CheckDef[] {
  const defs: CheckDef[] = [];
  for (const d of candidates(root)) {
    if (defs.length >= MAX_CHECKS) break;
    const rel = relative(root, d).split(sep).join("/");
    const found = [...nodeChecks(d), ...otherChecks(d)];
    // Two checks of one kind in a folder (a Cargo and a Node project side by side) keep their own ids.
    const used = new Set<string>();
    for (const c of found) {
      let id = `${rel}:${c.kind}`;
      for (let n = 2; used.has(id); n++) id = `${rel}:${c.kind}${n}`;
      used.add(id);
      defs.push({ ...c, id, cwd: d, dir: rel, name: rel ? `${rel}: ${c.name}` : c.name });
      if (defs.length >= MAX_CHECKS) break;
    }
  }
  return defs;
}
