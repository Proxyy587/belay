// Push, pull request, merge: the outward half of git. Nothing here runs because something asked; it runs because the user answered.
//
// Shape (ADR 0005, ADR 0011): `propose` only builds a PendingAction (the exact commands, in words) and keeps the argv it
// will run. `answer(actionId, true)` is the only way those argv run, and it is reachable only from the shell's socket
// request. The agent's git tools call `propose` too (tools/git.ts), so there is one gate, and an agent can never answer.
// Everything is argv arrays (no shell). `gh` is optional: without it the PR step becomes "open the compare page".
import type { GhState, PendingAction, PendingKind, PrInfo, Workspace } from "@belay/protocol";
import { spawn } from "bun";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { searchDirs } from "../engines/detect";
import { osId } from "../platform";
import { binaryNames } from "../platform/binaries";
import { randomAlnum, validBranch, validRef } from "./names";
import type { Run, RunResult } from "./git";
import type { Result, Workspaces } from "./service";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });
const first = (s: string) => s.trim().split("\n")[0]?.slice(0, 300) || "it failed";

export const GH_TIMEOUT_MS = 30_000;
export const PUSH_TIMEOUT_MS = 120_000;

/** Find `gh` the way engines are found (GUI apps have a short PATH) and run it with an argv array, never a shell. */
export function makeGhRun(env: Record<string, string | undefined>, home: string, dirs?: string[]): Run {
  const search = dirs ?? searchDirs(env, home);
  return async (argv, cwd) => {
    const bin = search.flatMap((d) => binaryNames(osId(), "gh").map((f) => join(d, f))).find((p) => existsSync(p));
    if (!bin) return { code: 127, stdout: "", stderr: "gh is not installed" };
    const proc = spawn([bin, ...argv], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0" } });
    const timer = setTimeout(() => proc.kill(), GH_TIMEOUT_MS);
    try {
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      return { code, stdout, stderr };
    } catch (e) { return { code: 127, stdout: "", stderr: String(e) }; } finally { clearTimeout(timer); }
  };
}

/** `https://github.com/o/r(.git)`, `git@github.com:o/r.git`, `ssh://git@github.com/o/r.git` into "o/r"; anything else is not GitHub. */
export function githubRepo(url: string): string | null {
  const m = url.trim().match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/);
  return m ? m[1]! : null;
}

export function compareUrl(repo: string, base: string, head: string, title?: string, body?: string): string {
  const seg = (b: string) => b.split("/").map(encodeURIComponent).join("/");
  const q = ["expand=1", title ? `title=${encodeURIComponent(title)}` : "", body ? `body=${encodeURIComponent(body.slice(0, 4000))}` : ""].filter(Boolean).join("&");
  return `https://github.com/${repo}/compare/${seg(base)}...${seg(head)}?${q}`;
}

type CheckState = "pass" | "fail" | "pending" | "skipped";
/** Both check shapes gh may report (check runs, status contexts) into our small list. UNVERIFIED against a live GitHub. */
export function parseChecks(rollup: unknown): { checks: { name: string; state: CheckState; link?: string }[]; checksState: "pass" | "fail" | "pending" | "none" } {
  const checks = (Array.isArray(rollup) ? rollup : []).slice(0, 100).map((c: any) => {
    const link = [c?.detailsUrl, c?.targetUrl].find((u) => typeof u === "string" && u.startsWith("https://"));
    const name = String(c?.name ?? c?.context ?? "check").slice(0, 200);
    const raw = String(c?.conclusion || c?.state || c?.status || "").toUpperCase();
    let state: CheckState = "pending";
    if (["SUCCESS", "NEUTRAL"].includes(raw)) state = "pass";
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(raw)) state = "fail";
    else if (["SKIPPED", "STALE"].includes(raw)) state = "skipped";
    return { name, state, ...(link ? { link: String(link).slice(0, 1000) } : {}) };
  });
  const checksState = checks.length === 0 ? "none" : checks.some((c) => c.state === "fail") ? "fail" : checks.some((c) => c.state === "pending") ? "pending" : "pass";
  return { checks, checksState };
}
export const reviewOf = (v: unknown): PrInfo["review"] => {
  const rd = String(v ?? "").toUpperCase();
  return rd === "APPROVED" ? "approved" : rd === "CHANGES_REQUESTED" ? "changes-requested" : rd === "REVIEW_REQUIRED" ? "review-required" : "none";
};
export const mergeableOf = (v: unknown): PrInfo["mergeable"] => {
  const mg = String(v ?? "").toUpperCase();
  return mg === "MERGEABLE" ? "yes" : mg === "CONFLICTING" ? "no" : "unknown";
};

