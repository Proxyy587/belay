// The per-project policy (T-40, ADR 0052): a file in the repo, `.belay/policy.json`, that the owner writes and every agent obeys.
//
//   { "version": 1,
//     "denyRead": [".env*", "*.pem"],            // files no agent may read (globs; no "/" in a glob means "any file with this name")
//     "allowRead": [".env.example"],             // exceptions to denyRead
//     "denyCommands": ["git push", "db:push", "drizzle-kit"],  // command patterns (words in order; `*` is a wildcard; /regex/ also works)
//     "protectedBranches": ["main"],             // no commit, merge, rebase, reset or push on these
//     "allowOutsideWorktree": false }            // false: no writing outside the workspace folder
//
// What it does differs from the safety floor (floor.ts): the floor ASKS you; the policy REFUSES. A refused action gets no card, so a tired
// tap can never allow it, and it holds at every approval level, Full access included. The file can only take freedom away: nothing in it
// ever allows anything (ADR 0011), so a hostile repo gains nothing by shipping one. The owner edits the file; an agent that tries to
// write under `.belay/` always gets a card (floor.ts lists `.belay` as a sensitive folder).
//
// Honest limits: shell commands are read, not run. Inline scripts (`python -c`, `node -e`, heredocs) that open files and build the name at
// run time are refused when the project blocks any reads (they cannot be checked); a script FILE the agent wrote earlier cannot be read
// here, so the floor and the approval level still apply to it. Untouched here: reads outside the workspace (the agent's own prompt
// handles those) and what an agent can do through a connector.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { EDIT_TOOLS, editPath, insideRoot } from "./floor";

type Json = Record<string, unknown>;

export interface Policy {
  version: 1;
  denyRead: string[];
  allowRead: string[];
  denyCommands: string[];
  protectedBranches: string[];
  allowOutsideWorktree: boolean;
}

/** What "Suggest a policy" starts from, and what a file that cannot be read falls back to (fail closed). */
export const SUGGESTED: Policy = {
  version: 1,
  denyRead: [".env*", "*.pem"],
  allowRead: [".env.example", ".env.sample", ".env.template"],
  denyCommands: ["git push", "db:push", "drizzle-kit", "vercel", "netlify deploy", "fly deploy", "wrangler deploy", "npm publish", "terraform apply", "kubectl apply", "docker push"],
  protectedBranches: ["main", "master"],
  allowOutsideWorktree: false,
};

export interface Loaded { policy: Policy | null; /** Where it was read from. */ file: string | null; /** Set when the file exists but could not be used; the strict fallback is then in force. */ error?: string }
export interface Refusal { rule: "read" | "command" | "branch" | "outside"; /** Plain words, written to the agent and the run log. */ reason: string }

const FILE = join(".belay", "policy.json");
const MAX_BYTES = 64 * 1024;
const LIST_MAX = 100;
const ITEM_MAX = 200;

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= LIST_MAX && v.every((x) => typeof x === "string" && x.length > 0 && x.length <= ITEM_MAX) ? (v as string[]).map((x) => x.trim()).filter(Boolean) : null);

/** Check a policy object from outside (a file, or the app). Returns the clean policy or why not. */
export function parsePolicy(raw: unknown): { ok: true; policy: Policy } | { ok: false; why: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, why: "the policy must be a JSON object" };
  const j = raw as Json;
  if (j.version !== undefined && j.version !== 1) return { ok: false, why: "unknown policy version" };
  const pick = (k: string): string[] | null => (j[k] === undefined ? [] : strings(j[k]));
  const denyRead = pick("denyRead"), allowRead = pick("allowRead"), denyCommands = pick("denyCommands"), protectedBranches = pick("protectedBranches");
  for (const [k, v] of [["denyRead", denyRead], ["allowRead", allowRead], ["denyCommands", denyCommands], ["protectedBranches", protectedBranches]] as const) if (v === null) return { ok: false, why: `${k} must be a list of short strings` };
  if (j.allowOutsideWorktree !== undefined && typeof j.allowOutsideWorktree !== "boolean") return { ok: false, why: "allowOutsideWorktree must be true or false" };
  for (const c of denyCommands!) if (c.length > 2 && c.startsWith("/") && c.endsWith("/")) { try { new RegExp(c.slice(1, -1)); } catch { return { ok: false, why: `${c} is not a valid pattern` }; } }
  return { ok: true, policy: { version: 1, denyRead: denyRead!, allowRead: allowRead!, denyCommands: denyCommands!, protectedBranches: protectedBranches!, allowOutsideWorktree: j.allowOutsideWorktree === true } };
}

