import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Recipe } from "@belay/protocol";
import { gitRun } from "../workspaces/git";
import { deleteRecipe, findingKey, loadRecipes, review, runRecipe, saveRecipe } from "./recipes";

let repo = "";
const git = (...a: string[]) => gitRun(a, repo);
beforeEach(async () => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "belay-recipes-")));
  await git("init", "-q"); await git("config", "user.email", "t@t"); await git("config", "user.name", "t");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\n// TODO fix this\nconsole.log(a);\n");
  writeFileSync(join(repo, "src/b.ts"), "// TODO(me): later\nconsole.log('b');\n");
  writeFileSync(join(repo, "README.md"), "TODO docs\n");
  await git("add", "."); await git("commit", "-qm", "init");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));
const todo: Recipe = { id: "todo", name: "TODOs without an owner", kind: "grep", pattern: "TODO[^(]", globs: ["src/**"], fix: "Resolve or remove it.", check: undefined };

test("save, list and delete live in .belay/recipes.json; a bad pattern or a missing field is refused", () => {
  expect(saveRecipe(repo, { ...todo, pattern: "(" }).ok).toBe(false);
  expect(saveRecipe(repo, { ...todo, pattern: "" }).ok).toBe(false);
  expect(saveRecipe(repo, { ...todo, globs: ["--output=/tmp/x"] }).ok).toBe(false);
  expect(saveRecipe(repo, { ...todo, kind: "check" }).ok).toBe(false);
  expect(saveRecipe(repo, todo).ok).toBe(true);
  expect(existsSync(join(repo, ".belay/recipes.json"))).toBe(true);
  expect(loadRecipes(repo).map((r) => r.id)).toEqual(["todo"]);
  saveRecipe(repo, { ...todo, name: "renamed" });
  expect(loadRecipes(repo)).toHaveLength(1);
  expect(loadRecipes(repo)[0]!.name).toBe("renamed");
  expect(deleteRecipe(repo, "todo")).toEqual([]);
});

test("a hand-edited file with a broken recipe loses only that recipe", () => {
  mkdirSync(join(repo, ".belay"), { recursive: true });
  writeFileSync(join(repo, ".belay/recipes.json"), JSON.stringify({ recipes: [todo, { id: "Bad Id", name: 1 }, "x"] }));
  expect(loadRecipes(repo).map((r) => r.id)).toEqual(["todo"]);
  writeFileSync(join(repo, ".belay/recipes.json"), "not json");
  expect(loadRecipes(repo)).toEqual([]);
});

test("a grep recipe lists findings in the filtered files, including a new untracked file", async () => {
  writeFileSync(join(repo, "src/new.ts"), "// TODO untracked\n");
  const r = await runRecipe(repo, repo, todo, { git: gitRun });
  expect(r.ok).toBe(true);
  const f = r.ok ? r.value.findings : [];
  expect(f.map((x) => `${x.file}:${x.line}`).sort()).toEqual(["src/a.ts:2", "src/new.ts:1"]);
  expect(f.every((x) => x.decision === "pending")).toBe(true);
  expect(f.find((x) => x.file === "src/a.ts")!.text).toBe("// TODO fix this");
});

test("no match is an empty list, and a pattern git rejects is a plain refusal", async () => {
  const none = await runRecipe(repo, repo, { ...todo, pattern: "NOPE_NOT_HERE" }, { git: gitRun });
  expect(none).toEqual({ ok: true, value: { findings: [], truncated: false } });
  const bad = await runRecipe(repo, repo, { ...todo, pattern: "a{2,1}" }, { git: gitRun });
  expect(bad.ok).toBe(false);
});

test("accept and dismiss are remembered across runs, survive the line moving, and live in their own file", async () => {
  saveRecipe(repo, todo);
  const first = await runRecipe(repo, repo, todo, { git: gitRun });
  const a = first.ok ? first.value.findings[0]! : (null as never);
  review(repo, "todo", a.key, "dismiss");
  writeFileSync(join(repo, "src/a.ts"), "// padding\n// padding\nexport const a = 1;\n// TODO fix this\nconsole.log(a);\n");
  const second = await runRecipe(repo, repo, todo, { git: gitRun });
  const moved = second.ok ? second.value.findings.find((x) => x.key === a.key)! : (null as never);
  expect(moved.line).toBe(4);
  expect(moved.decision).toBe("dismiss");
  review(repo, "todo", a.key, "accept");
  expect(JSON.parse(readFileSync(join(repo, ".belay/recipe-reviews.json"), "utf8")).reviews.todo[a.key]).toBe("accept");
  review(repo, "todo", a.key, "pending");
  expect(JSON.parse(readFileSync(join(repo, ".belay/recipe-reviews.json"), "utf8")).reviews.todo[a.key]).toBeUndefined();
  expect(findingKey("x", " y ")).toBe(findingKey("x", "y"));
  // Deleting the recipe forgets its decisions.
  review(repo, "todo", a.key, "accept");
  deleteRecipe(repo, "todo");
  expect(JSON.parse(readFileSync(join(repo, ".belay/recipe-reviews.json"), "utf8")).reviews.todo).toBeUndefined();
});

test("a check recipe turns a check's parsed failures into findings (no command comes from the recipe)", async () => {
  writeFileSync(join(repo, "package.json"), JSON.stringify({ scripts: { lint: "x" } }));
  const r: Recipe = { id: "lint", name: "Lint errors", kind: "check", check: "lint", pattern: "", globs: [], fix: "" };
  const exec = async () => ({ code: 1, out: `${repo}/src/a.ts\n  3:1  error  Unexpected console statement  no-console\n`, timedOut: false });
  const res = await runRecipe(repo, repo, r, { git: gitRun, exec });
  expect(res.ok && res.value.findings.map((x) => [x.file, x.line])).toEqual([["src/a.ts", 3]]);
  const none = await runRecipe(repo, repo, { ...r, check: "typecheck" }, { git: gitRun, exec });
  expect(none.ok).toBe(false);
});
