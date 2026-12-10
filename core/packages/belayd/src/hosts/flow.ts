// The pull request layer for projects that are not on GitHub (B-085). GitFlow asks this first; it answers only for a workspace whose
// remote is one of the four hosts in host.ts and otherwise returns null so the GitHub path (through `gh`) runs unchanged. Creating and
// merging are cards like every outward step (ADR 0005): the host call is the card's `exec`, so it runs only from your Allow, once.
// Nothing here ever falls back to `gh` on a non-GitHub remote.
import type { PendingAction, PrInfo } from "@belay/protocol";
import type { Run } from "../workspaces/git";
import type { Proposal, GitFlow } from "../workspaces/gitflow";
import { validRef } from "../workspaces/names";
import type { Result, Workspaces } from "../workspaces/service";
import { HOST_NAMES, HostTokens, detectHost, hostFor, type GitHost, type HostCheck, type HostOptions, type HostPull, type RemoteInfo } from "./host";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

export interface HostFlowOptions { ws: Workspaces; git: Run; tokens: HostTokens; host?: HostOptions }
export interface HostStatus { id: string; gh: { installed: boolean; authed: boolean }; pr: PrInfo | null; compareUrl: string | null; note: string | null; host: string }

const checksState = (c: HostCheck[]): PrInfo["checksState"] => (c.length === 0 ? "none" : c.some((x) => x.state === "fail") ? "fail" : c.some((x) => x.state === "pending") ? "pending" : "pass");

export class HostFlow {
  private flow: GitFlow | null = null;
  constructor(private o: HostFlowOptions) {}
  attach(flow: GitFlow) { this.flow = flow; }

  /** The user's own map of self-hosted servers: every host they saved a token for is recognised by name. */
  overrides(): Record<string, string> {
    return Object.fromEntries(this.o.tokens.connected().map((c) => [c.hostname, c.kind]));
  }

  /** The non-GitHub host a project path lives on, from its configured remote address, or null. */
  async infoOf(path: string): Promise<RemoteInfo | null> {
    const names = (await this.o.git(["remote"], path)).stdout.split("\n").map((s) => s.trim()).filter((n) => /^[A-Za-z0-9._-]+$/.test(n) && !n.startsWith("-"));
    const remote = names.includes("origin") ? "origin" : names[0];
    if (!remote) return null;
    return detectHost(((await this.o.git(["config", "--get", `remote.${remote}.url`], path)).stdout), this.overrides());
  }

  client(info: RemoteInfo): GitHost { return hostFor(info, this.o.tokens, this.o.host); }

  private async of(id: string): Promise<{ info: RemoteInfo; cwd: string; base: string } | null> {
    const w = this.o.ws.live(id);
    if (!w.ok) return null;
    const info = await this.infoOf(w.value.path);
    return info ? { info, cwd: w.value.path, base: w.value.base } : null;
  }

  private prInfo(p: HostPull, checks: HostCheck[]): PrInfo {
    return { number: p.number, url: p.url, title: p.title, state: "open", draft: p.draft, review: "none", mergeable: p.mergeable, checks: checks.slice(0, 100), checksState: checksState(checks), behind: false, baseBranch: p.baseBranch };
  }

  private async branch(cwd: string): Promise<string | null> {
    const r = await this.o.git(["symbolic-ref", "--short", "HEAD"], cwd);
    const b = r.code === 0 ? r.stdout.trim() : "";
    return b && validRef(b) ? b : null;
  }

  /** The open pull request of this workspace's branch with its checks. null: not a host workspace (the caller uses gh). */
  async status(id: string): Promise<Result<HostStatus> | null> {
    const t = await this.of(id);
    if (!t) return null;
    const name = HOST_NAMES[t.info.kind];
    const base: HostStatus = { id, gh: { installed: true, authed: this.o.tokens.has(t.info.kind, t.info.hostname) }, pr: null, compareUrl: null, note: null, host: t.info.kind };
    if (!base.gh.authed) return ok({ ...base, note: `Add a ${name} access token for ${t.info.hostname} to see and create pull requests here.` });
    const branch = await this.branch(t.cwd);
    if (!branch) return ok({ ...base, note: "this workspace is not on a branch (detached HEAD)" });
    const host = this.client(t.info);
    const list = await host.listPulls();
    if (!list.ok) return ok({ ...base, note: list.why });
    const mine = list.value.find((p) => p.headBranch === branch);
    if (!mine) return ok(base);
    const checks = await host.checks(mine);
    return ok({ ...base, pr: this.prInfo(mine, checks.ok ? checks.value : []), note: checks.ok ? null : checks.why });
  }

