// The right panel's git (T-44): branches (list, create, switch, rename), pull, the recent log, a suggested commit message and the
// scripts a project has. Every call is an argv array through the injected runner, never a shell. Refusals are plain words.
// Nothing here talks to the network except `pull` (a fast-forward from the branch's own remote, on your press); pushing stays a card.
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Run } from "./git";
import { validRef } from "./names";
import { parsePorcelain, type PorcelainEntry } from "./parse";

export type Res<T> = { ok: true; value: T } | { ok: false; why: string };
const ok = <T>(value: T): Res<T> => ({ ok: true, value });
const no = (why: string): Res<never> => ({ ok: false, why });

export interface BranchInfo { name: string; current: boolean; upstream: string | null }
export interface LogCommit { sha: string; subject: string; author: string; at: string; pushed: boolean | null }
export interface ScriptChoice { id: string; name: string; source: "package.json" | "Makefile"; command: string }

const PULL_TIMEOUT_MS = 60_000;
const MAX_BRANCHES = 200;
const MAX_LOG = 50;
const SEP = "\x1f";

/** git's own words, made plain. */
export function plainGit(stderr: string): string {
  const t = stderr.trim();
  const first = t.split("\n").find((l) => l.trim() && !/^hint:/i.test(l))?.replace(/^(fatal|error):\s*/i, "").trim() || "git failed";
  if (/already (checked out|used by worktree)|is already checked out at/i.test(t)) return "That branch is open in another workspace. Pick a different one, or work in that workspace.";
  if (/already exists/i.test(t)) return "A branch with that name already exists.";
  if (/not a valid (branch )?name|is not a valid ref|invalid branch name/i.test(t)) return "That is not a usable branch name.";
  if (/not possible to fast-forward|diverging branches|have diverged/i.test(t)) return "Your branch and its remote copy have both moved on, so Belay cannot pull without a merge. Ask your agent to rebase or merge.";
  if (/would be overwritten|local changes/i.test(t)) return "Your uncommitted changes touch files that came in. Commit them first, then pull.";
  if (/could not resolve host|unable to access|could not read from remote|connection (refused|timed out)|network is unreachable/i.test(t)) return "Could not reach the remote. Check your connection.";
  if (/permission denied|authentication failed|could not read username/i.test(t)) return "The remote did not accept your sign-in. Check git's credentials.";
  return first.slice(0, 240);
}

