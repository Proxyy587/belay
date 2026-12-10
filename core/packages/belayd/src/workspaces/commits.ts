// What a branch has committed since its base, and one such commit's diff (B-107, the diff pane's "Commits" source). Read-only git, always an
// argv array. The base name is checked before it reaches git so it can never be taken for an option.
import { gitRun } from "./git";

export interface CommitInfo { sha: string; subject: string; author: string; at: string; files: number; added: number; removed: number }
export type CommitsResult = { ok: true; commits: CommitInfo[]; truncated: boolean } | { ok: false; why: string };
export type CommitDiffResult = { ok: true; diff: string; truncated: boolean } | { ok: false; why: string };

const MAX_COMMITS = 100;
const MAX_DIFF = 400_000;

/** A branch or ref name that is safe to hand to git: no leading dash, no "..", only the usual ref characters. */
export const validBase = (b: string) => /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(b) && !b.includes("..");

const SEP = "\x1f";
const END = "\x1e";

export async function listCommits(cwd: string, base: string): Promise<CommitsResult> {
  if (!validBase(base)) return { ok: false, why: "that base branch name is not usable" };
  const fmt = END + ["%H", "%an", "%aI", "%s"].join(SEP);
  const log = await gitRun(["log", "--no-color", "--no-ext-diff", "--numstat", `--format=${fmt}`, `-n`, String(MAX_COMMITS + 1), `${base}..HEAD`, "--"], cwd);
  if (log.code !== 0) return { ok: false, why: `could not compare with ${base}` };
  const commits: CommitInfo[] = [];
  for (const chunk of log.stdout.split(END)) {
    const text = chunk.replace(/^\n+/, "");
    if (!text.trim()) continue;
    const nl = text.indexOf("\n");
    const head = (nl < 0 ? text : text.slice(0, nl)).split(SEP);
    if (head.length < 4 || !/^[0-9a-f]{40,64}$/.test(head[0]!)) continue;
    let added = 0, removed = 0, files = 0;
    for (const row of (nl < 0 ? "" : text.slice(nl + 1)).split("\n")) {
      const m = /^(-|\d+)\t(-|\d+)\t/.exec(row);
      if (!m) continue;
      files++;
      if (m[1] !== "-") { added += Number(m[1]); removed += Number(m[2]); }
    }
    commits.push({ sha: head[0]!, author: head[1]!, at: head[2]!, subject: head.slice(3).join(SEP), files, added, removed });
  }
  return { ok: true, commits: commits.slice(0, MAX_COMMITS), truncated: commits.length > MAX_COMMITS };
}

/** One commit's patch. Only commits that are on the branch since its base can be asked for. */
export async function commitDiff(cwd: string, base: string, sha: string, maxBytes = MAX_DIFF): Promise<CommitDiffResult> {
  if (!validBase(base)) return { ok: false, why: "that base branch name is not usable" };
  if (!/^[0-9a-f]{7,64}$/.test(sha)) return { ok: false, why: "that is not a commit" };
  const range = await gitRun(["rev-list", `${base}..HEAD`, "--"], cwd);
  const full = range.stdout.split("\n").find((l) => l.startsWith(sha));
  if (range.code !== 0 || !full) return { ok: false, why: "that commit is not on this branch" };
  const show = await gitRun(["show", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--format=", full, "--"], cwd);
  if (show.code !== 0) return { ok: false, why: "could not read that commit" };
  const cut = show.stdout.length > maxBytes;
  return { ok: true, diff: cut ? show.stdout.slice(0, maxBytes) : show.stdout, truncated: cut };
}
