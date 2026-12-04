// GitHub issues through the user's own `gh` (ADR 0004: Belay never reads or stores a GitHub token; gh holds the login).
// Everything is an argv array, never a shell. Output shapes are from gh's documented `--json` fields. UNVERIFIED against a live GitHub.
import type { Issue, IssueComment, IssueDetail, IssueFilter, SourceState } from "@belay/protocol";
import type { Run } from "../workspaces/git";

export type Got<T> = { ok: true; value: T } | { ok: false; state: SourceState };
const SRC = "github" as const;
const st = (state: SourceState["state"], note: string, account: string | null = null): SourceState => ({ source: SRC, state, note, account });

/** One calm line per failure of gh, mapped from its exit code and message. */
export function ghFailure(code: number, stderr: string): SourceState {
  const e = stderr.toLowerCase();
  if (code === 127 || e.includes("gh is not installed")) return st("missing", "GitHub's gh tool is not installed. Install it with Homebrew, then try again.");
  if (e.includes("gh auth login") || e.includes("not logged in") || e.includes("authentication") || e.includes("http 401") || e.includes("bad credentials")) return st("not-signed-in", "gh is not signed in to GitHub. Run gh auth login in a terminal, then try again.");
  if (/(could not resolve host|error connecting|dial tcp|no such host|timeout|timed out|network is unreachable|offline)/.test(e)) return st("offline", "Can't reach GitHub right now. Check the connection and try again.");
  if (e.includes("could not resolve to a repository") || e.includes("not found") || e.includes("http 404")) return st("error", "GitHub can't find that repository or issue, or gh can't see it.");
  return st("error", `GitHub said: ${(stderr.trim().split("\n")[0] ?? "it failed").slice(0, 160)}`);
}

const LIST_FIELDS = "number,title,state,labels,assignees,author,url,updatedAt,comments";
const SEARCH_FIELDS = "number,title,state,labels,assignees,author,url,updatedAt,commentsCount,repository";

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const names = (v: unknown, key: string) => arr(v).map((x) => String(x?.[key] ?? "")).filter(Boolean).slice(0, 20).map((s) => s.slice(0, 80));

/** A `gh issue list|view|search --json` row into our Issue. `repo` is the repository when gh does not say (issue list). */
export function parseIssue(j: any, repo: string | null): Issue | null {
  if (!j || typeof j.number !== "number") return null;
  const r = repo ?? (typeof j.repository?.nameWithOwner === "string" ? j.repository.nameWithOwner : null);
  if (!r || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(r)) return null;
  const closed = String(j.state ?? "").toUpperCase() === "CLOSED";
  const n = typeof j.commentsCount === "number" ? j.commentsCount : Array.isArray(j.comments) ? j.comments.length : typeof j.comments?.totalCount === "number" ? j.comments.totalCount : 0;
  return {
    ref: `github:${r}#${j.number}` as Issue["ref"], source: SRC, key: `${r}#${j.number}`, title: String(j.title ?? "").slice(0, 400),
    url: String(j.url ?? "").slice(0, 1000), status: closed ? "Closed" : "Open", state: closed ? "closed" : "open",
    assignees: names(j.assignees, "login"), labels: names(j.labels, "name"), project: r,
    author: j.author?.login ? String(j.author.login).slice(0, 80) : null, updatedAt: String(j.updatedAt ?? "").slice(0, 40), comments: n,
  };
}

function parseList(stdout: string, repo: string | null): Issue[] | null {
  let j: unknown;
  try { j = JSON.parse(stdout); } catch { return null; }
  if (!Array.isArray(j)) return null;
  return j.flatMap((x) => { const i = parseIssue(x, repo); return i ? [i] : []; });
}

const unreadable = () => st("error", "GitHub's answer was not something Belay could read.");

export class GitHubIssues {
  constructor(private gh: Run, private cwd: string) {}

  /** Signed in? `gh auth status` exits non-zero when not; the account name is read from its text when present. */
  async status(): Promise<SourceState> {
    const r = await this.gh(["auth", "status"], this.cwd);
    if (r.code !== 0) return ghFailure(r.code, r.stderr + r.stdout);
    const m = (r.stdout + r.stderr).match(/account\s+([A-Za-z0-9-]+)/);
    return st("ready", "", m?.[1] ?? null);
  }

  /** Issues for the filter. `repos` are the repositories of the user's projects. With none to look in, it searches what is assigned to you. */
  async list(f: IssueFilter, repos: string[]): Promise<Got<Issue[]>> {
    const scoped = f.project && f.project.includes("/") ? [f.project] : repos;
    if (scoped.length === 0) {
      const argv = ["search", "issues", ...(f.query ? [f.query] : []), f.assignedToMe ? "--assignee=@me" : "--involves=@me", ...(f.status === "all" ? [] : [`--state=${f.status}`]), "--sort=updated", "--limit=50", "--json", SEARCH_FIELDS];
      const r = await this.gh(argv, this.cwd);
      if (r.code !== 0) return { ok: false, state: ghFailure(r.code, r.stderr) };
      const l = parseList(r.stdout, null);
      return l ? { ok: true, value: l } : { ok: false, state: unreadable() };
    }
    const out: Issue[] = [];
    for (const repo of scoped.slice(0, 8)) {
      const argv = ["issue", "list", "-R", repo, "--state", f.status, "--limit", "50", "--json", LIST_FIELDS, ...(f.assignedToMe ? ["--assignee", "@me"] : []), ...(f.query ? ["--search", f.query] : [])];
      const r = await this.gh(argv, this.cwd);
      if (r.code !== 0) return { ok: false, state: ghFailure(r.code, r.stderr) };
      const l = parseList(r.stdout, repo);
      if (!l) return { ok: false, state: unreadable() };
      out.push(...l);
    }
    out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { ok: true, value: out.slice(0, 100) };
  }

  async get(ref: string): Promise<Got<IssueDetail>> {
    const m = ref.match(/^github:(.+)#(\d+)$/);
    if (!m) return { ok: false, state: st("error", "That is not a GitHub issue.") };
    const r = await this.gh(["issue", "view", m[2]!, "-R", m[1]!, "--json", `${LIST_FIELDS},body`], this.cwd);
    if (r.code !== 0) return { ok: false, state: ghFailure(r.code, r.stderr) };
    let j: any;
    try { j = JSON.parse(r.stdout); } catch { return { ok: false, state: unreadable() }; }
    const issue = parseIssue(j, m[1]!);
    if (!issue) return { ok: false, state: unreadable() };
    const all = arr(j.comments);
    const comments: IssueComment[] = all.slice(-30).map((c) => ({ author: String(c?.author?.login ?? "someone").slice(0, 80), body: String(c?.body ?? "").slice(0, 8000), at: String(c?.createdAt ?? "").slice(0, 40) }));
    return { ok: true, value: { issue: { ...issue, comments: all.length }, body: String(j.body ?? "").slice(0, 40_000), comments, commentsShown: comments.length } };
  }
}
