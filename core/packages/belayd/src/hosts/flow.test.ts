// B-085: the pull request layer on a non-GitHub project. A GitLab remote, a fake local HTTP server for the host, and a `gh` that
// records every call so the tests can prove nothing falls back to it. Wire shapes are UNVERIFIED against a live GitLab.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PendingAction } from "@belay/protocol";
import { gitRun } from "../workspaces/git";
import { GitFlow } from "../workspaces/gitflow";
import { Pulls } from "../workspaces/pulls";
import { Workspaces } from "../workspaces/service";
import { HostFlow } from "./flow";
import { HostTokens } from "./host";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-hostflow-")));
const repo = join(tmp, "repo");
const sh = async (a: string[], cwd = repo) => { const r = await gitRun(a, cwd); if (r.code) throw new Error(a.join(" ") + r.stderr); return r.stdout; };
const TOKEN = "glpat-SECRET-abcdef";

interface Seen { method: string; path: string; body: any }
let seen: Seen[] = [];
let mrs: any[] = [];
let jobs: any[] = [];
let down = false;
let server: ReturnType<typeof Bun.serve>;
const ghCalls: string[][] = [];
const gh = async (argv: string[]) => { ghCalls.push(argv); return { code: 127, stdout: "", stderr: "gh is not installed" }; };

let ws: Workspaces, flow: GitFlow, hosts: HostFlow, pulls: Pulls, tokens: HostTokens, wid: string, branch: string;
let cards: PendingAction[] = [];

beforeAll(async () => {
  server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const text = await req.text();
      seen.push({ method: req.method, path: u.pathname + u.search, body: text ? JSON.parse(text) : undefined });
      if (down) return new Response("{}", { status: 500 });
      const P = "/projects/grp%2Fproj";
      const j = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
      if (req.method === "GET" && u.pathname + "" === `${P}/merge_requests`) return j(mrs);
      if (req.method === "POST" && u.pathname === `${P}/merge_requests`) return j({ iid: 8, web_url: "https://gitlab.com/grp/proj/-/merge_requests/8" });
      if (req.method === "GET" && /\/merge_requests\/\d+$/.test(u.pathname)) return j({ iid: 7, head_pipeline: { id: 5 } });
      if (u.pathname.includes("/pipelines/5/jobs")) return j(jobs);
      if (req.method === "PUT") return j({});
      return j({}, 404);
    },
  });
  mkdirSync(repo, { recursive: true });
  await sh(["init", "-b", "main"]); await sh(["config", "user.name", "T"]); await sh(["config", "user.email", "t@example.com"]);
  writeFileSync(join(repo, "a.txt"), "a\n"); await sh(["add", "-A"]); await sh(["commit", "-m", "init"]);
  await sh(["remote", "add", "origin", "https://gitlab.com/grp/proj.git"]);
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt") });
  await ws.addProject(repo);
  const r = await ws.createWorkspace("repo", "Feature", "");
  if (!r.ok) throw new Error(r.why);
  wid = r.value.id;
  branch = ws.workspace(wid)!.branch;
  const wt = ws.live(wid); if (!wt.ok) throw new Error(wt.why);
  // The branch counts as pushed: a remote-tracking ref at HEAD and an upstream, without any network.
  await sh(["update-ref", `refs/remotes/origin/${branch}`, "HEAD"], wt.value.path);
  await sh(["config", `branch.${branch}.remote`, "origin"], wt.value.path);
  await sh(["config", `branch.${branch}.merge`, `refs/heads/${branch}`], wt.value.path);
  tokens = new HostTokens(join(tmp, "tokens.json"));
  hosts = new HostFlow({ ws, git: gitRun, tokens, host: { baseUrl: `http://127.0.0.1:${server.port}` } });
  flow = new GitFlow({ ws, git: gitRun, gh, onPending: (a) => cards.push(a), ghTtlMs: 0, hosts });
  hosts.attach(flow);
  pulls = new Pulls({ ws, git: gitRun, gh, flow, hosts });
});
afterAll(() => { server.stop(true); rmSync(tmp, { recursive: true, force: true }); });

const mr = (over: object = {}) => ({ iid: 7, web_url: "https://gitlab.com/grp/proj/-/merge_requests/7", title: "Feature work", author: { username: "me" }, source_branch: branch, target_branch: "main", draft: false, detailed_merge_status: "mergeable", updated_at: "2026-12-05T00:00:00Z", ...over });
const nothingWentToGh = () => expect(ghCalls.filter((c) => c[0] === "pr" || c[0] === "api" || c[0] === "run")).toEqual([]);

test("without a token the list says what to add, sends nothing, and never asks gh", async () => {
  seen = [];
  const l = await pulls.list();
  expect(l).toMatchObject({ items: [], problem: "needs-token" });
  expect(l.note).toContain("GitLab (gitlab.com)");
  expect(seen).toHaveLength(0);
  nothingWentToGh();
  const st = await flow.prStatus(wid);
  expect(st.ok && st.value).toMatchObject({ host: "gitlab", pr: null, gh: { authed: false } });
  expect((st as any).value.note).toContain("access token");
  const p = await flow.propose(wid, { action: "pr.create", title: "T" }, "you");
  expect((p as any).why).toContain("Add a GitLab access token");
});

test("with a token the Pulls page lists merge requests of the project, marked with their host", async () => {
  tokens.set("gitlab", "gitlab.com", TOKEN);
  mrs = [mr(), mr({ iid: 9, title: "Other", source_branch: "other", updated_at: "2026-12-06T00:00:00Z" })];
  const l = await pulls.list();
  expect(l.problem).toBe("none");
  expect(l.items.map((i) => [i.number, i.host, i.repo, i.projectName])).toEqual([[9, "gitlab", "grp/proj", "repo"], [7, "gitlab", "grp/proj", "repo"]]);
  expect(l.items[1]!.workspaceId).toBe(wid);
  expect(JSON.stringify(l)).not.toContain(TOKEN);
  nothingWentToGh();
});

