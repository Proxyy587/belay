// Saved audit recipes (T-47): a named search ("every TODO without an owner", "console.log in src") or a check's findings, kept in the
// project at `.belay/recipes.json` so a team shares them, with your accept/dismiss review kept apart in `.belay/recipe-reviews.json`
// (yours, not the repo's). A recipe never holds a command: `grep` is a `git grep` pattern and `check` names a detected check, so a
// recipe file from a repository cannot make Belay run anything it would not already have run.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { Recipe, type Decision, type RecipeFinding } from "@belay/protocol";
import type { Run } from "../workspaces/git";
import { detectChecks } from "../checks/detect";
import { parseOutput } from "../checks/parse";
import { realExec, type CheckExec } from "../checks/service";

export const RECIPES_FILE = join(".belay", "recipes.json");
export const REVIEWS_FILE = join(".belay", "recipe-reviews.json");
const MAX_FINDINGS = 300;

type Ok<T> = { ok: true; value: T } | { ok: false; why: string };

function readJson(p: string): unknown {
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
}
function writeJson(p: string, v: unknown) {
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(v, null, 2) + "\n", { mode: 0o644 });
  renameSync(tmp, p);
  try { chmodSync(p, 0o644); } catch { /* best effort */ }
}

export function loadRecipes(project: string): Recipe[] {
  const j = readJson(join(project, RECIPES_FILE)) as { recipes?: unknown } | null;
  const list = Array.isArray(j?.recipes) ? j!.recipes : [];
  return list.flatMap((r) => { const p = Recipe.safeParse(r); return p.success ? [p.data] : []; }).slice(0, 40);
}

/** What a saved recipe must satisfy beyond its shape: a pattern git can read, and the right fields for its kind. */
export function validateRecipe(r: Recipe): string | null {
  if (r.kind === "grep") {
    if (!r.pattern.trim()) return "A search recipe needs a pattern.";
    try { new RegExp(r.pattern); } catch { return "That pattern is not a valid regular expression."; }
    if (r.globs.some((g) => g.startsWith("-") || g.includes("\0") || g.startsWith(":("))) return "A path filter cannot start with a dash or use a magic prefix.";
  } else if (!r.check) return "A check recipe needs to say which check (typecheck or lint).";
  return null;
}

export function saveRecipe(project: string, r: Recipe): Ok<Recipe[]> {
  const bad = validateRecipe(r);
  if (bad) return { ok: false, why: bad };
  const all = loadRecipes(project).filter((x) => x.id !== r.id);
  if (all.length >= 40) return { ok: false, why: "That is the most recipes a project can keep (40)." };
  all.push(r);
  writeJson(join(project, RECIPES_FILE), { version: 1, recipes: all });
  return { ok: true, value: all };
}

export function deleteRecipe(project: string, id: string): Recipe[] {
  const all = loadRecipes(project).filter((x) => x.id !== id);
  writeJson(join(project, RECIPES_FILE), { version: 1, recipes: all });
  const rev = loadReviews(project);
  if (rev[id]) { delete rev[id]; writeJson(join(project, REVIEWS_FILE), { version: 1, reviews: rev }); }
  return all;
}

type Reviews = Record<string, Record<string, Decision>>;
function loadReviews(project: string): Reviews {
  const j = readJson(join(project, REVIEWS_FILE)) as { reviews?: Reviews } | null;
  return j?.reviews && typeof j.reviews === "object" ? j.reviews : {};
}
export function review(project: string, id: string, key: string, d: Decision) {
  const all = loadReviews(project);
  const mine = (all[id] ??= {});
  if (d === "pending") delete mine[key]; else mine[key] = d;
  writeJson(join(project, REVIEWS_FILE), { version: 1, reviews: all });
}

/** Stable across edits that only move a line: the file and the text of the line, not its number. */
export const findingKey = (file: string, text: string) => createHash("sha1").update(`${file}\0${text.trim()}`).digest("hex").slice(0, 16);

/** Run a recipe in `dir` (the project folder or one worktree) and list its findings with your decisions so far. */
export async function runRecipe(project: string, dir: string, r: Recipe, o: { git: Run; exec?: CheckExec }): Promise<Ok<{ findings: RecipeFinding[]; truncated: boolean }>> {
  const bad = validateRecipe(r);
  if (bad) return { ok: false, why: bad };
  const raw: { file: string; line: number; text: string }[] = [];
  if (r.kind === "grep") {
    // -I skips binaries, --untracked finds new files, -- ends the options so a pattern or a glob can never be read as a flag.
    const g = await o.git(["grep", "-n", "-I", "-E", "--untracked", "--no-color", "-e", r.pattern, "--", ...(r.globs.length ? r.globs : ["."])], dir, 20_000);
    if (g.code === 1) return { ok: true, value: { findings: [], truncated: false } };
    if (g.code !== 0) return { ok: false, why: g.stderr.trim().split("\n")[0]?.slice(0, 200) || "git could not search" };
    for (const l of g.stdout.split("\n")) {
      const m = l.match(/^(.+?):(\d+):(.*)$/);
      if (m) raw.push({ file: m[1]!, line: Number(m[2]), text: m[3]!.trim().slice(0, 500) });
    }
  } else {
    const def = detectChecks(dir).find((d) => d.kind === r.check);
    if (!def) return { ok: false, why: `This folder has no ${r.check} check to run.` };
    const res = await (o.exec ?? realExec)(def.argv, def.cwd, 300_000, new AbortController().signal);
    if (res.missing) return { ok: false, why: `Could not start ${def.argv[0]}.` };
    for (const f of parseOutput(res.out, dir, def.cwd).failures) if (f.file && f.line) raw.push({ file: f.file, line: f.line, text: f.title });
  }
  const mine = loadReviews(project)[r.id] ?? {};
  const seen = new Set<string>();
  const findings: RecipeFinding[] = [];
  for (const x of raw) {
    const key = findingKey(x.file, x.text);
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({ key, file: x.file, line: x.line, text: x.text, decision: mine[key] ?? "pending" });
  }
  return { ok: true, value: { findings: findings.slice(0, MAX_FINDINGS), truncated: findings.length > MAX_FINDINGS } };
}
