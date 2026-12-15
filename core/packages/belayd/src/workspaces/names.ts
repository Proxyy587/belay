
import { hasDotDot } from "../platform/pathutil";
// Pure naming and validation helpers for workspaces.
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";

export function randomAlnum(n: number): string {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => ALNUM[x % ALNUM.length]).join("");
}

/** Lowercase a-z0-9 and single dashes, at most `max` chars, never empty. */
export function slug(s: string, max = 40, fallback = "task"): string {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "");
  return out || fallback;
}

/** A branch name Belay will hand to git: a-z0-9, dashes, one slash between parts. No traversal. */
export function validBranch(b: string): boolean {
  return /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/.test(b) && b.length <= 100;
}

/** A base ref the user may name: any existing branch (letters, digits, . _ - /). Never starts with "-", never has "..". */
export function validRef(r: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(r) && !r.includes("..") && !r.endsWith("/") && !r.endsWith(".lock") && r.length <= 200;
}

/** A path inside a worktree, relative, with no traversal and no leading dash. */
export function validRelPath(p: string): boolean {
  if (!p || p.includes("\0") || p.startsWith("/") || p.startsWith("\\") || /^[A-Za-z]:/.test(p) || p.startsWith("-")) return false;
  return !hasDotDot(p);
}

export const validWorkspaceId = (id: string) => /^ws-[a-z0-9]{6}$/.test(id);
export const validProjectId = (id: string) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(id);
