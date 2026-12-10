// Git hosts other than GitHub (B-085): GitLab, Bitbucket Cloud, Forgejo/Gitea and Azure DevOps behind one small interface, so the
// pull request layer asks "the host" and not "gh". GitHub keeps going through the user's own `gh` (ADR 0004); these four use a personal
// access token the user pastes. Tokens live in a private 0600 file, are sent only to the host they belong to, and are never logged,
// returned in a reply or put in an error. Nothing falls back to `gh` on a non-GitHub remote.
// Every request and response shape here is from each host's public REST documentation as remembered: UNVERIFIED against live servers.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type HostKind = "gitlab" | "bitbucket" | "forgejo" | "azure";
export const HOST_KINDS: readonly HostKind[] = ["gitlab", "bitbucket", "forgejo", "azure"];
export const HOST_NAMES: Record<HostKind, string> = { gitlab: "GitLab", bitbucket: "Bitbucket", forgejo: "Forgejo or Gitea", azure: "Azure DevOps" };

/** Where a remote lives: the host kind, its hostname, and the repository path in that host's own words. */
export interface RemoteInfo {
  kind: HostKind;
  hostname: string;
  /** gitlab: `group/sub/project`; bitbucket and forgejo: `owner/repo`; azure: `org/project/repo`. */
  repo: string;
}

const NAME = "[A-Za-z0-9._~ %+-]+";
const SEG = "[A-Za-z0-9._~%+-]+";

/** The configured remote address (https, scp-style ssh or ssh://) into host, hostname and path. null when it is not a plain git address. */
export function splitRemote(url: string): { hostname: string; path: string; scheme: "https" | "ssh" } | null {
  const u = url.trim();
  let m = u.match(/^https?:\/\/(?:[^@/\s]+@)?([A-Za-z0-9.-]+)(?::\d+)?\/(.+?)\/?$/);
  if (m) return { hostname: m[1]!.toLowerCase(), path: m[2]!, scheme: "https" };
  m = u.match(/^ssh:\/\/(?:[^@/\s]+@)?([A-Za-z0-9.-]+)(?::\d+)?\/(.+?)\/?$/);
  if (m) return { hostname: m[1]!.toLowerCase(), path: m[2]!, scheme: "ssh" };
  m = u.match(/^(?:[A-Za-z0-9._-]+@)?([A-Za-z0-9.-]+):(?!\/\/)(.+?)\/?$/);
  if (m) return { hostname: m[1]!.toLowerCase(), path: m[2]!, scheme: "ssh" };
  return null;
}

/** The host kind from a hostname. `overrides` is the user's own map for self-hosted servers (hostname to kind). */
export function kindOfHostname(hostname: string, overrides: Record<string, string> = {}): HostKind | "github" | null {
  const h = hostname.toLowerCase();
  const o = overrides[h];
  if (o === "github" || (HOST_KINDS as readonly string[]).includes(o ?? "")) return o as HostKind | "github";
  if (h === "github.com") return "github";
  if (h === "gitlab.com" || /(^|\.)gitlab\./.test(h) || h.startsWith("gitlab.")) return "gitlab";
  if (h === "bitbucket.org") return "bitbucket";
  if (h === "dev.azure.com" || h === "ssh.dev.azure.com" || h.endsWith(".visualstudio.com") || h.endsWith("vs-ssh.visualstudio.com")) return "azure";
  if (h === "codeberg.org" || h === "gitea.com" || /(^|\.)(gitea|forgejo)\./.test(h) || h.startsWith("gitea.") || h.startsWith("forgejo.")) return "forgejo";
  return null;
}

/**
 * Which of the four hosts a remote address belongs to, with the repository in that host's terms. GitHub and unknown servers give null:
 * GitHub goes through `gh`, and a server Belay cannot recognise needs the user's own hostname map.
 */