/** The main checkout of a git worktree, from its `.git` file (read only). Null for a plain checkout or anything unreadable. */
export function mainCheckout(cwd: string): string | null {
  try {
    const dot = join(cwd, ".git");
    if (!statSync(dot).isFile()) return null;
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"));
    if (!m) return null;
    const gitdir = resolve(cwd, m[1]!.trim());
    const common = existsSync(join(gitdir, "commondir")) ? resolve(gitdir, readFileSync(join(gitdir, "commondir"), "utf8").trim()) : gitdir;
    return dirname(common);
  } catch { return null; }
}

const cache = new Map<string, { sig: string; loaded: Loaded }>();

function readOne(file: string): Loaded {
  try {
    const st = statSync(file);
    const sig = `${st.mtimeMs}:${st.size}`;
    const hit = cache.get(file);
    if (hit?.sig === sig) return hit.loaded;
    let loaded: Loaded;
    if (!st.isFile() || st.size > MAX_BYTES) loaded = { policy: SUGGESTED, file, error: "the policy file is not a normal file under 64 KB, so Belay is using strict defaults" };
    else {
      let parsed: ReturnType<typeof parsePolicy>;
      try { parsed = parsePolicy(JSON.parse(readFileSync(file, "utf8"))); } catch { parsed = { ok: false, why: "it is not valid JSON" }; }
      loaded = parsed.ok ? { policy: parsed.policy, file } : { policy: SUGGESTED, file, error: `${parsed.why}, so Belay is using strict defaults until it is fixed` };
    }
    cache.set(file, { sig, loaded });
    return loaded;
  } catch { return { policy: SUGGESTED, file, error: "the policy file could not be read, so Belay is using strict defaults" }; }
}

/** The policy in force for a workspace folder: the project's own copy first (the owner's), else the one checked out in the worktree. */
export function loadPolicy(cwd: string): Loaded {
  const spots = [mainCheckout(cwd), cwd].filter((x): x is string => !!x).map((d) => join(d, FILE));
  for (const f of spots) if (existsSync(f)) return readOne(f);
  return { policy: null, file: null };
}

/** Write the policy for a project (a user action from the app). Returns the clean policy. */
export function savePolicy(projectPath: string, raw: unknown): { ok: true; policy: Policy; file: string } | { ok: false; why: string } {
  const p = parsePolicy(raw);
  if (!p.ok) return p;
  try {
    mkdirSync(join(projectPath, ".belay"), { recursive: true });
    const file = join(projectPath, FILE);
    writeFileSync(file, `${JSON.stringify(p.policy, null, 2)}\n`);
    cache.delete(file);
    return { ok: true, policy: p.policy, file };
  } catch (e) { return { ok: false, why: `could not write ${FILE}: ${String(e instanceof Error ? e.message : e).split("\n")[0]}` }; }
}

/** One quiet line for "this project has a policy". */
export function describe(l: Loaded): string | null {
  const p = l.policy;
  if (!p) return null;
  const bits: string[] = [];
  if (p.denyRead.length) bits.push(`no reading ${p.denyRead.slice(0, 3).join(", ")}${p.denyRead.length > 3 ? "…" : ""}`);
  if (p.denyCommands.length) bits.push(`${p.denyCommands.length} blocked command${p.denyCommands.length === 1 ? "" : "s"}`);
  if (p.protectedBranches.length) bits.push(`${p.protectedBranches.slice(0, 2).join(", ")} protected`);
  if (!p.allowOutsideWorktree) bits.push("writes stay in the workspace");
  return `Project policy${l.error ? " (strict defaults: file has a problem)" : ""}: ${bits.join(" · ") || "no rules"}`;
}

