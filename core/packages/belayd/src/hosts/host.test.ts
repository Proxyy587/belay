// B-085: git hosts. Each client talks to a local fake HTTP server (no network). The fake servers follow each host's documented REST
// shapes; the real wire formats are UNVERIFIED against live servers.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HostTokens, detectHost, hostFor, kindOfHostname, type HostKind, type RemoteInfo } from "./host";

test("detectHost reads https and ssh remotes of all four hosts, and leaves GitHub to gh", () => {
  const rows: [string, RemoteInfo | null][] = [
    ["https://gitlab.com/group/proj.git", { kind: "gitlab", hostname: "gitlab.com", repo: "group/proj" }],
    ["git@gitlab.com:group/sub/proj.git", { kind: "gitlab", hostname: "gitlab.com", repo: "group/sub/proj" }],
    ["ssh://git@gitlab.example.com:2222/team/app.git", { kind: "gitlab", hostname: "gitlab.example.com", repo: "team/app" }],
    ["https://oauth2:tok@gitlab.com/g/p", { kind: "gitlab", hostname: "gitlab.com", repo: "g/p" }],
    ["https://bitbucket.org/ws/repo.git", { kind: "bitbucket", hostname: "bitbucket.org", repo: "ws/repo" }],
    ["https://me@bitbucket.org/ws/repo.git", { kind: "bitbucket", hostname: "bitbucket.org", repo: "ws/repo" }],
    ["git@bitbucket.org:ws/repo.git", { kind: "bitbucket", hostname: "bitbucket.org", repo: "ws/repo" }],
    ["https://codeberg.org/me/thing.git", { kind: "forgejo", hostname: "codeberg.org", repo: "me/thing" }],
    ["git@gitea.com:me/thing.git", { kind: "forgejo", hostname: "gitea.com", repo: "me/thing" }],
    ["https://forgejo.acme.dev/o/r", { kind: "forgejo", hostname: "forgejo.acme.dev", repo: "o/r" }],
    ["https://dev.azure.com/acme/Web%20Site/_git/app", { kind: "azure", hostname: "dev.azure.com", repo: "acme/Web Site/app" }],
    ["https://acme@dev.azure.com/acme/proj/_git/app", { kind: "azure", hostname: "dev.azure.com", repo: "acme/proj/app" }],
    ["git@ssh.dev.azure.com:v3/acme/proj/app", { kind: "azure", hostname: "dev.azure.com", repo: "acme/proj/app" }],
    ["https://acme.visualstudio.com/proj/_git/app", { kind: "azure", hostname: "dev.azure.com", repo: "acme/proj/app" }],
    ["https://github.com/o/r.git", null],
    ["git@github.com:o/r.git", null],
    ["https://git.example.com/o/r.git", null],
    ["https://gitlab.com/onlyone", null],
    ["https://bitbucket.org/a/b/c", null],
    ["not a url", null],
    ["", null],
  ];
  for (const [url, want] of rows) expect({ url, got: detectHost(url) }).toEqual({ url, got: want });
});

test("a self-hosted server is recognised only through the user's own hostname map", () => {
  expect(detectHost("https://git.example.com/o/r.git")).toBeNull();
  expect(detectHost("https://git.example.com/o/r.git", { "git.example.com": "forgejo" })).toEqual({ kind: "forgejo", hostname: "git.example.com", repo: "o/r" });
  expect(detectHost("https://git.example.com/o/r.git", { "git.example.com": "github" })).toBeNull();
  expect(kindOfHostname("GitHub.com")).toBe("github");
  expect(detectHost("https://git.example.com/o/r.git", { "git.example.com": "nonsense" })).toBeNull();
});

// ---- fake servers

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-hosts-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const TOKEN = "tok-SECRET-123456";
interface Seen { method: string; path: string; headers: Record<string, string>; body: any }
let seen: Seen[] = [];
let respond: (s: Seen) => { status?: number; json?: unknown } = () => ({ json: {} });
let server: ReturnType<typeof Bun.serve>;
let base = "";
beforeAll(() => {
  server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const text = await req.text();
      const s: Seen = { method: req.method, path: u.pathname + u.search, headers: Object.fromEntries(req.headers), body: text ? JSON.parse(text) : undefined };
      seen.push(s);
      const r = respond(s);
      return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));