export function detectHost(remoteUrl: string, overrides: Record<string, string> = {}): RemoteInfo | null {
  const parts = splitRemote(remoteUrl);
  if (!parts) return null;
  const kind = kindOfHostname(parts.hostname, overrides);
  if (!kind || kind === "github") return null;
  const strip = (p: string) => p.replace(/\.git$/, "");
  const path = strip(parts.path.replace(/^\/+/, ""));
  if (kind === "azure") {
    let m = path.match(new RegExp(`^(${SEG})/(${NAME})/_git/(${NAME})$`)); // https://dev.azure.com/org/project/_git/repo
    if (m) return { kind, hostname: "dev.azure.com", repo: `${m[1]}/${decodeURIComponent(m[2]!)}/${decodeURIComponent(m[3]!)}` };
    m = path.match(new RegExp(`^v3/(${SEG})/(${NAME})/(${NAME})$`)); // git@ssh.dev.azure.com:v3/org/project/repo
    if (m) return { kind, hostname: "dev.azure.com", repo: `${m[1]}/${decodeURIComponent(m[2]!)}/${decodeURIComponent(m[3]!)}` };
    m = path.match(new RegExp(`^(${NAME})/_git/(${NAME})$`)); // https://org.visualstudio.com/project/_git/repo
    const org = parts.hostname.match(/^([A-Za-z0-9-]+)\.visualstudio\.com$/)?.[1] ?? parts.hostname.match(/^([A-Za-z0-9-]+)@vs-ssh/)?.[1];
    if (m && org) return { kind, hostname: "dev.azure.com", repo: `${org}/${decodeURIComponent(m[1]!)}/${decodeURIComponent(m[2]!)}` };
    return null;
  }
  const segs = path.split("/");
  if (segs.some((s) => !s || !/^[A-Za-z0-9._-]+$/.test(s))) return null;
  if (kind === "gitlab") return segs.length >= 2 ? { kind, hostname: parts.hostname, repo: segs.join("/") } : null;
  return segs.length === 2 ? { kind, hostname: parts.hostname, repo: segs.join("/") } : null;
}

// ---- Tokens

/** Personal access tokens, one per host kind and hostname, in a private 0600 file. Never returned, logged or put in an error. */
export class HostTokens {
  private data: Record<string, string> = {};
  constructor(private file: string) {
    try { if (existsSync(file)) { const j = JSON.parse(readFileSync(file, "utf8")); for (const [k, v] of Object.entries(j ?? {})) if (typeof v === "string" && v) this.data[k] = v; } } catch { /* unreadable: treated as no tokens */ }
  }
  private static key(kind: HostKind, hostname: string) { return `${kind}:${hostname.toLowerCase()}`; }
  get(kind: HostKind, hostname: string): string | null { return this.data[HostTokens.key(kind, hostname)] ?? null; }
  has(kind: HostKind, hostname: string) { return this.get(kind, hostname) !== null; }
  set(kind: HostKind, hostname: string, token: string) {
    this.data[HostTokens.key(kind, hostname)] = token;
    this.save();
  }
  clear(kind: HostKind, hostname: string) { delete this.data[HostTokens.key(kind, hostname)]; this.save(); }
  /** Which hosts have a token. The tokens themselves are not part of this. */
  connected(): { kind: HostKind; hostname: string }[] {
    return Object.keys(this.data).flatMap((k) => { const [kind, ...h] = k.split(":"); return (HOST_KINDS as readonly string[]).includes(kind ?? "") ? [{ kind: kind as HostKind, hostname: h.join(":") }] : []; });
  }
  /** Replaces every saved token in `text` with nothing, for error text that might echo one. */
  redact(text: string): string {
    let out = text;
    for (const t of Object.values(this.data)) if (t.length >= 6) out = out.split(t).join("[hidden]");
    return out;
  }
  private save() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    if (Object.keys(this.data).length === 0) { try { unlinkSync(this.file); } catch { /* already gone */ } return; }
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }
}

// ---- The interface

export type CheckState = "pass" | "fail" | "pending" | "skipped";
export interface HostCheck { name: string; state: CheckState; link?: string }
export interface HostPull {
  number: number; url: string; title: string; author: string; headBranch: string; baseBranch: string; draft: boolean;
  mergeable: "yes" | "no" | "unknown"; updatedAt: string;
  /** Forgejo needs the head commit to read its statuses. */
  headSha?: string;
}
export type MergeMethod = "merge" | "squash" | "rebase";

/** Why a call did not work, in one word the callers turn into one plain line. */
export type HostProblem = "no-token" | "bad-token" | "offline" | "not-found" | "failed";
export type HostResult<T> = { ok: true; value: T } | { ok: false; problem: HostProblem; why: string };

