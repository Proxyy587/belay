// Path and shell helpers that behave the same for `/` and `\` separators, so belayd's logic holds on Windows paths without string-concatenated slashes.
// Pure string functions: the tests run them on every OS with both spellings.
import type { OsId } from "./types";

const SEP = /[\\/]+/;

/** Does the path climb out with a `..` segment, in either separator style? */
export const hasDotDot = (p: string): boolean => p.split(SEP).includes("..");

/** The last segment, in either separator style. */
export const lastSegment = (p: string): string => p.split(SEP).filter(Boolean).pop() ?? "";

/** `p` relative to `root` when it is inside it (same separator style, case-insensitive drive letters on Windows paths); else `p` unchanged. */
export function relativeTo(root: string, p: string): string {
  if (!root) return p;
  const win = /^[A-Za-z]:[\\/]/.test(root) || root.startsWith("\\\\");
  const norm = (x: string) => { const y = x.replace(/[\\/]+/g, "/").replace(/\/$/, ""); return win ? y.toLowerCase() : y; };
  const r = norm(root), q = norm(p);
  if (q === r) return ".";
  return q.startsWith(r + "/") ? p.replace(/[\\/]+/g, "/").slice(r.length + 1) : p;
}

/** The shell to run a command in: the user's own, else one the OS is known to have. */
export function defaultShell(env: Record<string, string | undefined>, os: OsId): string {
  if (os === "win32") return env.COMSPEC || "powershell.exe";
  return env.SHELL || (os === "darwin" ? "/bin/zsh" : "/bin/sh");
}

/** argv that runs one command line in that shell (never one string handed to a second shell by us). */
export function shellArgv(shell: string, command: string, os: OsId): string[] {
  if (os === "win32") return /powershell|pwsh/i.test(shell) ? [shell, "-NoProfile", "-Command", command] : [shell, "/d", "/s", "/c", command];
  return [shell, "-lc", command];
}
