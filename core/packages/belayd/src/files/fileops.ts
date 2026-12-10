// File operations for the Files tab (B-111): create, rename or move, delete to the Trash, git marks, image preview.
// Every path goes through `inside()` from files.ts, the same check `files.write` uses: it follows symlinks and refuses anything
// that lands outside the workspace. On top of that: never `.git` (any segment, any case), never the workspace folder itself, no
// trailing or doubled slashes (a trailing slash would make a link behave like its target), and a link is always operated on as a
// link, never through to what it points at.
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, sep } from "node:path";
import type { FileMark } from "@belay/protocol";
import { inside, type Result } from "./files";
import { parsePorcelain } from "../workspaces/parse";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

/** More than this many items in one delete needs the user's confirmation first. */
export const CONFIRM_ABOVE = 5;
export const MAX_IMAGE = 3_000_000;
const MAX_WALK = 10_000;

const IMAGE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp", ".tiff": "image/tiff", ".tif": "image/tiff" };

/** A relative path Belay will act on: not empty, not "." , no leading slash, no trailing or doubled slash, no `.git` segment. */
function shape(rel: string): Result<string[]> {
  if (typeof rel !== "string" || rel === "" || rel === ".") return no("choose a file or folder inside the workspace");
  if (rel.includes("\0")) return no("that path is not valid");
  if (rel.startsWith("/")) return no("paths are relative to the workspace");
  if (rel.endsWith("/") || rel.includes("//")) return no("that path is not valid");
  const parts = rel.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return no("that path is not valid");
  if (parts.some((p) => p.toLowerCase() === ".git")) return no("Belay does not change the .git folder");
  return ok(parts);
}

/** An existing entry, addressed as itself: its folder is resolved and checked, its own name is not followed (so a link is the link). */
function entry(root: string, rel: string): Result<{ full: string }> {
  const s = shape(rel);
  if (!s.ok) return s;
  const parent = inside(root, s.value.length > 1 ? s.value.slice(0, -1).join("/") : ".");
  if (!parent.ok) return parent;
  const name = s.value[s.value.length - 1]!;
  if (name === "..") return no("that path is outside the workspace");
  const full = join(parent.value, name);
  try { lstatSync(full); } catch { return no("that is not there"); }
  return ok({ full });
}

/** A path that may not exist yet, checked like `files.write` does it. */
function target(root: string, rel: string): Result<{ full: string }> {
  const s = shape(rel);
  if (!s.ok) return s;
  const p = inside(root, rel);
  if (!p.ok) return p;
  return ok({ full: p.value });
}

const exists = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };

export function create(root: string, rel: string, kind: "file" | "dir"): Result<{ path: string; kind: "file" | "dir" }> {
  const t = target(root, rel);
  if (!t.ok) return t;
  if (exists(t.value.full)) return no("something with that name is already there");
  try {
    if (kind === "dir") mkdirSync(t.value.full, { recursive: true });
    else { mkdirSync(dirname(t.value.full), { recursive: true }); writeFileSync(t.value.full, "", { flag: "wx" }); }
  } catch { return no("could not create that"); }
  return ok({ path: rel, kind });
}

export function rename(root: string, from: string, to: string): Result<{ from: string; to: string }> {
  const src = entry(root, from);
  if (!src.ok) return src;
  const dst = target(root, to);
  if (!dst.ok) return dst;
  // realpath reports the on-disk spelling, so a case-only rename would look like the same path: keep the name that was asked for.
  const dstFull = join(dirname(dst.value.full), basename(to));
  if (src.value.full === dstFull) return no("that is already its name");
  // Moving a folder into itself would lose it.
  if (dstFull.startsWith(src.value.full + sep)) return no("a folder cannot be moved into itself");
  if (exists(dstFull)) {
    // On a case-insensitive disk, Readme.md and README.md are the same file: allow changing the case only.
    const same = (() => { try { return lstatSync(src.value.full).ino === lstatSync(dstFull).ino && from.toLowerCase() === to.toLowerCase(); } catch { return false; } })();
    if (!same) return no("something with that name is already there");
  }
  try {
    mkdirSync(dirname(dstFull), { recursive: true });
    renameSync(src.value.full, dstFull);
  } catch { return no("could not rename that"); }
  return ok({ from, to });
}