/** `gh pr view --json ...` into our PrInfo. */
export function parsePr(json: string): PrInfo | null {
  let j: any;
  try { j = JSON.parse(json); } catch { return null; }
  if (!j || typeof j.number !== "number") return null;
  const { checks, checksState } = parseChecks(j.statusCheckRollup);
  const st = String(j.state ?? "").toUpperCase();
  return {
    number: j.number, url: String(j.url ?? "").slice(0, 1000), title: String(j.title ?? "").slice(0, 400),
    state: st === "MERGED" ? "merged" : st === "CLOSED" ? "closed" : "open",
    draft: j.isDraft === true,
    review: reviewOf(j.reviewDecision),
    mergeable: mergeableOf(j.mergeable),
    checks, checksState,
    behind: String(j.mergeStateStatus ?? "").toUpperCase() === "BEHIND",
    baseBranch: typeof j.baseRefName === "string" ? j.baseRefName.slice(0, 300) : "",
  };
}

const PR_FIELDS = "number,url,title,state,isDraft,reviewDecision,mergeable,mergeStateStatus,baseRefName,statusCheckRollup";
type Method = "merge" | "squash" | "rebase";
const METHOD_WORDS: Record<Method, string> = { merge: "merge commits", squash: "squash merges", rebase: "rebase merges" };

interface Pending {
  action: PendingAction;
  /** HEAD when the card was made. A card describes this commit; if it moved, the answer is refused. */
  head: string | null;
  tool: "git" | "gh" | "none" | "exec";
  argv: string[];
  cwd: string;
  url?: string;
  timeoutMs?: number;
  /** tool "exec": what runs on Allow (ports.ts stops a process). It re-checks its own facts. */
  exec?: () => Promise<{ ok: boolean; message: string }>;
}

export interface GitFlowOptions {
  ws: Workspaces;
  git: Run;
  gh: Run;
  /** Called when a card is made (the server pushes it to the shell). */
  onPending: (a: PendingAction) => void;
  now?: () => Date;
  /** Projects on GitLab, Bitbucket, Forgejo/Gitea or Azure DevOps (hosts/flow.ts). Each answers null for a workspace that is not theirs, so `gh` is only ever used on GitHub. */
  hosts?: {
    status(id: string): Promise<Result<{ id: string; gh: GhState; pr: PrInfo | null; compareUrl: string | null; note: string | null; host?: string }> | null>;
    propose(id: string, req: Proposal, origin: "you" | "agent"): Promise<Result<PendingAction> | null>;
  };
  ttlMs?: number;
  ghTtlMs?: number;
}

export interface Proposal {
  action: "push" | "pr.create" | "pr.merge" | "pr.close";
  title?: string; body?: string; base?: string; draft?: boolean; method?: "merge" | "squash" | "rebase";
}

export interface Done { actionId: string; workspaceId: string; kind: PendingKind; ok: boolean; message: string; url?: string }

export class GitFlow {
  private pending = new Map<string, Pending>();
  private ghCache: { at: number; state: GhState } | null = null;
  private now: () => Date;
  private ttl: number;
  private ghTtl: number;
  constructor(private o: GitFlowOptions) {
    this.now = o.now ?? (() => new Date());
    this.ttl = o.ttlMs ?? 10 * 60_000;
    this.ghTtl = o.ghTtlMs ?? 20_000;
  }

  pendingList(): PendingAction[] { this.sweep(); return [...this.pending.values()].map((p) => p.action); }
  private sweep() { const t = this.now().getTime(); for (const [id, p] of this.pending) if (Date.parse(p.action.expiresAt) <= t) this.pending.delete(id); }

  async ghState(refresh = false, cwd = process.cwd()): Promise<GhState> {
    if (!refresh && this.ghCache && Date.now() - this.ghCache.at < this.ghTtl) return this.ghCache.state;
    const v = await this.o.gh(["--version"], cwd);
    let state: GhState = { installed: v.code === 0, authed: false };
    if (state.installed) state = { installed: true, authed: (await this.o.gh(["auth", "status"], cwd)).code === 0 };
    this.ghCache = { at: Date.now(), state };
    return state;
  }

