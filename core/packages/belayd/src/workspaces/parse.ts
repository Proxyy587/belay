// Pure parsers for git's machine-readable output.
import type { FileChange } from "@belay/protocol";

export interface PorcelainEntry { path: string; status: FileChange["status"]; staged: boolean; unstaged: boolean }

/** `git status --porcelain=v1 -z`: "XY path\0", and for renames/copies "XY new\0old\0". */
export function parsePorcelain(out: string): PorcelainEntry[] {
  const parts = out.split("\0");
  const res: PorcelainEntry[] = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e.length < 4) continue;
    const x = e[0]!, y = e[1]!, path = e.slice(3);
    if (x === "R" || x === "C" || y === "R" || y === "C") i++; // skip the old name
    let status: FileChange["status"];
    if (x === "?" && y === "?") status = "untracked";
    else if (x === "R" || y === "R" || x === "C" || y === "C") status = "renamed";
    else if (x === "A" || y === "A") status = "added";
    else if (x === "D" || y === "D") status = "deleted";
    else status = "modified";
    res.push({ path, status, staged: x !== " " && x !== "?", unstaged: y !== " " });
  }
  return res;
}

/** `git diff --numstat -z`: "add\tdel\tpath\0", renames "add\tdel\t\0old\0new\0". Binary files show "-". */
export function parseNumstat(out: string): Map<string, { additions: number; deletions: number }> {
  const parts = out.split("\0");
  const m = new Map<string, { additions: number; deletions: number }>();
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    const t = e.split("\t");
    if (t.length < 3) continue;
    let path = t.slice(2).join("\t");
    if (path === "") { path = parts[i + 2] ?? ""; i += 2; }
    m.set(path, { additions: Number(t[0]) || 0, deletions: Number(t[1]) || 0 });
  }
  return m;
}

/** Count lines of text; undefined for binary (a NUL in the first 8000 bytes). */
export function countLines(buf: Uint8Array): number | undefined {
  const head = buf.subarray(0, 8000);
  if (head.includes(0)) return undefined;
  if (buf.length === 0) return 0;
  let n = 0;
  for (const b of buf) if (b === 10) n++;
  return buf[buf.length - 1] === 10 ? n : n + 1;
}

export interface WorktreeInfo { path: string; head: string; /** "" when detached or bare */ branch: string; detached: boolean; bare: boolean; prunable: boolean; locked: boolean }

/** `git worktree list --porcelain`: blocks of "key value" lines separated by blank lines. The first block is the main worktree. */
export function parseWorktrees(out: string): WorktreeInfo[] {
  const res: WorktreeInfo[] = [];
  for (const block of out.split(/\n\s*\n/)) {
    let w: WorktreeInfo | null = null;
    for (const line of block.split("\n")) {
      const sp = line.indexOf(" ");
      const key = sp < 0 ? line : line.slice(0, sp);
      const val = sp < 0 ? "" : line.slice(sp + 1);
      if (key === "worktree") w = { path: val, head: "", branch: "", detached: false, bare: false, prunable: false, locked: false };
      else if (!w) continue;
      else if (key === "HEAD") w.head = val.slice(0, 40);
      else if (key === "branch") w.branch = val.replace(/^refs\/heads\//, "");
      else if (key === "detached") w.detached = true;
      else if (key === "bare") w.bare = true;
      else if (key === "prunable") w.prunable = true;
      else if (key === "locked") w.locked = true;
    }
    if (w) res.push(w);
  }
  return res;
}

/** A pull request named by number ("42", "#42") or by its GitHub address (".../o/r/pull/42", optionally followed by /files and the like). */
export function parsePrRef(ref: string): { number: number; repo: string | null } | null {
  const s = ref.trim();
  const n = s.match(/^#?(\d{1,8})$/);
  if (n) return { number: Number(n[1]), repo: null };
  const u = s.match(/^https:\/\/github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)\/pull\/(\d{1,8})(?:[/?#].*)?$/);
  return u ? { number: Number(u[2]), repo: u[1]! } : null;
}