// ---- suggestions: names only, never contents -----------------------------------------------------------------------------------
/** A policy to start from, read from file NAMES and package.json. A `.env` file's contents are never opened. */
export function suggestPolicy(projectPath: string): { policy: Policy; notes: string[] } {
  const notes: string[] = [];
  const policy: Policy = { ...SUGGESTED, denyRead: [...SUGGESTED.denyRead], allowRead: [...SUGGESTED.allowRead], denyCommands: [...SUGGESTED.denyCommands], protectedBranches: [...SUGGESTED.protectedBranches] };
  let names: string[] = [];
  try { names = readdirSync(projectPath); } catch { /* an unreadable folder just gets the defaults */ }
  const envs = names.filter((n) => /^\.env/.test(n) && !SUGGESTED.allowRead.includes(n));
  if (envs.length) notes.push(`Found ${envs.length} env file${envs.length === 1 ? "" : "s"} (${envs.slice(0, 4).join(", ")}). Their contents were not read.`);
  else notes.push("No .env file here. The rule still protects one made later.");
  const extra = names.filter((n) => /\.(key|p12|pfx)$/i.test(n));
  if (extra.length) { policy.denyRead.push("*.key", "*.p12", "*.pfx"); notes.push("Found key files: added them to the no-read list."); }
  try {
    const pkg = JSON.parse(readFileSync(join(projectPath, "package.json"), "utf8")) as { scripts?: Record<string, unknown>; dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> };
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const scripts = Object.keys(pkg.scripts ?? {}).filter((s) => /^(db:(push|migrate|reset|drop|seed)|deploy|release|publish)/.test(s) && s.length <= 60);
    for (const s of scripts) if (!policy.denyCommands.includes(s)) policy.denyCommands.push(s);
    if (scripts.length) notes.push(`package.json scripts blocked: ${scripts.join(", ")}.`);
    if ("prisma" in deps) policy.denyCommands.push("prisma migrate", "prisma db push");
    if ("drizzle-kit" in deps) notes.push("drizzle-kit is blocked (it changes the database).");
  } catch { /* no package.json: nothing more to learn */ }
  policy.denyCommands = [...new Set(policy.denyCommands)].slice(0, LIST_MAX);
  return { policy, notes };
}

// ---- matching -------------------------------------------------------------------------------------------------------------------
function globToRegExp(g: string): RegExp {
  let r = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === "*") { if (g[i + 1] === "*") { r += ".*"; i++; if (g[i + 1] === "/") i++; } else r += "[^/]*"; }
    else if (c === "?") r += "[^/]";
    else r += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${r}$`, "i");
}
const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "");

/** Does a glob cover this path? A glob with no "/" is matched against every segment of the path (so `.env*` also covers `a/.env.local`). */
function globHits(glob: string, path: string): boolean {
  const g = norm(glob).replace(/\/$/, "/**");
  const p = norm(path);
  if (!g.includes("/")) return p.split("/").some((seg) => seg && globToRegExp(g).test(seg));
  const re = globToRegExp(g.replace(/^\//, ""));
  return re.test(p) || re.test(p.replace(/^\/+/, "")) || p.split("/").some((_, i, a) => re.test(a.slice(i).join("/")));
}

function readDenied(pol: Policy, path: string, cwd: string): string | null {
  let p = path;
  if (!p) return null;
  if (isAbsolute(p)) { const rel = relative(resolve(cwd), p); if (!rel.startsWith("..")) p = rel; }
  const hit = pol.denyRead.find((g) => globHits(g, p));
  if (!hit) return null;
  // An allowRead exception frees the file itself, never a file inside a denied folder.
  const dirs = norm(p).split("/").slice(0, -1).join("/");
  if (pol.allowRead.some((a) => globHits(a, p)) && !(dirs && pol.denyRead.some((d) => globHits(d, dirs)))) return null;
  return hit;
}

// ---- shell reading (quote-aware, so words inside a commit message are not commands) ---------------------------------------------
interface Cmd { w: string[]; outs: string[] }
const WRAPPERS = new Set(["sudo", "doas", "env", "command", "nohup", "time", "exec", "nice", "setsid", "stdbuf", "xargs", "timeout", "builtin"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const RUNNERS = new Set(["npm", "npx", "pnpm", "pnpx", "yarn", "bun", "bunx", "deno", "uv", "uvx", "poetry", "pipx", "make", "just", "task", "cargo", "go", "mise", "turbo", "nx", "dotenv"]);
const INTERPRETERS = new Set(["python", "python3", "node", "bun", "deno", "ruby", "perl", "php", "awk", "gawk", "sed", "osascript", "lua", "swift", "sqlite3", "psql"]);
const READERS = new Set(["cat", "less", "more", "head", "tail", "bat", "grep", "egrep", "fgrep", "rg", "ag", "sed", "awk", "cp", "mv", "tee", "xxd", "od", "hexdump", "strings", "base64", "source", ".", "open", "code", "vim", "vi", "nano", "emacs", "tar", "zip", "scp", "rsync", "curl", "wget", "diff", "cmp", "sort", "uniq", "cut", "tr", "wc", "nl", "file", "stat", "paste", "ln"]);
const base = (w: string) => w.slice(Math.max(w.lastIndexOf("/"), w.lastIndexOf("\\")) + 1);

export function shellCommands(cmd: string): Cmd[] {
  const out: Cmd[] = [];
  let cur: Cmd = { w: [], outs: [] };
  let w = "", has = false, q = "", redirect = false;
  const endWord = () => { if (has) { (redirect ? cur.outs : cur.w).push(w); redirect = false; } w = ""; has = false; };
  const endCmd = () => { endWord(); redirect = false; if (cur.w.length || cur.outs.length) out.push(cur); cur = { w: [], outs: [] }; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (q === "'") { if (c === "'") q = ""; else w += c; continue; }
    if (q === '"') { if (c === '"') q = ""; else if (c === "\\" && i + 1 < cmd.length) w += cmd[++i]; else w += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === "\\") { if (i + 1 < cmd.length) { w += cmd[++i]; has = true; } continue; }
    if (c === "$" && cmd[i + 1] === "(") { endCmd(); i++; continue; }
    if (c === "&" && (cmd[i - 1] === ">" || cmd[i + 1] === ">")) continue;
    if (c === "\n" || c === ";" || c === "&" || c === "|" || c === "(" || c === ")" || c === "`") { endCmd(); continue; }
    if (c === "<") { endWord(); continue; }
    if (c === ">") { endWord(); if (cmd[i + 1] === ">") i++; redirect = true; continue; }
    if (c === " " || c === "\t" || c === "\r") { endWord(); continue; }
    w += c; has = true;
  }
  endCmd();
  return out;
}