export interface GitHost {
  readonly kind: HostKind;
  readonly info: RemoteInfo;
  listPulls(): Promise<HostResult<HostPull[]>>;
  createPull(a: { title: string; body: string; head: string; base: string; draft: boolean }): Promise<HostResult<{ number: number; url: string }>>;
  /** The checks (pipelines, statuses) of one pull request. */
  checks(pull: HostPull): Promise<HostResult<HostCheck[]>>;
  getPull(number: number): Promise<HostResult<HostPull>>;
  merge(pull: HostPull, method: MergeMethod): Promise<HostResult<null>>;
}

export type FetchInit = { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal };
export type HostFetch = (url: string, init: FetchInit) => Promise<{ status: number; json(): Promise<any>; text(): Promise<string> }>;
export interface HostOptions { fetch?: HostFetch; /** Tests point this at a local fake server; real use is always https on the host. */ baseUrl?: string; timeoutMs?: number }

const oneLine = (s: unknown, n: number) => String(s ?? "").replace(/[\r\n\t]+/g, " ").slice(0, n);

/** Shared plumbing: one authenticated JSON call with a timeout, every failure turned into a HostResult and the token scrubbed from any text. */
abstract class Base {
  constructor(readonly info: RemoteInfo, protected tokens: HostTokens, protected o: HostOptions = {}) {}
  get kind() { return this.info.kind; }
  protected abstract root(): string;
  protected abstract auth(token: string): Record<string, string>;
  protected get fetchFn(): HostFetch { return this.o.fetch ?? (fetch as unknown as HostFetch); }
  protected base() { return this.o.baseUrl ?? this.root(); }

  protected async call(method: string, path: string, body?: unknown): Promise<HostResult<any>> {
    const token = this.tokens.get(this.info.kind, this.info.hostname);
    if (!token) return { ok: false, problem: "no-token", why: `Add a ${HOST_NAMES[this.info.kind]} access token for ${this.info.hostname} in Pull requests, Git hosts.` };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.o.timeoutMs ?? 15_000);
    try {
      const res = await this.fetchFn(`${this.base()}${path}`, { method, headers: { accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}), ...this.auth(token) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: ac.signal });
      if (res.status === 401 || res.status === 403) return { ok: false, problem: "bad-token", why: `${HOST_NAMES[this.info.kind]} did not accept the token for ${this.info.hostname}. Add a new one.` };
      if (res.status === 404) return { ok: false, problem: "not-found", why: `${HOST_NAMES[this.info.kind]} cannot find ${this.info.repo}, or the token cannot see it.` };
      if (res.status >= 400) {
        let msg = "";
        try { msg = oneLine(await res.text(), 200); } catch { /* no body */ }
        return { ok: false, problem: "failed", why: this.tokens.redact(`${HOST_NAMES[this.info.kind]} said ${res.status}${msg ? `: ${msg}` : ""}`).split(token).join("[hidden]") };
      }
      if (res.status === 204) return { ok: true, value: null };
      return { ok: true, value: await res.json() };
    } catch {
      return { ok: false, problem: "offline", why: `Cannot reach ${this.info.hostname} right now. Check the connection and try again.` };
    } finally { clearTimeout(timer); }
  }
}

const stateOf = (raw: string, pass: string[], fail: string[], skip: string[] = []): CheckState => {
  const r = raw.toLowerCase();
  return pass.includes(r) ? "pass" : fail.includes(r) ? "fail" : skip.includes(r) ? "skipped" : "pending";
};
const safeLink = (v: unknown) => (typeof v === "string" && v.startsWith("https://") ? { link: v.slice(0, 1000) } : {});