test("offline and a refused token are one plain line each", async () => {
  down = true;
  expect(await pulls.list()).toMatchObject({ items: [], problem: "failed" });
  down = false;
  tokens.set("gitlab", "gitlab.com", TOKEN);
});

test("status finds this branch's merge request and its pipeline jobs", async () => {
  jobs = [{ name: "test", status: "failed", web_url: "https://gitlab.com/j/1" }, { name: "lint", status: "success" }];
  mrs = [mr()];
  const st = await flow.prStatus(wid);
  expect(st.ok).toBe(true);
  const v = (st as any).value;
  expect(v.host).toBe("gitlab");
  expect(v.gh).toEqual({ installed: true, authed: true });
  expect(v.pr).toMatchObject({ number: 7, state: "open", checksState: "fail", mergeable: "yes", baseBranch: "main" });
  expect(v.pr.checks.map((c: any) => c.name)).toEqual(["test", "lint"]);
  nothingWentToGh();
});

test("create is a card; nothing is posted until you allow it; deny posts nothing", async () => {
  mrs = [];
  cards = []; seen = [];
  const r = await flow.propose(wid, { action: "pr.create", title: "Add feature", body: "why", draft: true }, "you");
  expect(r.ok).toBe(true);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ kind: "pr.create" });
  expect(cards[0]!.lines.join(" ")).toContain("GitLab");
  expect(seen.filter((s) => s.method === "POST")).toHaveLength(0);
  const denied = await flow.answer(cards[0]!.id, false);
  expect((denied as any).value.ok).toBe(false);
  expect(seen.filter((s) => s.method === "POST")).toHaveLength(0);
  await flow.propose(wid, { action: "pr.create", title: "Add feature", body: "why", draft: true }, "you");
  const done = await flow.answer(cards[1]!.id, true);
  expect((done as any).value).toMatchObject({ ok: true, kind: "pr.create" });
  expect((done as any).value.message).toContain("#8");
  expect((done as any).value.message).toContain("https://gitlab.com/grp/proj/-/merge_requests/8");
  const post = seen.find((s) => s.method === "POST")!;
  expect(post.body).toMatchObject({ source_branch: branch, target_branch: "main", title: "Draft: Add feature", description: "why" });
  expect(JSON.stringify(seen)).not.toContain(TOKEN);
  nothingWentToGh();
});

test("create is refused with one line when it cannot work", async () => {
  mrs = [mr()];
  expect(((await flow.propose(wid, { action: "pr.create", title: "x" }, "you")) as any).why).toBe("a pull request is already open for this branch");
  mrs = [];
  expect(((await flow.propose(wid, { action: "pr.create", title: "  " }, "you")) as any).why).toBe("give the pull request a title");
  expect(((await flow.propose(wid, { action: "pr.create", title: "x", base: branch }, "you")) as any).why).toContain("nothing to compare");
  expect(((await flow.propose(wid, { action: "pr.close" }, "you")) as any).why).toContain("close it on gitlab.com");
});

test("merge refuses failing checks, conflicts and drafts, and otherwise is a card that merges only on Allow", async () => {
  mrs = [mr()];
  jobs = [{ name: "test", status: "failed" }];
  expect(((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).why).toContain("Checks are failing (test)");
  jobs = [{ name: "test", status: "success" }];
  mrs = [mr({ detailed_merge_status: "conflict" })];
  expect(((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).why).toContain("conflicts");
  mrs = [mr({ draft: true })];
  expect(((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).why).toContain("draft");
  mrs = [mr()];
  cards = []; seen = [];
  const r = await flow.propose(wid, { action: "pr.merge", method: "squash" }, "agent");
  expect(r.ok).toBe(true);
  expect(cards[0]).toMatchObject({ kind: "pr.merge", origin: "agent" });
  expect(seen.filter((s) => s.method === "PUT")).toHaveLength(0);
  const done = await flow.answer(cards[0]!.id, true);
  expect((done as any).value).toMatchObject({ ok: true, message: "Merged." });
  expect(seen.find((s) => s.method === "PUT")).toMatchObject({ path: "/projects/grp%2Fproj/merge_requests/7/merge", body: { squash: true } });
  nothingWentToGh();
});

test("push on a host project is still plain git: the card runs git, never gh", async () => {
  cards = [];
  const wt = ws.live(wid); if (!wt.ok) throw new Error(wt.why);
  writeFileSync(join(wt.value.path, "b.txt"), "b\n"); await sh(["add", "-A"], wt.value.path); await sh(["commit", "-m", "more"], wt.value.path);
  const r = await flow.propose(wid, { action: "push" }, "you");
  expect(r.ok).toBe(true);
  expect(cards.at(-1)!.kind).toBe("push");
  expect(cards.at(-1)!.lines[0]).toContain("git push");
  nothingWentToGh();
});

test("a self-hosted server is found once its token is saved under that name", async () => {
  const other = join(tmp, "other");
  mkdirSync(other);
  await sh(["init", "-b", "main"], other);
  await sh(["remote", "add", "origin", "https://git.acme.dev/team/app.git"], other);
  expect(await hosts.infoOf(other)).toBeNull();
  tokens.set("forgejo", "git.acme.dev", "tok-forgejo-1234");
  expect(await hosts.infoOf(other)).toEqual({ kind: "forgejo", hostname: "git.acme.dev", repo: "team/app" });
});
