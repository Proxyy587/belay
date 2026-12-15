// Merge-back helper (T-47): bring a finished worktree's branch back into its base branch, in one action. It lists the branch's commits,
// merges with `--no-ff` WITHOUT committing in the project folder, runs the checks on that merge result, and only then commits. If a check
// fails or the merge conflicts, the merge is aborted and the project folder is exactly as it was. It never pushes (pushing stays behind
// its own card in gitflow), never rebases and never touches the worktree's own files.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CheckRow, MergePlan, MergeResult } from "@belay/protocol";
import type { Run } from "../workspaces/git";
import type { Result, Workspaces } from "../workspaces/service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

export interface MergeOptions {
  ws: Workspaces;
  git: Run;
  /** Run the checks in this folder and return their results (the server wires the real ones; an empty list = no checks to run). */
  checks: (dir: string) => Promise<CheckRow[]>;
}

export class MergeBack {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private o: MergeOptions) {}

  /** One merge at a time, so two clicks cannot interleave in the same folder. */
  private serial<T>(f: () => Promise<T>): Promise<T> { const p = this.chain.then(f, f); this.chain = p.catch(() => {}); return p; }

  /** The project folder's problems with taking a merge now, in words, or null. `.belay/` files Belay itself keeps do not count as changes. */
  private async folderBlocked(project: string, base: string): Promise<string | null> {
    const g = this.o.git;
    const cur = await g(["symbolic-ref", "--short", "HEAD"], project);
    const here = cur.code === 0 ? cur.stdout.trim() : "";
    if (here !== base) return `The project folder is on ${here || "no branch"}, not ${base}. Switch it back to ${base} first.`;
    if (existsSync(join(project, ".git", "MERGE_HEAD"))) return "The project folder is in the middle of a merge already.";
    const st = await g(["status", "--porcelain=v1", "--untracked-files=normal"], project);
    const dirty = lines(st.stdout).filter((l) => !/^\?\? \.belay\//.test(l));
    if (dirty.length) return `The project folder has ${dirty.length} uncommitted change${dirty.length === 1 ? "" : "s"}. Commit or stash them first, so the merge result can be checked on its own.`;
    return null;
  }

  async plan(workspaceId: string): Promise<Result<MergePlan>> {
    const w = this.o.ws.live(workspaceId);
    if (!w.ok) return w;
    const ws = w.value;
    const project = this.o.ws.project(ws.projectId);
    if (!project) return no("no such project");
    if (ws.local) return no("This workspace works in the project folder itself, so there is no branch to merge back.");
    const g = this.o.git;
    const [log, files, st] = await Promise.all([
      g(["log", "--format=%h%x09%s", "--max-count=100", `${ws.base}..${ws.branch}`], project.path),
      g(["diff", "--name-only", `${ws.base}...${ws.branch}`], project.path),
      g(["status", "--porcelain=v1", "--untracked-files=normal"], ws.path),
    ]);
    if (log.code !== 0) return no(`Could not compare ${ws.branch} with ${ws.base}: ${log.stderr.trim().split("\n")[0]?.slice(0, 160)}`);
    const commits = lines(log.stdout).map((l) => { const [sha, ...rest] = l.split("\t"); return { sha: sha!, subject: rest.join("\t").slice(0, 300) }; });
    const dirty = lines(st.stdout).length;
    let blocked: string | null = null;
    if (!commits.length) blocked = `Nothing to merge: ${ws.branch} has no commits that ${ws.base} lacks.${dirty ? " Its uncommitted changes need committing first." : ""}`;
    else blocked = await this.folderBlocked(project.path, ws.base);
    return ok({ workspaceId, branch: ws.branch, base: ws.base, commits, files: lines(files.stdout).length, dirty, blocked });
  }

  run(workspaceId: string, runChecks: boolean): Promise<Result<MergeResult>> {
    return this.serial(async () => {
      const refused = (message: string, checks: CheckRow[] = []): Result<MergeResult> => ok({ workspaceId, outcome: "refused", message, checks, conflicts: [] });
      const p = await this.plan(workspaceId);
      if (!p.ok) return refused(p.why);
      if (p.value.blocked) return refused(p.value.blocked);
      const ws = this.o.ws.workspace(workspaceId)!;
      const project = this.o.ws.project(ws.projectId)!.path;
      const g = this.o.git;
      const { branch, base } = p.value;

      const m = await g(["merge", "--no-ff", "--no-commit", "--no-edit", "--", branch], project, 60_000);
      const inMerge = existsSync(join(project, ".git", "MERGE_HEAD"));
      const abort = async () => { if (existsSync(join(project, ".git", "MERGE_HEAD"))) await g(["merge", "--abort"], project, 30_000); };
      if (m.code !== 0) {
        const conflicts = lines((await g(["diff", "--name-only", "--diff-filter=U"], project)).stdout).slice(0, 50);
        await abort();
        if (conflicts.length) return ok({ workspaceId, outcome: "conflict", message: `${branch} conflicts with ${base} in ${conflicts.length} file${conflicts.length === 1 ? "" : "s"}. Nothing was merged. Ask the agent to merge ${base} into its branch and resolve them, then try again.`, checks: [], conflicts });
        return refused(`git could not merge: ${(m.stderr || m.stdout).trim().split("\n")[0]?.slice(0, 240) || "unknown error"}`);
      }
      if (!inMerge) return refused(`${branch} is already part of ${base}.`);

      let rows: CheckRow[] = [];
      if (runChecks) {
        try { rows = await this.o.checks(project); } catch (e) { await abort(); return refused(`The checks could not run (${e instanceof Error ? e.message : String(e)}). Nothing was merged.`); }
        const failed = rows.filter((r) => r.state === "fail");
        if (failed.length) {
          await abort();
          return ok({ workspaceId, outcome: "checks-failed", message: `${failed.map((r) => r.name).join(", ")} failed on the merge result, so nothing was merged. ${base} is as it was.`, checks: rows, conflicts: [] });
        }
      }
      const title = ws.title.replace(/\s+/g, " ").trim().slice(0, 120);
      const c = await g(["commit", "--no-edit", "-m", `Merge ${branch} into ${base}`, "-m", title ? `Belay: ${title}` : ""], project, 30_000);
      if (c.code !== 0) { await abort(); return refused(`git could not commit the merge: ${(c.stderr || c.stdout).trim().split("\n")[0]?.slice(0, 240)}`); }
      const sha = (await g(["rev-parse", "--short=9", "HEAD"], project)).stdout.trim();
      const ran = runChecks ? (rows.length ? ` ${rows.filter((r) => r.state === "pass").length} of ${rows.length} checks passed on the result.` : " There were no checks to run.") : " Checks were skipped.";
      return ok({ workspaceId, outcome: "merged", sha, message: `Merged ${branch} into ${base} as ${sha}.${ran} Nothing was pushed.`, checks: rows, conflicts: [] });
    });
  }
}