/** A branch name git would accept and that cannot be taken for an option. */
export function validBranchName(n: string): boolean {
  return validRef(n) && !/[\s~^:?*[\\]/.test(n) && !n.includes("@{") && !n.endsWith(".") && !n.includes("//") && n !== "HEAD";
}

export async function listBranches(run: Run, cwd: string): Promise<Res<{ current: string; branches: BranchInfo[] }>> {
  const r = await run(["for-each-ref", "--sort=-committerdate", `--format=%(refname:short)${SEP}%(upstream:short)`, "refs/heads"], cwd);
  if (r.code !== 0) return no(plainGit(r.stderr));
  const head = await run(["symbolic-ref", "--short", "-q", "HEAD"], cwd);
  const current = head.code === 0 ? head.stdout.trim() : "";
  const branches = r.stdout.split("\n").filter(Boolean).slice(0, MAX_BRANCHES).map((l): BranchInfo => {
    const [name, up] = l.split(SEP);
    return { name: name!, current: name === current, upstream: up || null };
  });
  // The current branch first, the rest by most recent work.
  branches.sort((a, b) => Number(b.current) - Number(a.current));
  return ok({ current, branches });
}

/** Tracked files with uncommitted changes (untracked files never block a switch). */
async function dirtyCount(run: Run, cwd: string): Promise<number> {
  const r = await run(["status", "--porcelain", "--untracked-files=no"], cwd);
  return r.stdout.split("\n").filter(Boolean).length;
}

export async function switchBranch(run: Run, cwd: string, name: string): Promise<Res<string>> {
  if (!validBranchName(name)) return no("That is not a usable branch name.");
  const l = await listBranches(run, cwd);
  if (!l.ok) return l;
  if (!l.value.branches.some((b) => b.name === name)) return no("There is no branch with that name here.");
  if (l.value.current === name) return ok(name);
  const n = await dirtyCount(run, cwd);
  if (n > 0) return no(`You have uncommitted changes in ${n} ${n === 1 ? "file" : "files"}. Commit them first, then switch branches.`);
  const r = await run(["switch", name], cwd);
  return r.code === 0 ? ok(name) : no(plainGit(r.stderr));
}

/** A new branch from where you are. Uncommitted work comes along, as it does with `git switch -c`. */
export async function createBranch(run: Run, cwd: string, name: string): Promise<Res<string>> {
  const n = name.trim();
  if (!n) return no("Give the branch a name.");
  if (!validBranchName(n)) return no("That is not a usable branch name. Use letters, numbers, dashes and slashes.");
  const chk = await run(["check-ref-format", "--branch", n], cwd);
  if (chk.code !== 0) return no("That is not a usable branch name.");
  const r = await run(["switch", "-c", n], cwd);
  return r.code === 0 ? ok(n) : no(plainGit(r.stderr));
}

export async function renameBranch(run: Run, cwd: string, name: string): Promise<Res<{ from: string; to: string; hadUpstream: boolean }>> {
  const n = name.trim();
  if (!n) return no("Give the branch a name.");
  if (!validBranchName(n)) return no("That is not a usable branch name. Use letters, numbers, dashes and slashes.");
  const l = await listBranches(run, cwd);
  if (!l.ok) return l;
  const cur = l.value.branches.find((b) => b.current);
  if (!cur) return no("This workspace is not on a branch right now, so there is nothing to rename.");
  if (cur.name === n) return no("That is already its name.");
  const r = await run(["branch", "-m", "--", cur.name, n], cwd);
  return r.code === 0 ? ok({ from: cur.name, to: n, hadUpstream: !!cur.upstream }) : no(plainGit(r.stderr));
}

/** Fast-forward from the branch's own remote copy. Never merges, never rebases, never forces. */
export async function pull(run: Run, cwd: string): Promise<Res<string>> {
  const up = await run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], cwd);
  if (up.code !== 0) return no("This branch has no remote copy yet. Push it first.");
  const r = await run(["pull", "--ff-only", "--no-rebase"], cwd, PULL_TIMEOUT_MS);
  if (r.code !== 0) return no(plainGit(r.stderr || r.stdout));
  return ok(/already up to date/i.test(r.stdout) ? "Already up to date." : "Pulled the latest.");
}

export async function recentLog(run: Run, cwd: string): Promise<Res<{ upstream: string | null; commits: LogCommit[] }>> {
  const log = await run(["log", "--no-color", `-n`, String(MAX_LOG), `--format=%H${SEP}%an${SEP}%aI${SEP}%s`, "--"], cwd);
  if (log.code !== 0) return ok({ upstream: null, commits: [] }); // no commits yet
  const up = await run(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], cwd);
  const upstream = up.code === 0 ? up.stdout.trim() : null;
  let unpushed = new Set<string>();
  if (upstream) {
    const u = await run(["rev-list", "@{upstream}..HEAD", "--"], cwd);
    if (u.code === 0) unpushed = new Set(u.stdout.split("\n").filter(Boolean));
  }
  const commits: LogCommit[] = [];
  for (const l of log.stdout.split("\n")) {
    const p = l.split(SEP);
    if (p.length < 4 || !/^[0-9a-f]{40,64}$/.test(p[0]!)) continue;
    commits.push({ sha: p[0]!, author: p[1]!, at: p[2]!, subject: p.slice(3).join(SEP), pushed: upstream ? !unpushed.has(p[0]!) : null });
  }
  return ok({ upstream, commits });
}