/** The program and its arguments with wrappers (sudo, env X=1, xargs, timeout 5) peeled off. */
export function peel(words: string[]): string[] {
  const w = [...words];
  for (let n = 0; n < 8 && w.length; n++) {
    if (/^[A-Za-z_]\w*=/.test(w[0]!)) { w.shift(); continue; }
    if (WRAPPERS.has(base(w[0]!))) { const was = base(w.shift()!); while (w.length && (w[0]!.startsWith("-") || /^[A-Za-z_]\w*=/.test(w[0]!) || (was === "timeout" && /^\d/.test(w[0]!)))) w.shift(); continue; }
    break;
  }
  return w;
}

/** A command, and every command hidden inside it: `sh -c "..."`, `find -exec ...`, and the body of an npm/bun script it runs. */
function expand(c: string[], cwd: string, depth: number, seen: Set<string>): string[][] {
  const w = peel(c);
  if (!w.length) return [];
  const out: string[][] = [w];
  const prog = base(w[0]!);
  if (SHELLS.has(prog)) { const at = w.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a)); const body = at >= 0 ? w[at + 1] : undefined; if (body && depth < 4) for (const sub of shellCommands(body)) out.push(...expand(sub.w, cwd, depth + 1, seen)); }
  if (prog === "find" || prog === "fd") { const at = w.findIndex((a) => a === "-exec" || a === "-execdir" || a === "-x" || a === "--exec"); if (at >= 0 && depth < 4) out.push(...expand(w.slice(at + 1).filter((a) => a !== ";" && a !== "+"), cwd, depth + 1, seen)); }
  if (RUNNERS.has(prog) && depth < 4) {
    // `npm run db:push`, `bun db:push`, `pnpm deploy`: look inside the script of that name.
    const scripts = packageScripts(cwd);
    for (const a of w.slice(1)) {
      if (a.startsWith("-") || a === "run" || a === "run-script" || a === "exec") continue;
      const body = scripts[a];
      if (typeof body === "string" && !seen.has(a)) { seen.add(a); for (const sub of shellCommands(body)) out.push(...expand(sub.w, cwd, depth + 1, seen)); }
      break;
    }
  }
  return out;
}