const tokens = () => { const t = new HostTokens(join(tmp, `t-${Math.random().toString(36).slice(2)}.json`)); return t; };
const make = (info: RemoteInfo, t = tokens(), withToken = true) => { if (withToken) t.set(info.kind, info.hostname, TOKEN); return { t, host: hostFor(info, t, { baseUrl: base }) }; };
const INFO: Record<HostKind, RemoteInfo> = {
  gitlab: { kind: "gitlab", hostname: "gitlab.com", repo: "grp/sub/proj" },
  bitbucket: { kind: "bitbucket", hostname: "bitbucket.org", repo: "ws/repo" },
  forgejo: { kind: "forgejo", hostname: "codeberg.org", repo: "me/thing" },
  azure: { kind: "azure", hostname: "dev.azure.com", repo: "acme/proj/app" },
};

test("GitLab: lists merge requests, creates one, reads pipeline jobs, merges, with the token in the header only", async () => {
  const { host } = make(INFO.gitlab);
  seen = [];
  respond = (s) => {
    if (s.method === "GET" && s.path.startsWith("/projects/grp%2Fsub%2Fproj/merge_requests?")) return { json: [{ iid: 4, web_url: "https://gitlab.com/grp/sub/proj/-/merge_requests/4", title: "Add x", author: { username: "ann" }, source_branch: "x", target_branch: "main", draft: false, detailed_merge_status: "mergeable", updated_at: "2026-12-01T00:00:00Z" }] };
    if (s.method === "POST") return { json: { iid: 5, web_url: "https://gitlab.com/grp/sub/proj/-/merge_requests/5" } };
    if (s.path.endsWith("/merge_requests/4")) return { json: { iid: 4, title: "Add x", head_pipeline: { id: 77 } } };
    if (s.path.startsWith("/projects/grp%2Fsub%2Fproj/pipelines/77/jobs")) return { json: [{ name: "test", status: "failed", web_url: "https://gitlab.com/j/1" }, { name: "lint", status: "success" }, { name: "deploy", status: "manual" }, { name: "build", status: "running" }] };
    return { json: {} };
  };
  const l = await host.listPulls();
  expect(l.ok && l.value[0]).toMatchObject({ number: 4, title: "Add x", author: "ann", headBranch: "x", baseBranch: "main", mergeable: "yes", draft: false });
  const c = await host.createPull({ title: "T", body: "B", head: "feat", base: "main", draft: true });
  expect(c).toEqual({ ok: true, value: { number: 5, url: "https://gitlab.com/grp/sub/proj/-/merge_requests/5" } });
  const post = seen.find((s) => s.method === "POST")!;
  expect(post.body).toEqual({ source_branch: "feat", target_branch: "main", title: "Draft: T", description: "B" });
  const ch = await host.checks((l as any).value[0]);
  expect(ch.ok && ch.value.map((x) => `${x.name}:${x.state}`)).toEqual(["test:fail", "lint:pass", "deploy:skipped", "build:pending"]);
  expect(await host.merge((l as any).value[0], "squash")).toEqual({ ok: true, value: null });
  expect(seen.at(-1)).toMatchObject({ method: "PUT", path: "/projects/grp%2Fsub%2Fproj/merge_requests/4/merge", body: { squash: true } });
  expect(seen.every((s) => s.headers["private-token"] === TOKEN)).toBe(true);
  expect(seen.some((s) => s.path.includes(TOKEN) || JSON.stringify(s.body ?? "").includes(TOKEN))).toBe(false);
  expect((await host.merge((l as any).value[0], "rebase") as any).why).toContain("merge commit or a squash");
});

