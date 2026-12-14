// File access for the Files tab: list, quick open, search, read, write, all inside one workspace root.
// The only way in is `inside()`: it resolves symlinks and refuses anything that lands outside the root (and `.git`, for writes).
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { FileEntry, SearchHit } from "@belay/protocol";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

export const MAX_READ = 1_000_000;
export const MAX_WRITE = 2_000_000;
const HIDDEN = new Set([".git", ".DS_Store"]);

/** Resolve `rel` inside `root`, following symlinks. For a path that does not exist yet, its nearest existing parent is checked. */
export function inside(root: string, rel: string): Result<string> {
  if (rel.includes("\0")) return no("that path is not valid");
  if (isAbsolute(rel)) return no("paths are relative to the workspace");
  let realRoot: string;
  try { realRoot = realpathSync(root); } catch { return no("the workspace folder is not there"); }
  const full = resolve(realRoot, rel);
  let probe = full;
  // lstat, not existsSync: a dangling symlink exists as a link, and realpath below then refuses it instead of writing through it.
  const there = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
  while (!there(probe) && probe !== realRoot) probe = dirname(probe);
  let real: string;
  try { real = realpathSync(probe); } catch { return no("that path is not readable"); }
  if (real !== realRoot && !real.startsWith(realRoot + sep)) return no("that path is outside the workspace");
  // A lexical `..` that escapes is caught too (resolve() normalised it, so the check on `full` is the lexical one).
  if (full !== realRoot && !full.startsWith(realRoot + sep)) return no("that path is outside the workspace");
  // The existing prefix is safe; re-join the not-yet-existing remainder onto the real prefix.
  const tail = relative(probe, full);
  return ok(tail ? join(real, tail) : real);
}

const relOf = (root: string, full: string) => relative(realpathSync(root), full).split(sep).join("/");

export function list(root: string, dir: string): Result<FileEntry[]> {
  const p = inside(root, dir);
  if (!p.ok) return p;
  let names;
  try { names = readdirSync(p.value, { withFileTypes: true }); } catch { return no("could not open that folder"); }
  const out: FileEntry[] = [];
  for (const e of names) {
    if (HIDDEN.has(e.name)) continue;
    let isDir = e.isDirectory(), size = 0;
    try {
      const st = statSync(join(p.value, e.name)); // follows symlinks for display; reads still go through inside()
      isDir = st.isDirectory(); size = isDir ? 0 : st.size;
    } catch { /* broken link: shown as an empty file */ }
    out.push({ name: e.name, dir: isDir, size });
  }
  out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  return ok(out.slice(0, 2000));
}

export interface Read { content: string; mtimeMs: number; size: number; binary: boolean; truncated: boolean }

export function read(root: string, rel: string): Result<Read> {
  const p = inside(root, rel);
  if (!p.ok) return p;
  let st;
  try { st = statSync(p.value); } catch { return no("that file is not there"); }
  if (!st.isFile()) return no("that is not a file");
  const buf = readFileSync(p.value).subarray(0, MAX_READ);
  const binary = buf.subarray(0, 8000).includes(0);
  return ok({ content: binary ? "" : buf.toString("utf8"), mtimeMs: st.mtimeMs, size: st.size, binary, truncated: st.size > MAX_READ });
}

/** Write unless the file changed on disk since the editor loaded it (expect = its mtime then; null = it should not exist yet). */
export function write(root: string, rel: string, content: string, expect: number | null, force: boolean): Result<{ mtimeMs: number } | { conflict: number }> {
  const p = inside(root, rel);
  if (!p.ok) return p;
  const parts = relOf(root, p.value).split("/");
  if (parts[0] === ".git") return no("Belay does not edit the .git folder");
  if (Buffer.byteLength(content) > MAX_WRITE) return no("that file is too large to save from here");
  let current: number | null = null;
  if (existsSync(p.value)) {
    const l = lstatSync(p.value);
    if (!l.isFile() && !l.isSymbolicLink()) return no("that is not a file");
    current = statSync(p.value).mtimeMs;
  }
  // Loaded as new but it now exists, or loaded and since changed or deleted.
  if (!force && current !== expect) return ok({ conflict: current ?? 0 });
  try { mkdirSync(dirname(p.value), { recursive: true }); writeFileSync(p.value, content); } catch { return no("could not save that file"); }
  return ok({ mtimeMs: statSync(p.value).mtimeMs });
}