  /** A card for create or merge; null for push (plain git, GitFlow's own path) and for workspaces that are not on one of these hosts. */
  async propose(id: string, req: Proposal, origin: "you" | "agent"): Promise<Result<PendingAction> | null> {
    if (req.action === "push") return null;
    const t = await this.of(id);
    if (!t || !this.flow) return null;
    const { info } = t;
    const name = HOST_NAMES[info.kind];
    if (!this.o.tokens.has(info.kind, info.hostname)) return no(`Add a ${name} access token for ${info.hostname} first: Pull requests, Git hosts.`);
    const host = this.client(info);
    const branch = await this.branch(t.cwd);
    if (!branch) return no("this workspace is not on a branch (detached HEAD)");

    if (req.action === "pr.close") return no(`Belay cannot close a ${name} pull request yet: close it on ${info.hostname}.`);

    if (req.action === "pr.create") {
      const title = (req.title ?? "").trim();
      if (!title) return no("give the pull request a title");
      const base = (req.base ?? t.base).trim();
      if (!validRef(base)) return no("that base branch name is not allowed");
      if (base === branch) return no("this branch is the base branch: there is nothing to compare");
      const up = await this.o.git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], t.cwd);
      if (up.code !== 0 || !up.stdout.trim()) return no("push the branch first: the pull request needs it on the remote");
      const ahead = await this.o.git(["rev-list", "--count", `${up.stdout.trim()}..HEAD`], t.cwd);
      const n = ahead.code === 0 ? Number(ahead.stdout.trim()) || 0 : 0;
      if (n > 0) return no(`${n} ${n === 1 ? "commit is" : "commits are"} not pushed yet: push first`);
      const existing = await host.listPulls();
      if (existing.ok && existing.value.some((p) => p.headBranch === branch)) return no("a pull request is already open for this branch");
      const body = req.body ?? "";
      const lines = [`${name} API: create ${req.draft ? "a draft " : ""}pull request ${branch} into ${base} on ${info.hostname}`, `Opens it as you, with the token you saved for ${info.hostname}.`];
      if (body.trim()) lines.push(`Description: ${body.trim().slice(0, 300)}`);
      return this.flow.proposeExec(id, "pr.create", origin, `Create a pull request into ${base}`, lines, async () => {
        const r = await host.createPull({ title, body, head: branch, base, draft: req.draft === true });
        return r.ok ? { ok: true, message: `Pull request #${r.value.number} created${r.value.url ? `: ${r.value.url}` : "."}` } : { ok: false, message: r.why };
      });
    }

    // merge: only the open pull request this branch has right now, and only when its checks allow it
    const l = await host.listPulls();
    if (!l.ok) return no(l.why);
    const pull = l.value.find((p) => p.headBranch === branch);
    if (!pull) return no("this branch has no open pull request");
    const cr = await host.checks(pull);
    const checks = cr.ok ? cr.value : [];
    const failing = checks.filter((c) => c.state === "fail").map((c) => c.name);
    if (failing.length) return no(`Checks are failing (${failing.slice(0, 3).join(", ")}${failing.length > 3 ? ", ..." : ""}): fix them before merging.`);
    if (pull.mergeable === "no") return no(`This branch conflicts with ${pull.baseBranch}: resolve the conflicts before merging.`);
    if (pull.draft) return no("This pull request is a draft: mark it ready before merging.");
    const method = req.method ?? "merge";
    const lines = [`${name} API: merge #${pull.number} (${pull.title}) into ${pull.baseBranch} with ${method === "merge" ? "a merge commit" : method === "squash" ? "a squash" : "a rebase"}`, "Uses the token you saved for this host."];
    if (checks.some((c) => c.state === "pending")) lines.push("Warning: checks are still running.");
    return this.flow.proposeExec(id, "pr.merge", origin, `Merge pull request #${pull.number}`, lines, async () => {
      const r = await host.merge(pull, method);
      return r.ok ? { ok: true, message: "Merged." } : { ok: false, message: r.why };
    });
  }
}