export class GitLabHost extends Base implements GitHost {
  protected root() { return `https://${this.info.hostname}/api/v4`; }
  protected auth(t: string) { return { "private-token": t }; }
  private get proj() { return `/projects/${encodeURIComponent(this.info.repo)}`; }
  private pull(m: any): HostPull | null {
    if (!m || typeof m.iid !== "number") return null;
    const ms = String(m.detailed_merge_status ?? m.merge_status ?? "");
    return {
      number: m.iid, url: oneLine(m.web_url, 1000), title: oneLine(m.title, 400), author: oneLine(m.author?.username, 100),
      headBranch: oneLine(m.source_branch, 300), baseBranch: oneLine(m.target_branch, 300), draft: m.draft === true || m.work_in_progress === true,
      mergeable: /conflict|cannot_be_merged/.test(ms) ? "no" : /mergeable|can_be_merged/.test(ms) ? "yes" : "unknown", updatedAt: oneLine(m.updated_at, 40),
    };
  }
  async listPulls() {
    const r = await this.call("GET", `${this.proj}/merge_requests?state=opened&per_page=30&order_by=updated_at`);
    return r.ok ? { ok: true as const, value: (Array.isArray(r.value) ? r.value : []).flatMap((m: any) => { const p = this.pull(m); return p ? [p] : []; }) } : r;
  }
  async getPull(n: number) {
    const r = await this.call("GET", `${this.proj}/merge_requests/${n}`);
    if (!r.ok) return r;
    const p = this.pull(r.value);
    return p ? { ok: true as const, value: p } : { ok: false as const, problem: "failed" as const, why: "GitLab answered in a shape Belay does not know." };
  }
  async createPull(a: { title: string; body: string; head: string; base: string; draft: boolean }) {
    const r = await this.call("POST", `${this.proj}/merge_requests`, { source_branch: a.head, target_branch: a.base, title: a.draft ? `Draft: ${a.title}` : a.title, description: a.body });
    if (!r.ok) return r;
    return typeof r.value?.iid === "number" ? { ok: true as const, value: { number: r.value.iid as number, url: oneLine(r.value.web_url, 1000) } } : { ok: false as const, problem: "failed" as const, why: "GitLab answered in a shape Belay does not know." };
  }
  async checks(p: HostPull) {
    const mr = await this.call("GET", `${this.proj}/merge_requests/${p.number}`);
    if (!mr.ok) return mr;
    const pid = mr.value?.head_pipeline?.id;
    if (typeof pid !== "number") return { ok: true as const, value: [] as HostCheck[] };
    const jobs = await this.call("GET", `${this.proj}/pipelines/${pid}/jobs?per_page=50`);
    if (!jobs.ok) return jobs;
    return { ok: true as const, value: (Array.isArray(jobs.value) ? jobs.value : []).slice(0, 100).map((j: any): HostCheck => ({ name: oneLine(j?.name ?? "job", 200), state: stateOf(String(j?.status ?? ""), ["success"], ["failed", "canceled"], ["skipped", "manual"]), ...safeLink(j?.web_url) })) };
  }
  async merge(p: HostPull, method: MergeMethod) {
    if (method === "rebase") return { ok: false as const, problem: "failed" as const, why: "GitLab merges with a merge commit or a squash. Pick one of those." };
    const r = await this.call("PUT", `${this.proj}/merge_requests/${p.number}/merge`, { squash: method === "squash" });
    return r.ok ? { ok: true as const, value: null } : r;
  }
}

export class BitbucketHost extends Base implements GitHost {
  protected root() { return "https://api.bitbucket.org/2.0"; }
  protected auth(t: string) { return { authorization: `Bearer ${t}` }; }
  private get repo() { return `/repositories/${this.info.repo.split("/").map(encodeURIComponent).join("/")}`; }
  private pull(m: any): HostPull | null {
    if (!m || typeof m.id !== "number") return null;
    return {
      number: m.id, url: oneLine(m.links?.html?.href, 1000), title: oneLine(m.title, 400), author: oneLine(m.author?.display_name ?? m.author?.nickname, 100),
      headBranch: oneLine(m.source?.branch?.name, 300), baseBranch: oneLine(m.destination?.branch?.name, 300), draft: m.draft === true, mergeable: "unknown", updatedAt: oneLine(m.updated_on, 40),
    };
  }
  async listPulls() {
    const r = await this.call("GET", `${this.repo}/pullrequests?state=OPEN&pagelen=30&sort=-updated_on`);
    return r.ok ? { ok: true as const, value: (Array.isArray(r.value?.values) ? r.value.values : []).flatMap((m: any) => { const p = this.pull(m); return p ? [p] : []; }) } : r;
  }
  async getPull(n: number) {
    const r = await this.call("GET", `${this.repo}/pullrequests/${n}`);
    if (!r.ok) return r;
    const p = this.pull(r.value);
    return p ? { ok: true as const, value: p } : { ok: false as const, problem: "failed" as const, why: "Bitbucket answered in a shape Belay does not know." };
  }
  async createPull(a: { title: string; body: string; head: string; base: string; draft: boolean }) {
    const r = await this.call("POST", `${this.repo}/pullrequests`, { title: a.title, description: a.body, draft: a.draft, source: { branch: { name: a.head } }, destination: { branch: { name: a.base } } });
    if (!r.ok) return r;
    return typeof r.value?.id === "number" ? { ok: true as const, value: { number: r.value.id as number, url: oneLine(r.value.links?.html?.href, 1000) } } : { ok: false as const, problem: "failed" as const, why: "Bitbucket answered in a shape Belay does not know." };
  }
  async checks(p: HostPull) {
    const r = await this.call("GET", `${this.repo}/pullrequests/${p.number}/statuses?pagelen=50`);
    if (!r.ok) return r;
    return { ok: true as const, value: (Array.isArray(r.value?.values) ? r.value.values : []).slice(0, 100).map((s: any): HostCheck => ({ name: oneLine(s?.name ?? s?.key ?? "status", 200), state: stateOf(String(s?.state ?? ""), ["successful"], ["failed", "stopped"]), ...safeLink(s?.url) })) };
  }
  async merge(p: HostPull, method: MergeMethod) {
    const strategy = method === "squash" ? "squash" : method === "rebase" ? "fast_forward" : "merge_commit";
    const r = await this.call("POST", `${this.repo}/pullrequests/${p.number}/merge`, { merge_strategy: strategy });
    return r.ok ? { ok: true as const, value: null } : r;
  }
}