// ---- suggested commit message: a plain summary of what changed, no model call

export function summarize(entries: Pick<PorcelainEntry, "path" | "status">[]): string {
  const n = entries.length;
  if (n === 0) return "";
  const kinds = new Set(entries.map((e) => (e.status === "untracked" || e.status === "added" ? "Add" : e.status === "deleted" ? "Remove" : e.status === "renamed" ? "Rename" : "Update")));
  const verb = kinds.size === 1 ? [...kinds][0]! : "Update";
  const names = entries.map((e) => basename(e.path));
  let msg: string;
  if (n === 1) msg = `${verb} ${names[0]}`;
  else if (n <= 3) msg = `${verb} ${names.slice(0, -1).join(", ")} and ${names[n - 1]}`;
  else {
    const tops = new Set(entries.map((e) => (e.path.includes("/") ? e.path.split("/")[0]! : "")));
    const dir = tops.size === 1 ? [...tops][0]! : "";
    msg = dir ? `${verb} ${dir} (${n} files)` : `${verb} ${n} files`;
  }
  return msg.length > 72 ? `${verb} ${n} files` : msg;
}

/** From what is staged, or everything that changed when nothing is staged (the Commit button commits that). */
export async function suggestMessage(run: Run, cwd: string, onlyStaged: boolean): Promise<Res<string>> {
  const st = await run(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd);
  if (st.code !== 0) return no(plainGit(st.stderr));
  const all = parsePorcelain(st.stdout);
  const staged = all.filter((e) => e.staged);
  const pick = onlyStaged || staged.length > 0 ? staged : all;
  if (pick.length === 0) return no(onlyStaged ? "Nothing is staged yet." : "There is nothing to describe yet.");
  return ok(summarize(pick));
}

// ---- scripts a project has

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,79}$/;

function packageManager(cwd: string): string {
  if (existsSync(join(cwd, "bun.lock")) || existsSync(join(cwd, "bun.lockb"))) return "bun";
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(cwd, "yarn.lock"))) return "yarn";
  return "npm";
}

function readSmall(p: string): string | null {
  try { const s = statSync(p); return s.isFile() && s.size <= 512 * 1024 ? readFileSync(p, "utf8") : null; } catch { return null; }
}

/** package.json scripts and Makefile targets, as named choices. Only names that are safe to hand to a runner. */
export function listScripts(cwd: string): ScriptChoice[] {
  const out: ScriptChoice[] = [];
  const pkg = readSmall(join(cwd, "package.json"));
  if (pkg) {
    try {
      const j = JSON.parse(pkg) as { scripts?: Record<string, unknown> };
      const pm = packageManager(cwd);
      for (const name of Object.keys(j.scripts ?? {}).slice(0, 40)) {
        if (!SAFE_NAME.test(name) || typeof j.scripts![name] !== "string") continue;
        out.push({ id: `pkg:${name}`, name, source: "package.json", command: `${pm} run ${name}` });
      }
    } catch { /* not JSON: no scripts */ }
  }
  const mk = readSmall(join(cwd, "Makefile")) ?? readSmall(join(cwd, "makefile"));
  if (mk) {
    const seen = new Set<string>();
    for (const line of mk.split("\n")) {
      const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?![=:])/.exec(line);
      if (!m || seen.has(m[1]!) || !SAFE_NAME.test(m[1]!)) continue;
      seen.add(m[1]!);
      if (seen.size > 40) break;
      out.push({ id: `make:${m[1]}`, name: m[1]!, source: "Makefile", command: `make ${m[1]}` });
    }
  }
  return out;
}

/** The shell text for a listed script, found again by id here so a client can never supply its own command. */
export function scriptById(cwd: string, id: string): { choice: ScriptChoice; shell: string } | null {
  const choice = listScripts(cwd).find((s) => s.id === id);
  return choice ? { choice, shell: choice.command } : null;
}