test("Bitbucket: lists, creates, reads statuses, merges with a bearer token", async () => {
  const { host } = make(INFO.bitbucket);
  seen = [];
  respond = (s) => {
    if (s.method === "GET" && s.path.startsWith("/repositories/ws/repo/pullrequests?")) return { json: { values: [{ id: 9, title: "Fix", author: { display_name: "Bo" }, source: { branch: { name: "fix" } }, destination: { branch: { name: "main" } }, links: { html: { href: "https://bitbucket.org/ws/repo/pull-requests/9" } }, updated_on: "2026-12-02" }] } };
    if (s.method === "POST" && s.path.endsWith("/pullrequests")) return { json: { id: 10, links: { html: { href: "https://bitbucket.org/ws/repo/pull-requests/10" } } } };
    if (s.path.includes("/pullrequests/9/statuses")) return { json: { values: [{ name: "build", state: "SUCCESSFUL", url: "https://ci.example/1" }, { name: "e2e", state: "FAILED" }, { name: "slow", state: "INPROGRESS" }] } };
    return { json: {} };
  };
  const l = await host.listPulls();
  expect(l.ok && l.value[0]).toMatchObject({ number: 9, author: "Bo", headBranch: "fix", baseBranch: "main", url: "https://bitbucket.org/ws/repo/pull-requests/9" });
  expect(await host.createPull({ title: "T", body: "B", head: "feat", base: "main", draft: false })).toEqual({ ok: true, value: { number: 10, url: "https://bitbucket.org/ws/repo/pull-requests/10" } });
  expect(seen.find((s) => s.method === "POST")!.body).toMatchObject({ title: "T", source: { branch: { name: "feat" } }, destination: { branch: { name: "main" } } });
  const ch = await host.checks((l as any).value[0]);
  expect(ch.ok && ch.value.map((x) => `${x.name}:${x.state}`)).toEqual(["build:pass", "e2e:fail", "slow:pending"]);
  await host.merge((l as any).value[0], "squash");
  expect(seen.at(-1)).toMatchObject({ method: "POST", path: "/repositories/ws/repo/pullrequests/9/merge", body: { merge_strategy: "squash" } });
  expect(seen.every((s) => s.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
});

test("Forgejo and Gitea: lists, creates, reads commit statuses, merges with a token header", async () => {
  const { host } = make(INFO.forgejo);
  seen = [];
  respond = (s) => {
    if (s.method === "GET" && s.path.startsWith("/repos/me/thing/pulls?")) return { json: [{ number: 3, html_url: "https://codeberg.org/me/thing/pulls/3", title: "WIP: draft thing", user: { login: "cy" }, head: { ref: "a", sha: "abc1234" }, base: { ref: "main" }, mergeable: true, updated_at: "2026-12-03" }] };
    if (s.method === "POST" && s.path === "/repos/me/thing/pulls") return { json: { number: 4, html_url: "https://codeberg.org/me/thing/pulls/4" } };
    if (s.path === "/repos/me/thing/commits/abc1234/status") return { json: { statuses: [{ context: "ci/woodpecker", status: "success", target_url: "https://ci.example/2" }, { context: "lint", status: "failure" }, { context: "x", status: "pending" }] } };
    return { json: {} };
  };
  const l = await host.listPulls();
  expect(l.ok && l.value[0]).toMatchObject({ number: 3, draft: true, mergeable: "yes", headSha: "abc1234", author: "cy" });
  expect(await host.createPull({ title: "T", body: "B", head: "feat", base: "main", draft: false })).toEqual({ ok: true, value: { number: 4, url: "https://codeberg.org/me/thing/pulls/4" } });
  const ch = await host.checks((l as any).value[0]);
  expect(ch.ok && ch.value.map((x) => `${x.name}:${x.state}`)).toEqual(["ci/woodpecker:pass", "lint:fail", "x:pending"]);
  await host.merge((l as any).value[0], "rebase");
  expect(seen.at(-1)).toMatchObject({ method: "POST", path: "/repos/me/thing/pulls/3/merge", body: { Do: "rebase" } });
  expect(seen.every((s) => s.headers.authorization === `token ${TOKEN}`)).toBe(true);
});

test("Azure DevOps: lists active pull requests, creates, reads statuses, completes with the head commit", async () => {
  const { host } = make(INFO.azure);
  seen = [];
  respond = (s) => {
    if (s.method === "GET" && s.path.startsWith("/acme/proj/_apis/git/repositories/app/pullrequests?")) return { json: { value: [{ pullRequestId: 12, title: "Add y", createdBy: { displayName: "Di" }, sourceRefName: "refs/heads/y", targetRefName: "refs/heads/main", isDraft: true, mergeStatus: "conflicts", creationDate: "2026-12-04", lastMergeSourceCommit: { commitId: "deadbeef1" } }] } };
    if (s.method === "POST") return { json: { pullRequestId: 13 } };
    if (s.path.includes("/pullrequests/12/statuses")) return { json: { value: [{ context: { name: "build" }, state: "succeeded", targetUrl: "https://dev.azure.com/b/1" }, { context: { name: "e2e" }, state: "failed" }, { context: { name: "docs" }, state: "notApplicable" }, { context: { name: "q" }, state: "pending" }] } };
    return { json: {} };
  };
  const l = await host.listPulls();
  expect(l.ok && l.value[0]).toMatchObject({ number: 12, draft: true, mergeable: "no", headBranch: "y", baseBranch: "main", url: "https://dev.azure.com/acme/proj/_git/app/pullrequest/12", headSha: "deadbeef1" });
  expect(await host.createPull({ title: "T", body: "B", head: "feat", base: "main", draft: false })).toEqual({ ok: true, value: { number: 13, url: "https://dev.azure.com/acme/proj/_git/app/pullrequest/13" } });
  expect(seen.find((s) => s.method === "POST")!.body).toMatchObject({ sourceRefName: "refs/heads/feat", targetRefName: "refs/heads/main", title: "T" });
  const ch = await host.checks((l as any).value[0]);
  expect(ch.ok && ch.value.map((x) => `${x.name}:${x.state}`)).toEqual(["build:pass", "e2e:fail", "docs:skipped", "q:pending"]);
  await host.merge((l as any).value[0], "squash");
  expect(seen.at(-1)).toMatchObject({ method: "PATCH", body: { status: "completed", lastMergeSourceCommit: { commitId: "deadbeef1" }, completionOptions: { mergeStrategy: "squash" } } });
  expect(seen.every((s) => s.headers.authorization === `Basic ${Buffer.from(`:${TOKEN}`).toString("base64")}`)).toBe(true);
});

test("each failure is one plain line: no token, a refused token, not found, a server error that echoes the token, offline", async () => {
  for (const kind of ["gitlab", "bitbucket", "forgejo", "azure"] as HostKind[]) {
    const none = make(INFO[kind], tokens(), false).host;
    seen = [];
    const r = await none.listPulls();
    expect(r).toMatchObject({ ok: false, problem: "no-token" });
    expect((r as any).why).toContain(INFO[kind].hostname);
    expect(seen).toHaveLength(0); // nothing is sent without a token, and nothing falls back to gh
  }
  const { host } = make(INFO.gitlab);
  respond = () => ({ status: 401, json: {} });
  expect(await host.listPulls()).toMatchObject({ ok: false, problem: "bad-token" });
  respond = () => ({ status: 404, json: {} });
  expect(await host.listPulls()).toMatchObject({ ok: false, problem: "not-found" });
  respond = () => ({ status: 500, json: { message: `boom ${TOKEN} twice ${TOKEN}` } });
  const e = await host.listPulls();
  expect(e).toMatchObject({ ok: false, problem: "failed" });
  expect(JSON.stringify(e)).not.toContain(TOKEN);
  const t = tokens();
  t.set("gitlab", "gitlab.com", TOKEN);
  const dead = hostFor(INFO.gitlab, t, { baseUrl: "http://127.0.0.1:1", timeoutMs: 500 });
  expect(await dead.listPulls()).toMatchObject({ ok: false, problem: "offline" });
});

test("tokens are stored 0600, listed without their values, redacted from text, and cleared", () => {
  const file = join(tmp, "sub", "tokens.json");
  const t = new HostTokens(file);
  t.set("gitlab", "GitLab.com", TOKEN);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(t.get("gitlab", "gitlab.com")).toBe(TOKEN);
  expect(t.connected()).toEqual([{ kind: "gitlab", hostname: "gitlab.com" }]);
  expect(JSON.stringify(t.connected())).not.toContain(TOKEN);
  expect(t.redact(`failed with ${TOKEN}`)).toBe("failed with [hidden]");
  expect(new HostTokens(file).has("gitlab", "gitlab.com")).toBe(true);
  t.clear("gitlab", "gitlab.com");
  expect(new HostTokens(file).has("gitlab", "gitlab.com")).toBe(false);
  expect(() => readFileSync(file)).toThrow();
});