export class ForgejoHost extends Base implements GitHost {
  protected root() { return `https://${this.info.hostname}/api/v1`; }
  protected auth(t: string) { return { authorization: `token ${t}` }; }
  private get repo() { return `/repos/${this.info.repo.split("/").map(encodeURIComponent).join("/")}`; }
  private pull(m: any): HostPull | null {
    if (!m || typeof m.number !== "number") return null;
    const title = oneLine(m.title, 400);
    return {
      number: m.number, url: oneLine(m.html_url, 1000), title, author: oneLine(m.user?.login, 100), headBranch: oneLine(m.head?.ref, 300), baseBranch: oneLine(m.base?.ref, 300),
      draft: m.draft === true || /^(wip|draft)[:\s]/i.test(title), mergeable: m.mergeable === true ? "yes" : m.mergeable === false ? "no" : "unknown",
      updatedAt: oneLine(m.updated_at, 40), ...(typeof m.head?.sha === "string" && /^[0-9a-f]{7,64}$/.test(m.head.sha) ? { headSha: m.head.sha } : {}),
    };
  }
  async listPulls() {
    const r = await this.call("GET", `${this.repo}/pulls?state=open&limit=30&sort=recentupdate`);
    return r.ok ? { ok: true as const, value: (Array.isArray(r.value) ? r.value : []).flatMap((m: any) => { const p = this.pull(m); return p ? [p] : []; }) } : r;
  }
  async getPull(n: number) {
    const r = await this.call("GET", `${this.repo}/pulls/${n}`);
    if (!r.ok) return r;
    const p = this.pull(r.value);
    return p ? { ok: true as const, value: p } : { ok: false as const, problem: "failed" as const, why: "The server answered in a shape Belay does not know." };
  }
  async createPull(a: { title: string; body: string; head: string; base: string; draft: boolean }) {
    const r = await this.call("POST", `${this.repo}/pulls`, { title: a.draft ? `WIP: ${a.title}` : a.title, body: a.body, head: a.head, base: a.base });
    if (!r.ok) return r;
    return typeof r.value?.number === "number" ? { ok: true as const, value: { number: r.value.number as number, url: oneLine(r.value.html_url, 1000) } } : { ok: false as const, problem: "failed" as const, why: "The server answered in a shape Belay does not know." };
  }
  async checks(p: HostPull) {
    if (!p.headSha) return { ok: true as const, value: [] as HostCheck[] };
    const r = await this.call("GET", `${this.repo}/commits/${p.headSha}/status`);
    if (!r.ok) return r;
    return { ok: true as const, value: (Array.isArray(r.value?.statuses) ? r.value.statuses : []).slice(0, 100).map((s: any): HostCheck => ({ name: oneLine(s?.context ?? "status", 200), state: stateOf(String(s?.status ?? s?.state ?? ""), ["success"], ["failure", "error"], ["skipped"]), ...safeLink(s?.target_url) })) };
  }
  async merge(p: HostPull, method: MergeMethod) {
    const r = await this.call("POST", `${this.repo}/pulls/${p.number}/merge`, { Do: method });
    return r.ok ? { ok: true as const, value: null } : r;
  }
}