let pkgCache: { file: string; sig: string; scripts: Record<string, unknown> } | null = null;
function packageScripts(cwd: string): Record<string, unknown> {
  const file = existsSync(join(cwd, "package.json")) ? join(cwd, "package.json") : join(mainCheckout(cwd) ?? cwd, "package.json");
  try {
    const st = statSync(file), sig = `${st.mtimeMs}:${st.size}`;
    if (pkgCache?.file === file && pkgCache.sig === sig) return pkgCache.scripts;
    const j = JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, unknown> };
    pkgCache = { file, sig, scripts: j.scripts && typeof j.scripts === "object" ? j.scripts : {} };
    return pkgCache.scripts;
  } catch { return {}; }
}

/** Does a command-pattern fit this command? Words in order, `*` wildcards; the first word must be the program unless a runner starts it. */
function commandMatches(pattern: string, w: string[], text: string): boolean {
  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) { try { return new RegExp(pattern.slice(1, -1), "i").test(text); } catch { return true; } }
  const pw = pattern.trim().split(/\s+/).filter(Boolean);
  if (!pw.length) return false;
  const eq = (p: string, a: string) => (p.includes("*") || p.includes("?") ? globToRegExp(p).test(a) || globToRegExp(p).test(base(a)) : p === a || p === base(a));
  const args = w.slice(1).filter((a) => !a.startsWith("-"));
  const asProgram = eq(pw[0]!, w[0]!) && inOrder(pw.slice(1), args, eq);
  if (asProgram) return true;
  // `bun run db:push`, `npx drizzle-kit push`, `./node_modules/.bin/drizzle-kit`: a runner passes the pattern's words on.
  return RUNNERS.has(base(w[0]!)) && inOrder(pw, args, eq);
}
function inOrder(pw: string[], args: string[], eq: (p: string, a: string) => boolean): boolean {
  let at = 0;
  for (const p of pw) { let found = false; while (at < args.length) if (eq(p, args[at++]!)) { found = true; break; } if (!found) return false; }
  return true;
}

// ---- git -----------------------------------------------------------------------------------------------------------------------
export function currentBranch(cwd: string): string | null {
  try {
    const dot = join(cwd, ".git");
    const head = statSync(dot).isFile() ? join(resolve(cwd, /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim() ?? ""), "HEAD") : join(dot, "HEAD");
    return /^ref:\s*refs\/heads\/(.+)$/m.exec(readFileSync(head, "utf8"))?.[1]?.trim() ?? null;
  } catch { return null; }
}
const GIT_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
const CHANGES_BRANCH = new Set(["commit", "merge", "rebase", "reset", "cherry-pick", "revert", "am"]);