/** How many entries a path holds: itself, plus everything inside a folder. Links are counted, not followed. */
function countItems(full: string, budget = { left: MAX_WALK }): number {
  if (budget.left <= 0) return 0;
  budget.left--;
  let st;
  try { st = lstatSync(full); } catch { return 0; }
  if (!st.isDirectory()) return 1;
  let n = 1;
  try { for (const e of readdirSync(full)) n += countItems(join(full, e), budget); } catch { /* unreadable: counted as itself */ }
  return n;
}

export interface RemoveOptions {
  /** The Trash folder (~/.Trash). Items are moved here, never unlinked. */
  trashDir: string;
  /** The user said yes to a delete of more than five items. */
  confirmed: boolean;
}

/** Move to the Trash. More than five items (a folder counts for what is inside it) come back as `{ confirm: n }` with nothing moved. */
export function remove(root: string, paths: string[], o: RemoveOptions): Result<{ removed: string[] } | { confirm: number }> {
  if (paths.length === 0) return no("choose something to delete");
  const found: { rel: string; full: string }[] = [];
  for (const rel of paths) {
    const e = entry(root, rel);
    if (!e.ok) return e; // one bad path stops the whole list before anything moves
    if (!found.some((f) => f.full === e.value.full)) found.push({ rel, full: e.value.full });
  }
  // A path inside another listed path goes with it.
  const top = found.filter((f) => !found.some((g) => g !== f && f.full.startsWith(g.full + sep)));
  const count = top.reduce((n, f) => n + countItems(f.full), 0);
  if (count > CONFIRM_ABOVE && !o.confirmed) return ok({ confirm: count });
  try { if (!statSync(o.trashDir).isDirectory()) return no("the Trash folder is not usable"); } catch { return no("the Trash folder is not usable"); }
  const removed: string[] = [];
  for (const f of top) {
    const name = basename(f.full);
    let dest = join(o.trashDir, name);
    for (let n = 2; exists(dest); n++) {
      const ext = extname(name);
      dest = join(o.trashDir, `${ext ? name.slice(0, -ext.length) : name} ${n}${ext}`);
    }
    try { renameSync(f.full, dest); } catch { return removed.length ? no(`moved ${removed.length}, then could not move ${f.rel} to the Trash`) : no("could not move that to the Trash"); }
    removed.push(f.rel);
  }
  return ok({ removed });
}

async function run(cmd: string[], cwd: string): Promise<{ code: number; out: string }> {
  try {
    const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "ignore", stdin: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" } });
    const out = await new Response(p.stdout).text();
    return { code: await p.exited, out };
  } catch { return { code: -1, out: "" }; }
}

const MAX_MARKS = 3000;

/** Git's view of the workspace for the tree's marks. Not a repository (or the root of another one): no marks. */
export async function gitMarks(root: string): Promise<{ repo: boolean; entries: FileMark[] }> {
  const top = await run(["git", "rev-parse", "--show-toplevel"], root);
  let isRoot = false;
  try { isRoot = top.code === 0 && realpathSync(top.out.trim()) === realpathSync(root); } catch { /* not a repo */ }
  if (!isRoot) return { repo: false, entries: [] };
  const st = await run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=all"], root);
  if (st.code !== 0) return { repo: true, entries: [] };
  return { repo: true, entries: parsePorcelain(st.out).slice(0, MAX_MARKS).map((e) => ({ path: e.path.slice(0, 500), status: e.status })) };
}

/** A small image as base64, for the preview. Only image extensions, only up to 3 MB, only inside the workspace. */
export function image(root: string, rel: string): Result<{ mime: string; base64: string; size: number }> {
  const mime = IMAGE_MIME[extname(rel).toLowerCase()];
  if (!mime) return no("that is not an image Belay can show");
  const p = inside(root, rel);
  if (!p.ok) return p;
  let st;
  try { st = statSync(p.value); } catch { return no("that file is not there"); }
  if (!st.isFile()) return no("that is not a file");
  if (st.size > MAX_IMAGE) return no("that image is too large to preview here");
  return ok({ mime, base64: readFileSync(p.value).toString("base64"), size: st.size });
}