const SKIP = new Set(["node_modules", ".git", ".build", "build", "dist", ".next", "target", "__pycache__", ".venv", "DerivedData"]);

async function run(cmd: string[], cwd: string): Promise<{ code: number; out: string }> {
  try {
    const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const out = await new Response(p.stdout).text();
    return { code: await p.exited, out };
  } catch { return { code: -1, out: "" }; }
}

/** Every file in the workspace (tracked, plus new ones git does not ignore); a plain walk if it is not a repository. */
async function isRepoRoot(root: string): Promise<boolean> {
  const t = await run(["git", "rev-parse", "--show-toplevel"], root);
  try { return t.code === 0 && realpathSync(t.out.trim()) === realpathSync(root); } catch { return false; }
}

const cache = new Map<string, { at: number; files: string[] }>();

/** Quick open asks on every keystroke; the list is reused for 3 seconds. */
export async function allFiles(root: string): Promise<string[]> {
  const hit = cache.get(root);
  if (hit && Date.now() - hit.at < 3000) return hit.files;
  const files = await scan(root);
  cache.set(root, { at: Date.now(), files });
  return files;
}

async function scan(root: string): Promise<string[]> {
  const g = (await isRepoRoot(root)) ? await run(["git", "-c", "core.quotePath=false", "ls-files", "-co", "--exclude-standard"], root) : { code: -1, out: "" };
  if (g.code === 0) return g.out.split("\n").filter(Boolean).slice(0, 50_000);
  const files: string[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    if (depth > 6 || files.length > 20_000) return;
    let names: import("node:fs").Dirent[] = [];
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(join(dir, e.name), `${rel}${e.name}/`, depth + 1); } else files.push(rel + e.name);
    }
  };
  walk(root, "", 0);
  return files;
}

/** Subsequence match, scored: file-name hits and consecutive runs beat scattered letters; shorter paths win ties. -1 = no match. */
export function score(path: string, q: string): number {
  if (!q) return 0;
  const p = path.toLowerCase(), needle = q.toLowerCase();
  const base = p.slice(p.lastIndexOf("/") + 1);
  if (base === needle) return 1000 - p.length;
  if (base.startsWith(needle)) return 800 - p.length;
  if (base.includes(needle)) return 600 - p.length;
  if (p.includes(needle)) return 400 - p.length;
  let i = 0, run = 0, best = 0, s = 0;
  for (const ch of p) {
    if (ch === needle[i]) { i++; run++; best = Math.max(best, run); s += run; } else run = 0;
    if (i === needle.length) return 100 + s + best * 5 - p.length;
  }
  return -1;
}

export function rank(files: string[], q: string, limit = 50): string[] {
  if (!q) return files.slice(0, limit);
  return files.map((f) => [f, score(f, q)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([f]) => f);
}

export async function find(root: string, q: string): Promise<string[]> { return rank(await allFiles(root), q.trim()); }

/** Case-insensitive literal text search in one workspace. */
export async function search(root: string, workspaceId: string, q: string, max = 100): Promise<SearchHit[]> {
  const hits: SearchHit[] = [];
  if (!(await isRepoRoot(root))) {
    const needle = q.toLowerCase();
    for (const f of (await allFiles(root)).slice(0, 5000)) {
      const r = read(root, f);
      if (!r.ok || r.value.binary) continue;
      const lines = r.value.content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.toLowerCase().includes(needle)) { hits.push({ workspaceId, path: f.slice(0, 500), line: i + 1, text: lines[i]!.trim().slice(0, 300) }); if (hits.length >= max) return hits; }
      }
    }
    return hits;
  }
  const r = await run(["git", "-c", "core.quotePath=false", "grep", "-n", "-I", "-i", "-F", "--untracked", "--no-color", "-e", q, "--"], root);
  if (r.code !== 0 && r.code !== 1) return [];
  for (const line of r.out.split("\n")) {
    const m = /^(.+?):(\d+):(.*)$/.exec(line);
    if (!m) continue;
    hits.push({ workspaceId, path: m[1]!.slice(0, 500), line: Number(m[2]), text: m[3]!.trim().slice(0, 300) });
    if (hits.length >= max) break;
  }
  return hits;
}