  private async branchOf(cwd: string): Promise<string | null> {
    const r = await this.o.git(["symbolic-ref", "--short", "HEAD"], cwd);
    const b = r.code === 0 ? r.stdout.trim() : "";
    return b && validRef(b) ? b : null;
  }
  private async head(cwd: string): Promise<string | null> {
    const r = await this.o.git(["rev-parse", "HEAD"], cwd);
    return r.code === 0 ? r.stdout.trim() : null;
  }
  private async remote(cwd: string): Promise<string | null> {
    const r = await this.o.git(["remote"], cwd);
    const names = r.stdout.split("\n").map((s) => s.trim()).filter((n) => /^[A-Za-z0-9._-]+$/.test(n) && !n.startsWith("-"));
    return names.includes("origin") ? "origin" : names[0] ?? null;
  }
  private async upstream(cwd: string): Promise<string | null> {
    const r = await this.o.git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], cwd);
    return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  }
  /** Commits on HEAD the remote does not have (against its upstream, else against everything the remote has). */
  private async unpushed(cwd: string, remote: string): Promise<number> {
    const up = await this.upstream(cwd);
    const r = up ? await this.o.git(["rev-list", "--count", `${up}..HEAD`], cwd) : await this.o.git(["rev-list", "--count", "HEAD", "--not", `--remotes=${remote}`], cwd);
    return r.code === 0 ? Number(r.stdout.trim()) || 0 : 0;
  }

  /** Which merge methods the repository allows, from `gh repo view`. Anything unreadable allows all (GitHub itself still refuses). UNVERIFIED shape. */
  async mergeMethods(cwd: string): Promise<Record<Method, boolean>> {
    const all = { merge: true, squash: true, rebase: true };
    const r = await this.o.gh(["repo", "view", "--json", "mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed"], cwd);
    if (r.code !== 0) return all;
    try {
      const j = JSON.parse(r.stdout);
      if (!j || typeof j !== "object" || Array.isArray(j)) return all;
      const out = { merge: j.mergeCommitAllowed !== false, squash: j.squashMergeAllowed !== false, rebase: j.rebaseMergeAllowed !== false };
      return out.merge || out.squash || out.rebase ? out : all;
    } catch { return all; }
  }

  /** The PR of this branch as `gh` sees it. null: none (or gh missing). */
  async prOf(cwd: string): Promise<Result<PrInfo | null>> {
    const r = await this.o.gh(["pr", "view", "--json", PR_FIELDS], cwd);
    if (r.code === 0) return ok(parsePr(r.stdout));
    if (/no pull requests? found/i.test(r.stderr)) return ok(null);
    return no(first(r.stderr));
  }

  async prStatus(id: string): Promise<Result<{ id: string; gh: GhState; pr: PrInfo | null; compareUrl: string | null; note: string | null; host?: string }>> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    const hosted = await this.o.hosts?.status(id);
    if (hosted) return hosted;
    const cwd = w.value.path;
    const gh = await this.ghState(false, cwd);
    let pr: PrInfo | null = null;
    let note: string | null = null;
    if (!gh.installed) note = "gh is not installed: Belay will open the compare page instead";
    else if (!gh.authed) note = "gh is not signed in: run gh auth login in Terminal for checks and merging";
    else { const p = await this.prOf(cwd); if (p.ok) pr = p.value; else note = p.why; }
    let url: string | null = null;
    if (!pr) {
      const branch = await this.branchOf(cwd);
      const remote = await this.remote(cwd);
      const repo = remote ? githubRepo((await this.o.git(["remote", "get-url", remote], cwd)).stdout) : null;
      if (branch && repo && validRef(w.value.base)) url = compareUrl(repo, w.value.base, branch);
    }
    return ok({ id, gh, pr, compareUrl: url, note });
  }

  private card(w: Workspace, kind: PendingKind, origin: "you" | "agent", title: string, lines: string[], p: Omit<Pending, "action">): PendingAction {
    this.sweep();
    // One live card per workspace and kind: a newer ask replaces the older one.
    for (const [id, old] of this.pending) if (old.action.workspaceId === w.id && old.action.kind === kind) this.pending.delete(id);
    if (this.pending.size >= 40) throw new Error("too many cards waiting");
    const t = this.now();
    const action: PendingAction = { id: `act-${randomAlnum(16)}`, workspaceId: w.id, kind, origin, title, lines, createdAt: t.toISOString(), expiresAt: new Date(t.getTime() + this.ttl).toISOString() };
    this.pending.set(action.id, { action, ...p });
    this.o.onPending(action);
    return action;
  }

  /** A card for something that is not git or gh (stopping a dev server). Same gate: `exec` runs only from `answer(allow)`. */
  proposeExec(id: string, kind: PendingKind, origin: "you" | "agent", title: string, lines: string[], exec: () => Promise<{ ok: boolean; message: string }>): Result<PendingAction> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    try { return ok(this.card(w.value, kind, origin, title, lines, { head: null, tool: "exec", argv: [], cwd: w.value.path, exec })); } catch (e) { return no(e instanceof Error ? e.message : "could not make the card"); }
  }

  /** A card for one `gh` call built elsewhere (review threads). Same gate: the argv runs only from `answer(allow)`, once, exactly as shown. */
  proposeGh(id: string, kind: PendingKind, origin: "you" | "agent", title: string, lines: string[], argv: string[]): Result<PendingAction> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    try { return ok(this.card(w.value, kind, origin, title, lines, { head: null, tool: "gh", argv, cwd: w.value.path })); } catch (e) { return no(e instanceof Error ? e.message : "could not make the card"); }
  }

  /** Build the card. Nothing runs. The only side effects are read-only git/gh questions. */
  async propose(id: string, req: Proposal, origin: "you" | "agent"): Promise<Result<PendingAction>> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    const hosted = await this.o.hosts?.propose(id, req, origin);
    if (hosted) return hosted;
    const cwd = w.value.path;
    const branch = await this.branchOf(cwd);
    if (!branch) return no("this workspace is not on a branch (detached HEAD)");
    const head = await this.head(cwd);
    if (!head) return no("this workspace has no commits yet");

    if (req.action === "push") {
      const remote = await this.remote(cwd);
      if (!remote) return no("this project has no remote to push to");
      const n = await this.unpushed(cwd, remote);
      if (n === 0 && (await this.upstream(cwd))) return no("everything is already pushed");
      const dirty = (await this.o.git(["status", "--porcelain"], cwd)).stdout.trim().length > 0;
      const argv = ["push", "--set-upstream", remote, branch];
      const lines = [`git ${argv.join(" ")}`, `Sends ${n} ${n === 1 ? "commit" : "commits"} on ${branch} to ${remote}. Nothing is forced.`];
      if (dirty) lines.push("Uncommitted changes are not sent.");
      return ok(this.card(w.value, "push", origin, `Push ${branch} to ${remote}`, lines, { head, tool: "git", argv, cwd, timeoutMs: PUSH_TIMEOUT_MS }));
    }

    if (req.action === "pr.create") {
      const title = (req.title ?? "").trim();
      if (!title) return no("give the pull request a title");
      const base = (req.base ?? w.value.base).trim();
      if (!validRef(base)) return no("that base branch name is not allowed");
      if (base === branch) return no("this branch is the base branch: there is nothing to compare");
      const remote = await this.remote(cwd);
      if (!remote) return no("this project has no remote");
      if (!(await this.upstream(cwd))) return no("push the branch first: the pull request needs it on the remote");
      const n = await this.unpushed(cwd, remote);
      if (n > 0) return no(`${n} ${n === 1 ? "commit is" : "commits are"} not pushed yet: push first`);
      const body = req.body ?? "";
      const gh = await this.ghState(false, cwd);
      if (gh.installed && gh.authed) {
        const existing = await this.prOf(cwd);
        if (existing.ok && existing.value && existing.value.state === "open") return no(`pull request #${existing.value.number} is already open for this branch`);
        const argv = ["pr", "create", "--title", title, "--body", body, "--base", base, "--head", branch, ...(req.draft ? ["--draft"] : [])];
        const lines = [`gh pr create --title ${JSON.stringify(title)} --base ${base} --head ${branch}${req.draft ? " --draft" : ""}`, `Opens a ${req.draft ? "draft " : ""}pull request on GitHub into ${base}.`];
        if (body.trim()) lines.push(`Description: ${body.trim().slice(0, 300)}`);
        return ok(this.card(w.value, "pr.create", origin, `Create a pull request into ${base}`, lines, { head, tool: "gh", argv, cwd }));
      }
      const repo = githubRepo((await this.o.git(["remote", "get-url", remote], cwd)).stdout);
      if (!repo) return no("gh is not available and the remote is not on GitHub, so there is no page to open");
      const url = compareUrl(repo, base, branch, title, body);
      return ok(this.card(w.value, "pr.compare", origin, "Open the compare page on GitHub", [`Opens ${url.slice(0, 600)} in your browser. You finish the pull request there.`, gh.installed ? "gh is installed but not signed in." : "gh is not installed."], { head, tool: "none", argv: [], cwd, url }));
    }

    // merge and close: gh only, and only for the open PR this branch has right now
    const gh = await this.ghState(false, cwd);
    if (!gh.installed || !gh.authed) return no("merging needs gh, signed in: run gh auth login in Terminal, or merge on GitHub");
    const pr = await this.prOf(cwd);
    if (!pr.ok) return no(pr.why);
    if (!pr.value || pr.value.state !== "open") return no("this branch has no open pull request");
    const n = pr.value.number;
    if (req.action === "pr.close") {
      return ok(this.card(w.value, "pr.close", origin, `Close pull request #${n}`, [`gh pr close ${n}`, `Closes #${n} (${pr.value.title}) without merging.`], { head: null, tool: "gh", argv: ["pr", "close", String(n)], cwd }));
    }
    const p = pr.value;
    const base = p.baseBranch || w.value.base;
    const failing = p.checks.filter((c) => c.state === "fail").map((c) => c.name);
    if (p.checksState === "fail") return no(`Checks are failing${failing.length ? ` (${failing.slice(0, 3).join(", ")}${failing.length > 3 ? ", ..." : ""})` : ""}: fix them before merging.`);
    if (p.mergeable === "no") return no(`This branch conflicts with ${base}: resolve the conflicts before merging.`);
    if (p.behind) return no(`This branch is behind ${base}: update it from ${base} before merging.`);
    if (p.draft) return no("This pull request is a draft: mark it ready before merging.");
    if (p.review === "changes-requested") return no("Changes were requested: address them before merging.");
    const allowed = await this.mergeMethods(cwd);
    const method: Method = req.method ?? (["merge", "squash", "rebase"] as const).find((m) => allowed[m]) ?? "merge";
    if (!allowed[method]) {
      const others = (["merge", "squash", "rebase"] as const).filter((m) => allowed[m]);
      return no(`This repository does not allow ${METHOD_WORDS[method]}${others.length ? `: use ${others.join(" or ")}` : ""}.`);
    }
    const lines = [`gh pr merge ${n} --${method}`, `Merges #${n} (${pr.value.title}) into ${base} with a ${method === "merge" ? "merge commit" : method === "squash" ? "squash" : "rebase"}. The branch is kept.`];
    if (p.checksState === "pending") lines.push("Warning: checks are still running.");
    if (p.review === "review-required") lines.push("Note: it has not been approved yet.");
    return ok(this.card(w.value, "pr.merge", origin, `Merge pull request #${n}`, lines, { head: null, tool: "gh", argv: ["pr", "merge", String(n), `--${method}`], cwd }));
  }

  /** Your answer. Allow runs exactly the argv the card showed, once. Anything else (deny, expired, moved) runs nothing. */
  async answer(actionId: string, allow: boolean): Promise<Result<Done>> {
    this.sweep();
    const p = this.pending.get(actionId);
    if (!p) return no("that card is no longer waiting: ask again");
    this.pending.delete(actionId); // one answer per card, even if it fails
    const { action } = p;
    const done = (okk: boolean, message: string, url?: string): Result<Done> => ok({ actionId, workspaceId: action.workspaceId, kind: action.kind, ok: okk, message, ...(url ? { url } : {}) });
    if (!allow) return done(false, "Not done. Nothing was sent.");
    return this.o.ws.exclusive(async () => {
      const w = this.o.ws.live(action.workspaceId);
      if (!w.ok) return done(false, w.why);
      if (p.head && (await this.head(p.cwd)) !== p.head) return done(false, "The branch changed since this card was shown. Nothing was sent: ask again.");
      if (p.tool === "none") return done(true, "Opened the compare page.", p.url);
      if (p.tool === "exec" && p.exec) { const x = await p.exec(); return done(x.ok, x.message); }
      const run = p.tool === "git" ? this.o.git : this.o.gh;
      const r: RunResult = await run(p.argv, p.cwd, p.timeoutMs);
      if (r.code !== 0) return done(false, first(r.stderr || r.stdout));
      const url = (r.stdout.match(/https:\/\/\S+/g) ?? []).pop();
      const msg = action.kind === "push" ? `Pushed ${first(action.title.replace(/^Push /, ""))}.` : action.kind === "pr.create" ? "Pull request created." : action.kind === "pr.merge" ? "Merged." : action.kind === "pr.thread.reply" ? "Reply posted." : action.kind === "pr.thread.resolve" ? "Thread resolved." : "Closed.";
      return done(true, msg, url);
    });
  }
}
