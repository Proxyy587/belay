// The pull requests page: your open PRs and the ones waiting on you, for every project that lives on GitHub, through the user's own `gh`.
// Read-only. Merging, closing and creating stay behind cards (gitflow.ts). Opening one into review fetches its head (inbound only).
import type { PrListItem, PrListProblem } from "@belay/protocol";
import type { Run } from "./git";
import { githubRepo, mergeableOf, parseChecks, reviewOf, type GitFlow } from "./gitflow";
import { parsePrRef } from "./parse";
import type { Result, Workspaces } from "./service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });
const first = (s: string) => s.trim().split("\n")[0]?.slice(0, 300) || "it failed";

const FIELDS = "number,url,title,isDraft,reviewDecision,mergeable,statusCheckRollup,headRefName,baseRefName,updatedAt,author";
const MAX_PROJECTS = 12;
const PER_LIST = 30;
const OFFLINE = /could not resolve host|no such host|dial tcp|network is unreachable|connection (refused|reset|timed out)|timeout|timed out|offline|tls handshake|i\/o timeout|EOF/i;

/** One `gh pr list --json` answer into our rows (without project or flags). UNVERIFIED against live gh output. */
export function parseList(json: string): Omit<PrListItem, "projectId" | "projectName" | "repo" | "mine" | "reviewRequested" | "workspaceId">[] | null {
  let j: unknown;
  try { j = JSON.parse(json); } catch { return null; }
  if (!Array.isArray(j)) return null;
  return j.flatMap((p: any) => {
    if (!p || typeof p.number !== "number") return [];
    const { checks, checksState } = parseChecks(p.statusCheckRollup);
    return [{
      number: p.number, url: String(p.url ?? "").slice(0, 1000), title: String(p.title ?? "").slice(0, 400),
      author: String(p.author?.login ?? "").slice(0, 100),
      headBranch: String(p.headRefName ?? "").slice(0, 300), baseBranch: String(p.baseRefName ?? "").slice(0, 300),
      draft: p.isDraft === true, review: reviewOf(p.reviewDecision), mergeable: mergeableOf(p.mergeable),
      checks, checksState, updatedAt: String(p.updatedAt ?? "").slice(0, 40),
    }];
  });
}

export interface PullsOptions { ws: Workspaces; git: Run; gh: Run; flow: GitFlow }

export class Pulls {
  constructor(private o: PullsOptions) {}

  private async repoOf(path: string): Promise<{ remote: string; repo: string } | null> {
    const names = (await this.o.git(["remote"], path)).stdout.split("\n").map((s) => s.trim()).filter((n) => /^[A-Za-z0-9._-]+$/.test(n) && !n.startsWith("-"));
    const remote = names.includes("origin") ? "origin" : names[0];
    if (!remote) return null;
    // The configured address as written (not git's rewritten one), the same one the user sees in .git/config.
    const url = (await this.o.git(["config", "--get", `remote.${remote}.url`], path)).stdout;
    const repo = githubRepo(url);
    return repo ? { remote, repo } : null;
  }

  /** The workspace (not archived) that made or reviews this PR: same project and branch, or the review branch Belay made for it. */
  private linked(projectId: string, number: number, head: string): string | null {
    const w = this.o.ws.list().workspaces.find((x) => !x.archived && x.projectId === projectId && (x.branch === `belay/pr-${number}` || x.branch.startsWith(`belay/pr-${number}-`) || (head && x.branch === head)));
    return w?.id ?? null;
  }

