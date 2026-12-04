// The pull requests page against real temp repos, a local bare "GitHub" and a fake `gh`. Nothing here touches a real remote.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrListItem } from "@belay/protocol";
import { gitRun } from "./git";
import { GitFlow, makeGhRun } from "./gitflow";
import { Pulls, parseList } from "./pulls";
import { Workspaces } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-pulls-")));
const repo = join(tmp, "repo");
const bare = join(tmp, "origin.git");
const fake = join(tmp, "fakebin");
const log = join(fake, "calls.log");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
const flag = (name: string, on: boolean) => { const f = join(fake, name); if (on) writeFileSync(f, ""); else rmSync(f, { force: true }); };

const MINE = [
  { number: 3, url: "https://github.com/acme/widgets/pull/3", title: "Add the feature", isDraft: false, reviewDecision: "APPROVED", mergeable: "MERGEABLE", headRefName: "feature", baseRefName: "main", updatedAt: "2026-12-03T10:00:00Z", author: { login: "me" },
    statusCheckRollup: [{ __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" }, { __typename: "StatusContext", context: "lint", state: "PENDING" }] },
  { number: 4, url: "https://github.com/acme/widgets/pull/4", title: "Both mine and asked of me", isDraft: true, reviewDecision: "", mergeable: "UNKNOWN", headRefName: "other", baseRefName: "main", updatedAt: "2026-12-01T10:00:00Z", author: { login: "me" }, statusCheckRollup: [] },
];
const REVIEW = [
  { number: 4, url: "https://github.com/acme/widgets/pull/4", title: "Both mine and asked of me", isDraft: true, reviewDecision: "", mergeable: "UNKNOWN", headRefName: "other", baseRefName: "main", updatedAt: "2026-12-01T10:00:00Z", author: { login: "me" }, statusCheckRollup: [] },
  { number: 9, url: "https://github.com/acme/widgets/pull/9", title: "Theirs", isDraft: false, reviewDecision: "REVIEW_REQUIRED", mergeable: "CONFLICTING", headRefName: "theirs", baseRefName: "main", updatedAt: "2026-12-04T10:00:00Z", author: { login: "sam" },
    statusCheckRollup: [{ name: "build", conclusion: "FAILURE" }] },
];

const FAKE_GH = `#!/bin/bash
D="$(dirname "$0")"
echo "$*" >> "$D/calls.log"
case "$1 $2" in
  "--version "*) [ -e "$D/nogh" ] && exit 127; exit 0;;
  "auth status") [ -e "$D/signedout" ] && exit 1; exit 0;;
  "pr list")
    if [ -e "$D/offline" ]; then echo 'error connecting to api.github.com: dial tcp: lookup api.github.com: no such host' >&2; exit 1; fi
    case "$*" in *"--author @me"*) cat "$D/mine.json";; *) cat "$D/review.json";; esac; exit 0;;
  "pr view") echo '{"headRefName":"theirs","baseRefName":"main","title":"Theirs","state":"OPEN"}'; exit 0;;
esac
echo "unexpected: $*" >&2; exit 2
`;

let ws: Workspaces;
let pulls: Pulls;

beforeAll(async () => {
  mkdirSync(repo, { recursive: true }); mkdirSync(fake, { recursive: true });
  await gitRun(["init", "--bare", "-b", "main", bare], tmp);
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@e.com"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  // Looks like GitHub in config; real fetches are rewritten to the local bare repo.
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  await git(["config", `url.${bare}.insteadOf`, "https://github.com/acme/widgets.git"]);
  await git(["push", bare, "main"]);
  // PR #9's head lives at refs/pull/9/head on the "remote", two commits past main.
  await git(["checkout", "-q", "-b", "theirs"]);
  writeFileSync(join(repo, "b.txt"), "new file\n"); writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  await git(["add", "-A"]); await git(["commit", "-m", "their work"]);
  await git(["push", bare, "theirs:refs/pull/9/head"]);
  await git(["checkout", "-q", "main"]); await git(["branch", "-D", "theirs"]);
  writeFileSync(join(fake, "gh"), FAKE_GH); chmodSync(join(fake, "gh"), 0o755);
  writeFileSync(join(fake, "mine.json"), JSON.stringify(MINE)); writeFileSync(join(fake, "review.json"), JSON.stringify(REVIEW));
  ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt") });
  const env = { PATH: "/usr/bin:/bin", HOME: tmp };
  const gh = makeGhRun(env, tmp, [fake]);
  pulls = new Pulls({ ws, git: gitRun, gh, flow: new GitFlow({ ws, git: gitRun, gh, onPending: () => {}, ghTtlMs: 0 }) });
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

test("no projects: one problem word, and gh is never asked", async () => {
  const r = await pulls.list();
  expect(r).toMatchObject({ items: [], problem: "no-projects" });
  expect(calls()).toEqual([]);
});

test("lists mine and review-requested once each, newest first, with checks and the flags", async () => {
  expect((await ws.addProject(repo)).ok).toBe(true);
  const r = await pulls.list();
  expect(r.problem).toBe("none");
  expect(r.items.map((i) => i.number)).toEqual([9, 3, 4]);
  for (const i of r.items) expect(PrListItem.safeParse(i).success).toBe(true);
  const [theirs, feature, both] = r.items;
  expect(theirs).toMatchObject({ repo: "acme/widgets", projectId: "repo", mine: false, reviewRequested: true, author: "sam", review: "review-required", mergeable: "no", checksState: "fail" });
  expect(feature).toMatchObject({ mine: true, reviewRequested: false, review: "approved", checksState: "pending", workspaceId: null });
  expect(feature!.checks.map((c) => c.state)).toEqual(["pass", "pending"]);
  expect(both).toMatchObject({ mine: true, reviewRequested: true, draft: true, checksState: "none" });
  // It asked through the user's own gh with argv arrays, per repo, open PRs only.
  expect(calls().filter((c) => c.startsWith("pr list")).every((c) => c.includes("--repo acme/widgets") && c.includes("--state open"))).toBe(true);
});

test("a workspace on the PR's branch is linked", async () => {
  const w = await ws.createWorkspace("repo", "Feature", "");
  if (!w.ok) throw new Error(w.why);
  // Pretend the workspace's branch is the PR head: rename its branch in git, then in the record by creating a matching one.
  await git(["branch", "-m", w.value.branch, "feature"], w.value.path);
  (ws.workspace(w.value.id) as { branch: string }).branch = "feature";
  const r = await pulls.list();
  expect(r.items.find((i) => i.number === 3)!.workspaceId).toBe(w.value.id);
  expect(r.items.find((i) => i.number === 9)!.workspaceId).toBeNull();
});

test("open into review: fetches the head, shows the whole PR as the diff, and reuses the workspace next time", async () => {
  const a = await pulls.open("repo", 9);
  if (!a.ok) throw new Error(a.why);
  expect(a.value.created).toBe(true);
  const st = await ws.status(a.value.workspaceId);
  if (!st.ok) throw new Error(st.why);
  expect(st.value.files.map((f) => f.path).sort()).toEqual(["a.txt", "b.txt"]);
  expect(st.value.files.every((f) => f.staged)).toBe(true);
  const w = ws.workspace(a.value.workspaceId)!;
  expect(w).toMatchObject({ branch: "belay/pr-9", base: "main", title: "Review #9: Theirs" });
  const d = await ws.diff(a.value.workspaceId, "a.txt");
  expect(d.ok && d.value.diff).toContain("+two");
  const b = await pulls.open("repo", 9);
  expect(b.ok && b.value).toEqual({ workspaceId: a.value.workspaceId, created: false });
  expect((await pulls.list()).items.find((i) => i.number === 9)!.workspaceId).toBe(a.value.workspaceId);
  // Nothing was pushed or sent anywhere: the bare repo has no belay branch.
  expect((await gitRun(["for-each-ref", "refs/heads"], bare)).stdout).not.toContain("belay");
});

test("opening refuses what cannot be opened", async () => {
  expect(await pulls.open("nope", 1)).toMatchObject({ ok: false });
  expect(await pulls.open("repo", 0)).toMatchObject({ ok: false });
});

test("offline, signed out and no gh each come back as one problem, never a partial lie", async () => {
  flag("offline", true);
  expect(await pulls.list()).toMatchObject({ items: [], problem: "offline" });
  flag("offline", false);
  flag("signedout", true);
  expect(await pulls.list()).toMatchObject({ items: [], problem: "signed-out" });
  flag("signedout", false);
  flag("nogh", true);
  expect(await pulls.list()).toMatchObject({ items: [], problem: "no-gh" });
  flag("nogh", false);
});

test("a project that is not on GitHub is skipped, and says so when it is the only one", async () => {
  const other = join(tmp, "plain");
  mkdirSync(other);
  await git(["init", "-b", "main"], other);
  await git(["config", "user.name", "T"], other); await git(["config", "user.email", "t@e.com"], other);
  writeFileSync(join(other, "x"), "x"); await git(["add", "-A"], other); await git(["commit", "-m", "i"], other);
  const solo = new Workspaces({ stateDir: join(tmp, "state2"), root: join(tmp, "wt2") });
  await solo.addProject(other);
  const p = new Pulls({ ws: solo, git: gitRun, gh: makeGhRun({ PATH: "/usr/bin:/bin" }, tmp, [fake]), flow: new GitFlow({ ws: solo, git: gitRun, gh: makeGhRun({ PATH: "/usr/bin:/bin" }, tmp, [fake]), onPending: () => {}, ghTtlMs: 0 }) });
  expect(await p.list()).toMatchObject({ items: [], problem: "no-github-projects" });
});

test("parseList: bad shapes are null, odd rows are dropped", () => {
  expect(parseList("nope")).toBeNull();
  expect(parseList("{}")).toBeNull();
  expect(parseList(JSON.stringify([{ nope: 1 }, { number: 1, title: "x" }]))!.length).toBe(1);
});