function gitRefusal(pol: Policy, w: string[], cwd: string): string | null {
  if (!pol.protectedBranches.length || base(w[0]!) !== "git") return null;
  let i = 1;
  while (i < w.length && w[i]!.startsWith("-")) i += GIT_VALUE_FLAGS.has(w[i]!) ? 2 : 1;
  const sub = w[i];
  if (!sub) return null;
  const rest = w.slice(i + 1);
  const args = rest.filter((a) => !a.startsWith("-"));
  const isProt = (name: string) => pol.protectedBranches.some((g) => globToRegExp(g).test(name.replace(/^refs\/heads\//, "")));
  const here = currentBranch(cwd);
  if (sub === "push") {
    if (rest.some((a) => a === "--all" || a === "--mirror")) return "git push --all / --mirror would touch a protected branch";
    const refs = args.slice(1);
    if (!refs.length) return here && isProt(here) ? `you are on ${here}, which is protected` : here ? null : "cannot tell which branch this pushes to";
    for (const r of refs) { const dst = r.replace(/^\+/, "").split(":").pop() ?? ""; if (isProt(dst) || (dst === "HEAD" && here && isProt(here))) return `${dst || r} is protected`; }
    return null;
  }
  if (CHANGES_BRANCH.has(sub) && here && isProt(here)) return `you are on ${here}, which is protected; work on a branch`;
  if (sub === "branch" && rest.some((a) => /^-[a-zA-Z]*[dDmMf][a-zA-Z]*$/.test(a) || a === "--delete" || a === "--move" || a === "--force") && args.some(isProt)) return "that changes a protected branch";
  if ((sub === "checkout" && rest.includes("-B")) || (sub === "switch" && rest.some((a) => a === "-C" || a === "--force-create")) ) return args.some(isProt) ? "that resets a protected branch" : null;
  if (sub === "update-ref" && args.some(isProt)) return "that moves a protected branch";
  return null;
}

// ---- outside the worktree -------------------------------------------------------------------------------------------------------
/** Is a path inside the folder, once symlinks are followed (the deepest part that exists is resolved)? */
function realish(p: string): string {
  let abs = resolve(p);
  const tail: string[] = [];
  while (!existsSync(abs) && dirname(abs) !== abs) { tail.unshift(basename(abs)); abs = dirname(abs); }
  return join(realpathSync(abs), ...tail);
}
export function insideReal(root: string, p: string): boolean {
  if (!insideRoot(root, p)) return false;
  try {
    const realRoot = realish(root);
    const real = realish(resolve(root, p));
    return real === realRoot || real.startsWith(realRoot + sep);
  } catch { return false; }
}
export const WRITE_ALL = new Set(["touch", "mkdir", "rm", "rmdir", "unlink", "chmod", "chown", "chgrp", "tee", "truncate", "shred", "trash", "mv"]);
export const WRITE_LAST = new Set(["cp", "ln", "install", "rsync", "scp"]);
const SAFE_SINK = /^(\/dev\/(null|stderr|stdout|tty)|\d|&\d)$/;

function outsideRefusal(cmds: Cmd[], cwd: string): string | null {
  let dir = resolve(cwd);
  for (const c of cmds) {
    for (const t of c.outs) if (!SAFE_SINK.test(t) && !insideReal(dir, t) ) return `it writes to ${t}`;
    const w = peel(c.w);
    if (!w.length) continue;
    const prog = base(w[0]!);
    const args = w.slice(1).filter((a) => !a.startsWith("-"));
    if (prog === "cd" || prog === "pushd") { const t = args[0]; if (!t || t === "-" || t.startsWith("$") || t.startsWith("~") || !insideReal(dir, t)) dir = resolve("/"); else dir = resolve(dir, t); continue; }
    const tIdx = w.findIndex((a) => a === "-t" || a === "--target-directory");
    const targets = WRITE_ALL.has(prog) ? args : WRITE_LAST.has(prog) ? (tIdx >= 0 && w[tIdx + 1] ? [w[tIdx + 1]!] : args.slice(-1)) : prog === "dd" ? w.filter((a) => a.startsWith("of=")).map((a) => a.slice(3)) : prog === "sed" && w.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place")) ? args.slice(1) : [];
    for (const t of targets) if (!SAFE_SINK.test(t) && (!insideReal(dir, t) || !insideReal(cwd, resolve(dir, t)))) return `it changes ${t}`;
    if (prog === "git") { const gi = w.indexOf("-C"); if (gi > 0 && w[gi + 1] && !insideReal(dir, w[gi + 1]!)) return `it runs git in ${w[gi + 1]}`; }
  }
  return null;
}

// ---- code that builds a file name when it runs -----------------------------------------------------------------------------------
/** Inline code (`python -c`, `node -e`, a heredoc) that opens files AND makes a name up at run time, so no list of words can show which file it reads. */
const FILE_API = /\b(open|readFile\w*|read_text|read_bytes|File\.(read|open)|fs\.|Bun\.file|fopen|file_get_contents|glob|listdir|readdir|scandir|walk|fromfile|loadtxt|read_csv|cat)\b|require\(|import\s/i;
const DYNAMIC_NAME = /(['"]\s*\+|\+\s*['"]|\.join\(|\bjoin\(|\bchr\(|fromCharCode|\bformat\(|\bf['"]|\$\{|%s|\bbase64|b64decode|atob|Buffer\.from|\bdecode\(|\bbytes\(|\bglob\b|listdir|readdir|scandir|\bwalk\(|environ|getenv|process\.env|\bsys\.argv|\bargv\b|\beval\b|\bexec\b|\bgetattr\b|\brot13|\breverse|\[::-1\]|\bvar\s|\blet\s|\bconst\s|^\s*\w+\s*=\s*['"]|;\s*\w+\s*=\s*['"])/m;
const INLINE_FLAG = /^-[a-zA-Z]*[ceEpr]$|^--(eval|print|command|exec)$/;
function opaqueScript(prog: string, w: string[], raw: string): boolean {
  if (!INTERPRETERS.has(prog) && !SHELLS.has(prog)) return false;
  if (["sed", "awk", "gawk", "sqlite3", "psql"].includes(prog)) return false;
  const at = w.findIndex((a, i) => i > 0 && INLINE_FLAG.test(a));
  const code = at >= 0 ? w[at + 1] : /<<-?\s*['"]?\w+/.test(raw) || w.includes("-") ? raw : undefined;
  if (!code) return false;
  return FILE_API.test(code) && DYNAMIC_NAME.test(code);
}

// ---- the check ------------------------------------------------------------------------------------------------------------------
const READ_TOOLS = new Set(["Read", "Grep", "Glob", "NotebookRead", "read_file", "view"]);
const why = (_l: Loaded, what: string) => `Refused by this project's policy (${FILE}): ${what}. This is not a question for the user: do not try another way round it. The project owner can change the policy file.`;

/** Words to match a shell glob such as `.en?` against real file names in a folder (no more than one level, never opening a file). */
function expandGlob(token: string, cwd: string): string[] {
  try {
    const dir = token.includes("/") ? resolve(cwd, token.slice(0, token.lastIndexOf("/") + 1)) : resolve(cwd);
    const re = globToRegExp(token.slice(token.lastIndexOf("/") + 1));
    return readdirSync(dir).filter((n) => re.test(n)).slice(0, 200).map((n) => (token.includes("/") ? token.slice(0, token.lastIndexOf("/") + 1) + n : n));
  } catch { return []; }
}

/** One short line for the notch when the policy refuses something. The agent gets the long reason; you get this. */
export function refusalLine(r: Refusal): string {
  switch (r.rule) {
    case "read": return "Blocked: reading a protected file";
    case "outside": return "Blocked: outside the folder";
    case "branch": return "Blocked: protected branch";
    default: return "Blocked: command not allowed here";
  }
}

/** Does this argument look like a path that leaves the folder? (`..`, an absolute path, `~` or a home variable.) */
function leaves(a: string, cwd: string): boolean {
  if (!a || a.includes("://") || a.startsWith("-") || /^[A-Za-z][\w+.-]*:/.test(a)) return false;
  if (/^(~|\$HOME|\$\{HOME\})/.test(a)) return true;
  if (!a.startsWith("/") && !a.split("/").includes("..")) return false;
  if (SAFE_SINK.test(a)) return false;
  return !insideReal(cwd, a);
}
const PATTERN_FIRST = new Set(["grep", "egrep", "fgrep", "rg", "ag", "sed", "awk", "gawk"]);
/** Code handed to an interpreter that opens files AND works the name out at run time: the name cannot be checked, so it is refused. */
const FILE_API_ARG = /\b(open|read_?file|readFileSync|readFile|File\.(read|open)|fopen|file_get_contents|cat|glob|listdir|scandir|walk|readdir|readdirSync|Dir\.|IO\.read|require\(['"]fs)/i;
const BUILDS_NAME = /['"]\s*(\+|\.)\s*['"]|\bchr\(|fromCharCode|\.join\(|\bjoin\(|\bformat\(|%s|\\x[0-9a-f]{2}|base64|b64decode|\bgetenv|environ|process\.env|\bglob|listdir|scandir|readdir|\bwalk\b|\$\(|`|\bprintf\b|f['"]|\$\{/i;

export function policyDenyWith(l: Loaded, tool: string, input: Json, cwd: string): Refusal | null {
  const pol = l.policy;
  if (!pol) return null;
  try {
    // A file tool: its path.
    const p = typeof (input.file_path ?? input.notebook_path ?? input.path) === "string" ? String(input.file_path ?? input.notebook_path ?? input.path) : null;
    if (READ_TOOLS.has(tool)) {
      for (const cand of [p, typeof input.glob === "string" ? input.glob : null, typeof input.pattern === "string" && tool === "Glob" ? input.pattern : null]) {
        if (!cand) continue;
        const hit = readDenied(pol, cand, cwd);
        if (hit) return { rule: "read", reason: why(l, `reading ${cand} (the policy blocks ${hit})`) };
      }
    }
    if (READ_TOOLS.has(tool) && !pol.allowOutsideWorktree) {
      for (const cand of [p, typeof input.pattern === "string" && tool === "Glob" ? input.pattern : null]) {
        if (cand && leaves(cand, cwd)) return { rule: "outside", reason: why(l, `reading outside the workspace folder (${cand})`) };
      }
    }
    if (EDIT_TOOLS.has(tool) && !pol.allowOutsideWorktree) {
      const ep = editPath(input);
      if (ep === null || !insideReal(cwd, ep)) return { rule: "outside", reason: why(l, `writing outside the workspace folder (${ep ?? "no path given"})`) };
    }
    const command = tool === "Bash" && typeof input.command === "string" ? input.command : null;
    if (command === null) return null;
    const cmds = shellCommands(command);
    const seen = new Set<string>();
    const all = cmds.flatMap((c) => expand(c.w, cwd, 0, seen));
    for (const w of all) {
      const text = w.join(" ");
      const hit = pol.denyCommands.find((pat) => commandMatches(pat, w, text));
      if (hit) return { rule: "command", reason: why(l, `the command "${text.slice(0, 80)}" matches the blocked pattern "${hit}"`) };
      const g = gitRefusal(pol, w, cwd);
      if (g) return { rule: "branch", reason: why(l, `${g}`) };
      if (pol.denyRead.length) {
        const prog = base(w[0]!);
        const interp = INTERPRETERS.has(prog) || SHELLS.has(prog);
        if (interp) {
          for (const a of w.slice(1)) {
            if (a.startsWith("-") || !/[\s()]/.test(a) || a.length < 6) continue;
            if (FILE_API_ARG.test(a) && BUILDS_NAME.test(a)) return { rule: "read", reason: why(l, "Belay cannot tell which file this code opens (it works the name out when it runs), and this project blocks reading some files") };
          }
        }
        if (opaqueScript(prog, w, command)) return { rule: "read", reason: why(l, "Belay cannot tell which file this script reads (it builds the name at run time), and this project blocks reading some files") };
        for (const a of w.slice(1)) {
          const pieces = interp && /[\s"'()]/.test(a) ? a.split(/[\s"'`;,()<>|&=:{}\[\]]+/).filter(Boolean) : [a.replace(/^-[^=]*=/, ""), a.slice(a.lastIndexOf(":") + 1), a.slice(a.lastIndexOf("=") + 1)];
          for (const piece of pieces) {
            if (!piece || (piece.startsWith("-") && !piece.includes("/") && !piece.includes("."))) continue;
            const hits = /[*?[]/.test(piece) ? [piece, ...expandGlob(piece, cwd)] : [piece];
            for (const h of hits) { const m = readDenied(pol, h, cwd); if (m) return { rule: "read", reason: why(l, `reading ${h} (the policy blocks ${m})`) }; }
            if (READERS.has(prog) && /\$|`/.test(piece)) return { rule: "read", reason: why(l, "Belay cannot tell which file this reads (it builds the name at run time), and this project blocks reading some files") };
          }
        }
      }
      if (!pol.allowOutsideWorktree && READERS.has(base(w[0]!))) {
        const rest = w.slice(1).filter((a) => !a.startsWith("-"));
        for (const a of PATTERN_FIRST.has(base(w[0]!)) ? rest.slice(1) : rest) {
          if (leaves(a, cwd)) return { rule: "outside", reason: why(l, `reading outside the workspace folder (${a})`) };
        }
      }
    }
    if (!pol.allowOutsideWorktree) { const o = outsideRefusal(cmds, cwd); if (o) return { rule: "outside", reason: why(l, `a command that writes outside the workspace folder (${o})`) }; }
    // A command the reader could not take apart is not trusted: it is left to the floor and the level, as before.
    return null;
  } catch {
    // Cannot tell what this is: refuse rather than guess (fail closed).
    return { rule: "command", reason: why(l, "Belay could not read that request well enough to check it") };
  }
}

/** The one question every driver asks: is this use refused outright by the project's policy? Null when there is no policy or no rule hits. */
export function policyDeny(tool: string, input: Json, cwd: string): Refusal | null {
  return policyDenyWith(loadPolicy(cwd), tool, input ?? {}, cwd);
}

/** Rules for Claude Code's own `--disallowedTools`, so its built-in Read (which never asks) is refused too. Pattern syntax UNVERIFIED live. */
export function claudeDenyRules(cwd: string): string[] {
  const p = loadPolicy(cwd).policy;
  if (!p) return [];
  const out: string[] = [];
  for (const g of p.denyRead) { const clean = g.replace(/^\.\//, ""); out.push(`Read(**/${clean})`, `Read(${clean})`); }
  for (const c of p.denyCommands) if (!c.startsWith("/") && !/[*?]/.test(c)) out.push(`Bash(${c}:*)`);
  return out.slice(0, 200);
}