  async list(): Promise<{ items: PrListItem[]; problem: PrListProblem; note: string | null; at: string }> {
    const at = new Date().toISOString();
    const done = (items: PrListItem[], problem: PrListProblem, note: string | null = null) => ({ items, problem, note, at });
    const { projects } = this.o.ws.list();
    if (projects.length === 0) return done([], "no-projects");
    const gh = await this.o.flow.ghState(true, projects[0]!.path);
    if (!gh.installed) return done([], "no-gh");
    if (!gh.authed) return done([], "signed-out");

    const targets = (await Promise.all(projects.slice(0, MAX_PROJECTS).map(async (p) => ({ p, r: await this.repoOf(p.path) })))).flatMap((t) => (t.r ? [{ p: t.p, repo: t.r.repo }] : []));
    if (targets.length === 0) return done([], "no-github-projects");

    let offline = false as boolean;
    let failed = null as string | null;
    const ask = async (repo: string, cwd: string, extra: string[]) => {
      const r = await this.o.gh(["pr", "list", "--repo", repo, "--state", "open", "--limit", String(PER_LIST), "--json", FIELDS, ...extra], cwd);
      if (r.code !== 0) { if (OFFLINE.test(r.stderr)) offline = true; else failed = first(r.stderr); return null; }
      return parseList(r.stdout) ?? (failed = "gh answered in a shape Belay does not know", null);
    };
    const rows = new Map<string, PrListItem>();
    await Promise.all(targets.map(async ({ p, repo }) => {
      const [mine, review] = await Promise.all([ask(repo, p.path, ["--author", "@me"]), ask(repo, p.path, ["--search", "review-requested:@me"])]);
      for (const [list, flag] of [[mine, "mine"], [review, "reviewRequested"]] as const) {
        for (const it of list ?? []) {
          const key = `${repo}#${it.number}`;
          const row = rows.get(key) ?? { ...it, projectId: p.id, projectName: p.name, repo, mine: false, reviewRequested: false, workspaceId: this.linked(p.id, it.number, it.headBranch) };
          row[flag] = true;
          rows.set(key, row);
        }
      }
    }));
    const items = [...rows.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 300);
    if (items.length === 0 && offline) return done([], "offline");
    if (items.length === 0 && failed) return done([], "failed", failed);
    return done(items, "none", offline ? "Some projects could not be reached." : failed);
  }

  /** A pull request given as "42", "#42" or a GitHub address. An address finds its own project; a number needs one. Reads only. */
  async openRef(ref: string, projectId?: string): Promise<Result<{ workspaceId: string; created: boolean }>> {
    const parsed = parsePrRef(ref);
    if (!parsed) return no("give a pull request number or a github.com pull request address");
    let id = projectId;
    if (parsed.repo) {
      const want = parsed.repo.toLowerCase();
      const hits: string[] = [];
      for (const p of this.o.ws.list().projects) {
        if (projectId && p.id !== projectId) continue;
        const r = await this.repoOf(p.path);
        if (r && r.repo.toLowerCase() === want) hits.push(p.id);
      }
      if (hits.length === 0) return no(`${parsed.repo} is not one of your projects: add its folder first`);
      id = hits[0];
    }
    if (!id) return no("say which project that pull request number belongs to");
    return this.open(id, parsed.number);
  }

  /** The workspace that already holds this PR, or a new one made from it. Only reads from GitHub. */
  async open(projectId: string, number: number): Promise<Result<{ workspaceId: string; created: boolean }>> {
    const project = this.o.ws.project(projectId);
    if (!project) return no("no such project");
    const r = await this.repoOf(project.path);
    if (!r) return no("this project is not on GitHub");
    const gh = await this.o.flow.ghState(false, project.path);
    if (!gh.installed || !gh.authed) return no("gh is not ready: run gh auth login in Terminal");
    const v = await this.o.gh(["pr", "view", String(number), "--repo", r.repo, "--json", "headRefName,baseRefName,title,state"], project.path);
    if (v.code !== 0) return no(OFFLINE.test(v.stderr) ? "could not reach GitHub" : first(v.stderr));
    let j: any;
    try { j = JSON.parse(v.stdout); } catch { return no("gh answered in a shape Belay does not know"); }
    if (String(j?.state ?? "").toUpperCase() !== "OPEN") return no("that pull request is no longer open");
    const have = this.linked(projectId, number, String(j.headRefName ?? ""));
    if (have && this.o.ws.live(have).ok) return ok({ workspaceId: have, created: false });
    const made = await this.o.ws.createFromPull(projectId, r.remote, number, String(j.baseRefName ?? ""), String(j.title ?? "").slice(0, 120));
    return made.ok ? ok({ workspaceId: made.value.id, created: true }) : made;
  }
}
