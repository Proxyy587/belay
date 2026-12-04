// Linear issues through the user's own personal API key (linear.app/settings/api). The key lives in a private 0600 file beside the
// connector secrets and is never returned, logged or put in an error. Network access is a plain GraphQL POST; `fetchFn` is injected by tests.
// UNVERIFIED against the live Linear API: the query shapes are from Linear's public schema as remembered.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Issue, IssueDetail, IssueFilter, SourceState } from "@belay/protocol";
import type { Got } from "./github";

const SRC = "linear" as const;
const st = (state: SourceState["state"], note: string, account: string | null = null): SourceState => ({ source: SRC, state, note, account });
export const LINEAR_URL = "https://api.linear.app/graphql";

export class LinearKey {
  private key: string | null = null;
  constructor(private file: string) {
    try { if (existsSync(file)) { const j = JSON.parse(readFileSync(file, "utf8")); if (typeof j?.key === "string" && j.key) this.key = j.key; } } catch { /* unreadable: treated as not connected */ }
  }
  get connected() { return this.key !== null; }
  value() { return this.key; }
  set(key: string) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ key }), { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
    this.key = key;
  }
  clear() { this.key = null; try { unlinkSync(this.file); } catch { /* already gone */ } }
}

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<any> }>;

const FIELDS = `id identifier title url updatedAt state { name type } assignee { name displayName } labels { nodes { name } } project { name } team { key name } creator { name } comments { nodes { body createdAt user { name } } }`;

const kind = (type: string): Issue["state"] => (type === "completed" ? "done" : type === "canceled" ? "closed" : type === "started" ? "active" : "open");

export function parseLinear(n: any): Issue | null {
  if (!n || typeof n.identifier !== "string" || !/^[A-Za-z0-9]{1,12}-\d{1,9}$/.test(n.identifier)) return null;
  const a = n.assignee?.displayName || n.assignee?.name;
  const proj = n.project?.name ?? n.team?.name;
  return {
    ref: `linear:${n.identifier}` as Issue["ref"], source: SRC, key: n.identifier, title: String(n.title ?? "").slice(0, 400), url: String(n.url ?? "").slice(0, 1000),
    status: String(n.state?.name ?? "").slice(0, 80) || "Unknown", state: kind(String(n.state?.type ?? "")),
    assignees: a ? [String(a).slice(0, 80)] : [], labels: (Array.isArray(n.labels?.nodes) ? n.labels.nodes : []).map((l: any) => String(l?.name ?? "").slice(0, 80)).filter(Boolean).slice(0, 20),
    project: proj ? String(proj).slice(0, 160) : null,
    author: n.creator?.name ? String(n.creator.name).slice(0, 80) : null, updatedAt: String(n.updatedAt ?? "").slice(0, 40),
    comments: Array.isArray(n.comments?.nodes) ? n.comments.nodes.length : 0,
  };
}

const badKey = () => st("not-signed-in", "Linear did not accept the key. Paste a new personal API key.");

export class LinearIssues {
  constructor(private key: LinearKey, private fetchFn: Fetch = fetch as unknown as Fetch, private url = LINEAR_URL, private timeoutMs = 15_000) {}

  private async gql(query: string, variables: object): Promise<Got<any>> {
    const k = this.key.value();
    if (!k) return { ok: false, state: st("off", "Linear is not connected. Paste a personal API key to connect.") };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), this.timeoutMs);
    try {
      const res = await this.fetchFn(this.url, { method: "POST", headers: { "content-type": "application/json", authorization: k }, body: JSON.stringify({ query, variables }), signal: ac.signal });
      if (res.status === 401 || res.status === 403) return { ok: false, state: badKey() };
      if (res.status >= 500) return { ok: false, state: st("error", "Linear is having trouble. Try again in a moment.") };
      const j = await res.json();
      if (j?.errors?.length) {
        const msg = String(j.errors[0]?.message ?? "");
        if (/authenticat|forbidden/i.test(msg) || j.errors[0]?.extensions?.type === "authentication error") return { ok: false, state: badKey() };
        return { ok: false, state: st("error", `Linear said: ${msg.slice(0, 160).split(k).join("")}`) };
      }
      return { ok: true, value: j?.data };
    } catch {
      return { ok: false, state: st("offline", "Can't reach Linear right now. Check the connection and try again.") };
    } finally { clearTimeout(timer); }
  }

  async status(): Promise<SourceState> {
    if (!this.key.connected) return st("off", "Linear is not connected. Paste a personal API key to connect.");
    const r = await this.gql("query { viewer { name displayName } }", {});
    if (!r.ok) return r.state;
    return st("ready", "", String(r.value?.viewer?.displayName || r.value?.viewer?.name || "") || null);
  }

  async projects(): Promise<string[]> {
    const r = await this.gql("query { projects(first: 50) { nodes { name } } }", {});
    return r.ok && Array.isArray(r.value?.projects?.nodes) ? r.value.projects.nodes.map((p: any) => String(p?.name ?? "")).filter(Boolean).slice(0, 100) : [];
  }

  async list(f: IssueFilter): Promise<Got<Issue[]>> {
    const filter: Record<string, unknown> = {};
    if (f.assignedToMe) filter.assignee = { isMe: { eq: true } };
    if (f.status === "open") filter.state = { type: { nin: ["completed", "canceled"] } };
    else if (f.status === "closed") filter.state = { type: { in: ["completed", "canceled"] } };
    if (f.project) filter.project = { name: { eq: f.project } };
    if (f.query) filter.title = { containsIgnoreCase: f.query };
    const r = await this.gql(`query($filter: IssueFilter) { issues(filter: $filter, first: 50, orderBy: updatedAt) { nodes { ${FIELDS} } } }`, { filter });
    if (!r.ok) return r;
    const nodes = Array.isArray(r.value?.issues?.nodes) ? r.value.issues.nodes : [];
    return { ok: true, value: nodes.flatMap((n: any) => { const i = parseLinear(n); return i ? [i] : []; }) };
  }

  async get(ref: string): Promise<Got<IssueDetail>> {
    const id = ref.replace(/^linear:/, "");
    const r = await this.gql(`query($id: String!) { issue(id: $id) { ${FIELDS} description } }`, { id });
    if (!r.ok) return r;
    const n = r.value?.issue;
    const issue = parseLinear(n);
    if (!issue) return { ok: false, state: st("error", "Linear can't find that issue.") };
    const comments = (Array.isArray(n.comments?.nodes) ? n.comments.nodes : []).slice(-30).map((c: any) => ({ author: String(c?.user?.name ?? "someone").slice(0, 80), body: String(c?.body ?? "").slice(0, 8000), at: String(c?.createdAt ?? "").slice(0, 40) }));
    return { ok: true, value: { issue, body: String(n.description ?? "").slice(0, 40_000), comments, commentsShown: comments.length } };
  }
}