export class AzureHost extends Base implements GitHost {
  protected root() { return `https://${this.info.hostname}`; }
  protected auth(t: string) { return { authorization: `Basic ${Buffer.from(`:${t}`).toString("base64")}` }; }
  private get api() {
    const [org, project, repo] = this.info.repo.split("/") as [string, string, string];
    return `/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo)}`;
  }
  private web(id: number) {
    const [org, project, repo] = this.info.repo.split("/") as [string, string, string];
    return `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`;
  }
  private pull(m: any): HostPull | null {
    if (!m || typeof m.pullRequestId !== "number") return null;
    const ref = (s: unknown) => oneLine(s, 300).replace(/^refs\/heads\//, "");
    return {
      number: m.pullRequestId, url: this.web(m.pullRequestId), title: oneLine(m.title, 400), author: oneLine(m.createdBy?.displayName, 100),
      headBranch: ref(m.sourceRefName), baseBranch: ref(m.targetRefName), draft: m.isDraft === true,
      mergeable: m.mergeStatus === "conflicts" ? "no" : m.mergeStatus === "succeeded" ? "yes" : "unknown", updatedAt: oneLine(m.creationDate, 40),
      ...(typeof m.lastMergeSourceCommit?.commitId === "string" && /^[0-9a-f]{7,64}$/.test(m.lastMergeSourceCommit.commitId) ? { headSha: m.lastMergeSourceCommit.commitId } : {}),
    };
  }
  async listPulls() {
    const r = await this.call("GET", `${this.api}/pullrequests?searchCriteria.status=active&$top=30&api-version=7.1`);
    return r.ok ? { ok: true as const, value: (Array.isArray(r.value?.value) ? r.value.value : []).flatMap((m: any) => { const p = this.pull(m); return p ? [p] : []; }) } : r;
  }
  async getPull(n: number) {
    const r = await this.call("GET", `${this.api}/pullrequests/${n}?api-version=7.1`);
    if (!r.ok) return r;
    const p = this.pull(r.value);
    return p ? { ok: true as const, value: p } : { ok: false as const, problem: "failed" as const, why: "Azure DevOps answered in a shape Belay does not know." };
  }
  async createPull(a: { title: string; body: string; head: string; base: string; draft: boolean }) {
    const r = await this.call("POST", `${this.api}/pullrequests?api-version=7.1`, { sourceRefName: `refs/heads/${a.head}`, targetRefName: `refs/heads/${a.base}`, title: a.title, description: a.body, isDraft: a.draft });
    if (!r.ok) return r;
    return typeof r.value?.pullRequestId === "number" ? { ok: true as const, value: { number: r.value.pullRequestId as number, url: this.web(r.value.pullRequestId) } } : { ok: false as const, problem: "failed" as const, why: "Azure DevOps answered in a shape Belay does not know." };
  }
  async checks(p: HostPull) {
    const r = await this.call("GET", `${this.api}/pullrequests/${p.number}/statuses?api-version=7.1`);
    if (!r.ok) return r;
    return { ok: true as const, value: (Array.isArray(r.value?.value) ? r.value.value : []).slice(0, 100).map((s: any): HostCheck => ({ name: oneLine(s?.context?.name ?? "status", 200), state: stateOf(String(s?.state ?? ""), ["succeeded"], ["failed", "error"], ["notapplicable"]), ...safeLink(s?.targetUrl) })) };
  }
  async merge(p: HostPull, method: MergeMethod) {
    let sha = p.headSha;
    if (!sha) { const cur = await this.getPull(p.number); if (cur.ok) sha = cur.value.headSha; }
    if (!sha) return { ok: false as const, problem: "failed" as const, why: "Azure DevOps did not say which commit to complete: refresh and try again." };
    const strategy = method === "squash" ? "squash" : method === "rebase" ? "rebase" : "noFastForward";
    const r = await this.call("PATCH", `${this.api}/pullrequests/${p.number}?api-version=7.1`, { status: "completed", lastMergeSourceCommit: { commitId: sha }, completionOptions: { mergeStrategy: strategy } });
    return r.ok ? { ok: true as const, value: null } : r;
  }
}

/** The client for a detected remote. */
export function hostFor(info: RemoteInfo, tokens: HostTokens, o: HostOptions = {}): GitHost {
  switch (info.kind) {
    case "gitlab": return new GitLabHost(info, tokens, o);
    case "bitbucket": return new BitbucketHost(info, tokens, o);
    case "forgejo": return new ForgejoHost(info, tokens, o);
    case "azure": return new AzureHost(info, tokens, o);
  }
}
