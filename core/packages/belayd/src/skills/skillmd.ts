// The standard SKILL.md format (T-35): a folder with a SKILL.md whose frontmatter has `name` and `description`, followed by the body.
// Claude Code, Codex and other agents read the same folders, so a skill the user already has can come in and one made here can go out.
// Only files named SKILL.md are ever opened: a folder's other files (scripts, logins, anything) are never read. Links are not followed.
// Idea only from dusk bot's per-bot skills; the parser and everything else here are Belay's own.
import { lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitClone, isGitUrl } from "../plugins/service";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export interface ParsedSkill { name: string; description: string; body: string }
/** One folder's outcome: a skill, or why it was left out (named by its folder). */
export type Scanned = ({ ok: true } & ParsedSkill & { dir: string }) | { ok: false; name: string; why: string };

export const MAX_SKILL_FILE = 100_000;
const MAX_DEPTH = 3, MAX_DIRS = 300, MAX_FOUND = 200;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function unquote(v: string): string {
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) { try { return String(JSON.parse(t)); } catch { return t.slice(1, -1); } }
  if (t.startsWith("'") && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'");
  return t;
}

/** Read a SKILL.md: simple `key: value` frontmatter (quoted values and `>` or `|` blocks allowed) and the body. No YAML library needed. */
export function parseSkillMd(text: string): Result<ParsedSkill> {
  const t = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!t.startsWith("---\n")) return { ok: false, why: "SKILL.md must start with --- and name/description lines" };
  const end = t.indexOf("\n---", 4);
  if (end < 0) return { ok: false, why: "SKILL.md frontmatter is not closed with ---" };
  const lines = t.slice(4, end).split("\n");
  const fm: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    let v = m[2]!;
    if (/^[>|][+-]?$/.test(v.trim())) {
      const parts: string[] = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]!) || lines[i + 1] === "")) parts.push(lines[++i]!.trim());
      v = parts.join(" ");
    } else v = unquote(v);
    fm[m[1]!] = v;
  }
  const name = clean(fm.name ?? "").slice(0, 60), description = clean(fm.description ?? "").slice(0, 200);
  const body = t.slice(end + 4).replace(/^\n/, "").trim();
  if (!name) return { ok: false, why: "SKILL.md has no name" };
  if (!description) return { ok: false, why: "SKILL.md has no description" };
  if (!body) return { ok: false, why: "SKILL.md has no instructions below the frontmatter" };
  if (body.length > 20_000) return { ok: false, why: "a skill may be at most 20,000 characters" };
  return { ok: true, value: { name, description, body } };
}

/** The file text for a skill. Values are quoted so a colon in a description cannot break the frontmatter. */
export function renderSkillMd(s: ParsedSkill): string {
  return `---\nname: ${JSON.stringify(s.name)}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body.trim()}\n`;
}

/** A folder-safe name: lowercase letters, digits and hyphens, as the format asks. */
export function slugOf(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "skill";
}

function readOne(dir: string): Scanned {
  const f = join(dir, "SKILL.md"), nm = basename(dir);
  try {
    const st = lstatSync(f);
    if (st.isSymbolicLink() || !st.isFile()) return { ok: false, name: nm, why: "SKILL.md is a link or not a file" };
    if (st.size > MAX_SKILL_FILE) return { ok: false, name: nm, why: "SKILL.md is over 100 KB" };
    const p = parseSkillMd(readFileSync(f, "utf8"));
    return p.ok ? { ok: true, ...p.value, dir } : { ok: false, name: nm, why: p.why };
  } catch { return { ok: false, name: nm, why: "SKILL.md could not be read" }; }
}

/**
 * The skills under a folder the user chose: the folder itself if it has a SKILL.md, else every sub-folder (up to 3 levels, so
 * `skills/<name>/` in a repository is found) that has one. Hidden folders, node_modules and symbolic links are skipped.
 */
export function scanSkillFolders(root: string): Scanned[] {
  const out: Scanned[] = [];
  let seen = 0;
  const visit = (dir: string, depth: number) => {
    if (out.length >= MAX_FOUND || seen++ >= MAX_DIRS) return;
    let hasFile = false;
    try { hasFile = readdirSync(dir).includes("SKILL.md"); } catch { return; }
    if (hasFile) { out.push(readOne(dir)); return; }
    if (depth >= MAX_DEPTH) return;
    let kids: string[] = [];
    try { kids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules").map((e) => e.name).sort(); } catch { return; }
    for (const k of kids) visit(join(dir, k), depth + 1);
  };
  visit(root, 0);
  return out;
}

export interface Source { dir: string; cleanup(): void }

/**
 * Where an import reads from. Only what the user typed: a git address (cloned into a temp folder) or a folder path. `~` means the user's home.
 * An agent's own config folder (~/.claude, ~/.codex) is refused except its `skills` folder, because that is where its logins live (ADR 0004).
 */
export async function resolveSource(raw: string, o: { home: string; clone?: (url: string, dest: string) => Promise<{ ok: boolean; why: string }> }): Promise<Result<Source>> {
  const s = raw.trim();
  if (!s || s.length > 1000 || s.includes("\0")) return { ok: false, why: "say a folder or a git address" };
  if (isGitUrl(s)) {
    const tmp = mkdtempSync(join(tmpdir(), "belay-skills-"));
    const dest = join(tmp, "repo");
    const r = await (o.clone ?? gitClone)(s, dest);
    if (!r.ok) { rmSync(tmp, { recursive: true, force: true }); return { ok: false, why: r.why || "git clone failed" }; }
    return { ok: true, value: { dir: dest, cleanup: () => rmSync(tmp, { recursive: true, force: true }) } };
  }
  const abs = resolve(s.replace(/^~(?=\/|$)/, o.home));
  let real: string;
  try { real = realpathSync(abs); } catch { return { ok: false, why: "that folder does not exist (use a folder path, an https:// or ssh:// git address, or git@host:repo)" }; }
  if (!statSync(real).isDirectory()) return { ok: false, why: "pick a folder, not a file" };
  const home = (() => { try { return realpathSync(o.home); } catch { return resolve(o.home); } })();
  if (real === home) return { ok: false, why: "pick a skills folder, not your whole home folder" };
  for (const agent of [".claude", ".codex"]) {
    const base = join(home, agent), rel = relative(base, real);
    const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    if (inside && !rel.split(sep).includes("skills")) return { ok: false, why: `that is where ${agent.slice(1)} keeps its logins: pick its skills folder (${agent}/skills) instead` };
  }
  return { ok: true, value: { dir: real, cleanup: () => {} } };
}
