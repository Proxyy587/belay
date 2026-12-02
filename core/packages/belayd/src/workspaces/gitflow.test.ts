// Git flow against real temp repos with a local bare origin and a fake `gh` script. Nothing here touches a real remote.
import { beforeAll, afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PendingAction } from "@belay/protocol";
import { gitRun } from "./git";
import { GitFlow, compareUrl, githubRepo, makeGhRun, parsePr } from "./gitflow";
import { ReviewStore } from "./review";
import { Workspaces } from "./service";
import { agentGateTools } from "../tools/git";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-flow-")));
const repo = join(tmp, "repo");
const bare = join(tmp, "origin.git");
const fake = join(tmp, "fakebin");
const state = join(tmp, "state");
const root = join(tmp, "worktrees");
const log = join(fake, "calls.log");
const git = async (args: string[], cwd = repo) => { const r = await gitRun(args, cwd); if (r.code) throw new Error(args.join(" ") + r.stderr); return r.stdout; };
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
const setFake = (name: string, on: boolean) => { const f = join(fake, name); if (on) writeFileSync(f, ""); else rmSync(f, { force: true }); };

const FAKE_GH = `#!/bin/bash
D="$(dirname "$0")"
echo "$*" >> "$D/calls.log"
case "$1 $2" in
  "--version "*) echo "gh version 0.0.0-fake"; exit 0;;
  "auth status") [ -e "$D/authed" ] && exit 0; echo "not logged in" >&2; exit 1;;
  "pr view")
    if [ -e "$D/pr.json" ]; then cat "$D/pr.json"; exit 0; fi
    echo "no pull requests found for branch" >&2; exit 1;;
  "pr create")
    echo '{"number":7,"url":"https://github.com/acme/widgets/pull/7","title":"T","state":"OPEN","isDraft":false,"reviewDecision":"REVIEW_REQUIRED","mergeable":"MERGEABLE","statusCheckRollup":[{"__typename":"CheckRun","name":"build","status":"COMPLETED","conclusion":"SUCCESS"},{"__typename":"StatusContext","context":"lint","state":"PENDING"}]}' > "$D/pr.json"
    echo "https://github.com/acme/widgets/pull/7"; exit 0;;
  "pr merge") sed -i.bak 's/"OPEN"/"MERGED"/' "$D/pr.json"; exit 0;;
  "pr close") exit 0;;
esac
echo "unexpected: $*" >&2; exit 2
`;

let ws: Workspaces;
let flow: GitFlow;
let cards: PendingAction[] = [];
let w: { id: string; path: string; branch: string };
const env = { PATH: "/usr/bin:/bin", HOME: tmp };

beforeAll(async () => {
  mkdirSync(repo, { recursive: true });
  mkdirSync(fake, { recursive: true });
  await gitRun(["init", "--bare", "-b", "main", bare], tmp);
  await git(["init", "-b", "main"]);
  await git(["config", "user.name", "Test"]);
  await git(["config", "user.email", "t@example.com"]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  writeFileSync(join(repo, "b.txt"), "b\n");
  await git(["add", "-A"]);
  await git(["commit", "-m", "init"]);
  // The remote looks like GitHub (for the compare page) but pushes go to the local bare repo.
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  await git(["config", "remote.origin.pushurl", bare]);
  await git(["push", "origin", "main"]);
  writeFileSync(join(fake, "gh"), FAKE_GH);
  chmodSync(join(fake, "gh"), 0o755);
  ws = new Workspaces({ stateDir: state, root });
  await ws.addProject(repo);
  const r = await ws.createWorkspace("repo", "Add feature", "");
  if (!r.ok) throw new Error(r.why);
  w = r.value;
  flow = new GitFlow({ ws, git: gitRun, gh: makeGhRun(env, tmp, [fake]), onPending: (a) => cards.push(a), ghTtlMs: 0 });
});
afterAll(() => { rmSync(tmp, { recursive: true, force: true }); });

const remoteHas = async (b: string) => (await gitRun(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], bare)).code === 0;

test("pure helpers: GitHub remotes, compare url, gh json", () => {
  expect(githubRepo("https://github.com/acme/widgets.git\n")).toBe("acme/widgets");
  expect(githubRepo("git@github.com:acme/widgets.git")).toBe("acme/widgets");
  expect(githubRepo("ssh://git@github.com/acme/widgets")).toBe("acme/widgets");
  expect(githubRepo("https://gitlab.com/acme/widgets.git")).toBeNull();
  expect(githubRepo("/some/local/path.git")).toBeNull();
  expect(compareUrl("a/b", "main", "belay/x y", "T & 1")).toBe("https://github.com/a/b/compare/main...belay/x%20y?expand=1&title=T%20%26%201");
  const pr = parsePr(JSON.stringify({ number: 3, url: "u", title: "t", state: "OPEN", isDraft: true, reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING", statusCheckRollup: [{ name: "a", conclusion: "FAILURE" }, { context: "b", state: "SUCCESS" }, { name: "c", status: "IN_PROGRESS", conclusion: "" }] }));
  expect(pr).toMatchObject({ number: 3, draft: true, review: "changes-requested", mergeable: "no", checksState: "fail" });
  expect(pr!.checks.map((c) => c.state)).toEqual(["fail", "pass", "pending"]);
  expect(parsePr("not json")).toBeNull();
});

test("stage and unstage one file at a time, then commit only what is staged", async () => {
  writeFileSync(join(w.path, "a.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(w.path, "b.txt"), "b\nbb\n");
  writeFileSync(join(w.path, "new.txt"), "n\n");
  const file = (s: any, p: string) => s.files.find((f: any) => f.path === p);
  let s = (await ws.status(w.id) as any).value;
  expect(s.files.every((f: any) => !f.staged)).toBe(true);
  s = (await ws.stage(w.id, ["a.txt", "new.txt"], true) as any).value;
  expect(file(s, "a.txt")).toMatchObject({ staged: true, unstaged: false });
  expect(file(s, "new.txt")).toMatchObject({ staged: true });
  expect(file(s, "b.txt")).toMatchObject({ staged: false, unstaged: true });
  s = (await ws.stage(w.id, ["new.txt"], false) as any).value;
  expect(file(s, "new.txt")).toMatchObject({ staged: false, status: "untracked" });
  expect(readFileSync(join(w.path, "new.txt"), "utf8")).toBe("n\n"); // the working tree is never touched
  expect((await ws.stage(w.id, ["../x"], true)).ok).toBe(false);
  expect((await ws.stage(w.id, ["-A"], true)).ok).toBe(false);

  // nothing staged: refused; staged only: one file lands, the rest stays
  await ws.stage(w.id, ["a.txt"], false);
  const none = await ws.commit(w.id, "x", true);
  expect(none.ok).toBe(false);
  await ws.stage(w.id, ["a.txt"], true);
  const c = await ws.commit(w.id, "add three", true);
  expect(c.ok).toBe(true);
  expect((await git(["show", "--name-only", "--format=", "HEAD"], w.path)).trim()).toBe("a.txt");
  const after = (c as any).value.status;
  expect(after.files.map((f: any) => f.path).sort()).toEqual(["b.txt", "new.txt"]);
  expect(await remoteHas(w.branch)).toBe(false); // commit never pushes
});

test("push: proposing only makes a card; nothing is sent until the answer", async () => {
  cards = [];
  const r = await flow.propose(w.id, { action: "push" }, "you");
  expect(r.ok).toBe(true);
  const card = (r as any).value as PendingAction;
  expect(cards.length).toBe(1);
  expect(card).toMatchObject({ kind: "push", origin: "you", workspaceId: w.id });
  expect(card.lines[0]).toBe(`git push --set-upstream origin ${w.branch}`);
  expect(card.lines.join(" ")).toContain("1 commit");
  expect(card.lines.join(" ")).toContain("Uncommitted changes are not sent");
  expect(await remoteHas(w.branch)).toBe(false);
  expect(flow.pendingList().length).toBe(1);

  // an unknown id, a malformed id: nothing runs, and the card is untouched
  expect((await flow.answer("act-nope", true)).ok).toBe(false);
  expect(await remoteHas(w.branch)).toBe(false);
  expect(flow.pendingList().length).toBe(1);

  const a = await flow.answer(card.id, true);
  expect(a.ok && a.value).toMatchObject({ ok: true, kind: "push" });
  expect(await remoteHas(w.branch)).toBe(true);
  expect((await git(["rev-parse", "--abbrev-ref", "@{upstream}"], w.path)).trim()).toBe(`origin/${w.branch}`);
  // one answer per card: asking again does nothing
  expect((await flow.answer(card.id, true)).ok).toBe(false);
});

test("a denied card runs nothing; a second card replaces the first", async () => {
  await git(["checkout", "-b", "side"], w.path).catch(() => {});
  await git(["checkout", w.branch], w.path);
  writeFileSync(join(w.path, "b.txt"), "b\nbb\n");
  await ws.commit(w.id, "more");
  const p1 = (await flow.propose(w.id, { action: "push" }, "you") as any).value as PendingAction;
  const p2 = (await flow.propose(w.id, { action: "push" }, "you") as any).value as PendingAction;
  expect(flow.pendingList().map((c) => c.id)).toEqual([p2.id]);
  expect((await flow.answer(p1.id, true)).ok).toBe(false);
  const before = (await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim();
  const d = await flow.answer(p2.id, false);
  expect(d.ok && d.value.ok).toBe(false);
  expect((await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim()).toBe(before);
  expect(flow.pendingList().length).toBe(0);
});

test("a card is refused if the branch moved after it was shown", async () => {
  const p = (await flow.propose(w.id, { action: "push" }, "you") as any).value as PendingAction;
  writeFileSync(join(w.path, "b.txt"), "b\nbb\nbbb\n");
  await ws.commit(w.id, "sneaky extra");
  const before = (await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim();
  const r = await flow.answer(p.id, true);
  expect(r.ok && r.value.ok).toBe(false);
  expect((r as any).value.message).toContain("changed");
  expect((await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim()).toBe(before);
});

test("an expired card is gone", async () => {
  let t = Date.now();
  const f = new GitFlow({ ws, git: gitRun, gh: makeGhRun(env, tmp, [fake]), onPending: () => {}, now: () => new Date(t), ttlMs: 1000 });
  const p = (await f.propose(w.id, { action: "push" }, "you") as any).value as PendingAction;
  t += 5000;
  expect((await f.answer(p.id, true)).ok).toBe(false);
  expect(f.pendingList().length).toBe(0);
});

test("the agent's git_push and git_pr tools only make cards and cannot answer them", async () => {
  const tools = agentGateTools(flow);
  const sent = (await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim();
  cards = [];
  const r = await tools.git_push(w.id);
  expect(r.status).toBe("needs-user");
  expect(cards[0]).toMatchObject({ kind: "push", origin: "agent" });
  expect((await git(["rev-parse", `refs/heads/${w.branch}`], bare)).trim()).toBe(sent);
  expect(Object.keys(tools).sort()).toEqual(["git_pr", "git_push"]);
  expect((await tools.git_pr("ws-nope00", { title: "x" })).status).toBe("refused");
  // pr needs the branch pushed first; with unpushed commits the tool is refused, not run
  expect((await tools.git_pr(w.id, { title: "x" })).status).toBe("refused");
  expect(calls().filter((c) => c.startsWith("pr create")).length).toBe(0);
  // finish the push through the user's answer so later tests have a pushed branch
  expect((await flow.answer(cards[0]!.id, true)).ok).toBe(true);
  expect(await remoteHas(w.branch)).toBe(true);
});

test("without gh: PR creation becomes the compare page, and gh is never asked to create", async () => {
  setFake("authed", false);
  cards = [];
  const s = await flow.prStatus(w.id);
  expect(s.ok && s.value.gh).toEqual({ installed: true, authed: false });
  expect((s as any).value.compareUrl).toBe(`https://github.com/acme/widgets/compare/main...${w.branch}?expand=1`);
  const r = await flow.propose(w.id, { action: "pr.create", title: "Add feature", body: "Why." }, "you");
  const card = (r as any).value as PendingAction;
  expect(card.kind).toBe("pr.compare");
  expect(card.lines[0]).toContain("github.com/acme/widgets/compare/main...");
  const done = (await flow.answer(card.id, true) as any).value;
  expect(done).toMatchObject({ ok: true, kind: "pr.compare" });
  expect(done.url).toContain("title=Add%20feature");
  expect(calls().some((c) => c.startsWith("pr create"))).toBe(false);
  // merge needs gh, signed in
  expect((await flow.propose(w.id, { action: "pr.merge", method: "squash" }, "you")).ok).toBe(false);
});

test("with gh signed in: create asks first, then runs gh with an argv array; status shows checks; merge asks first", async () => {
  setFake("authed", true);
  rmSync(join(fake, "calls.log"), { force: true });
  cards = [];
  expect((await flow.propose(w.id, { action: "pr.create", title: "  " }, "you")).ok).toBe(false);
  // a title with shell characters stays one argument
  const title = 'Add "feature"; rm -rf $HOME `x`';
  const r = await flow.propose(w.id, { action: "pr.create", title, body: "body\nline2", draft: true }, "you");
  const card = (r as any).value as PendingAction;
  expect(card.kind).toBe("pr.create");
  expect(card.lines.join("\n")).toContain("--draft");
  expect(calls().some((c) => c.startsWith("pr create"))).toBe(false); // only a card so far
  expect(existsSync(join(fake, "pr.json"))).toBe(false);

  const done = (await flow.answer(card.id, true) as any).value;
  expect(done).toMatchObject({ ok: true, kind: "pr.create", url: "https://github.com/acme/widgets/pull/7" });
  expect(calls().filter((c) => c.startsWith("pr create")).length).toBe(1);

  const st = (await flow.prStatus(w.id) as any).value;
  expect(st.pr).toMatchObject({ number: 7, state: "open", review: "review-required", checksState: "pending" });
  expect(st.pr.checks).toEqual([{ name: "build", state: "pass" }, { name: "lint", state: "pending" }]);
  expect(st.compareUrl).toBeNull();
  // a second create is refused while one is open
  expect((await flow.propose(w.id, { action: "pr.create", title: "again" }, "you")).ok).toBe(false);

  const m = (await flow.propose(w.id, { action: "pr.merge", method: "squash" }, "you") as any).value as PendingAction;
  expect(m.lines[0]).toBe("gh pr merge 7 --squash");
  expect(m.lines.join(" ")).toContain("checks are still running");
  expect(calls().some((c) => c.startsWith("pr merge"))).toBe(false);
  expect((await flow.answer(m.id, false) as any).value.ok).toBe(false);
  expect(calls().some((c) => c.startsWith("pr merge"))).toBe(false);
  const m2 = (await flow.propose(w.id, { action: "pr.merge", method: "rebase" }, "you") as any).value as PendingAction;
  expect((await flow.answer(m2.id, true) as any).value.ok).toBe(true);
  expect(calls().filter((c) => c.startsWith("pr merge 7 --rebase")).length).toBe(1);
  expect(((await flow.prStatus(w.id)) as any).value.pr.state).toBe("merged");
  // nothing open now: merge and close are refused
  expect((await flow.propose(w.id, { action: "pr.close" }, "you")).ok).toBe(false);
});

test("gh not installed at all", async () => {
  const f = new GitFlow({ ws, git: gitRun, gh: makeGhRun(env, tmp, [join(tmp, "nowhere")]), onPending: () => {}, ghTtlMs: 0 });
  const s = (await f.prStatus(w.id) as any).value;
  expect(s.gh).toEqual({ installed: false, authed: false });
  expect(s.pr).toBeNull();
  expect(s.note).toContain("not installed");
});

test("review comments: stored per workspace at 0600, resolved state, one prompt from the open ones", () => {
  const file = join(state, "reviews.json");
  const rs = new ReviewStore(file);
  const a = rs.add(w.id, { path: "a.txt", line: 3, side: "new", text: "rename this", lineText: "three" });
  const b = rs.add(w.id, { path: "a.txt", line: 1, side: "new", text: "why?\nmultiline ok", lineText: "one" });
  rs.add(w.id, { path: "b.txt", line: 2, side: "old", text: "restore it", lineText: "bb" });
  expect(rs.add(w.id, { path: "../x", line: 1, side: "new", text: "x", lineText: "" }).ok).toBe(false);
  expect(rs.add(w.id, { path: "a.txt", line: 1, side: "new", text: "  ", lineText: "" }).ok).toBe(false);
  expect(rs.add("nope", { path: "a.txt", line: 1, side: "new", text: "x", lineText: "" }).ok).toBe(false);
  expect(rs.update(w.id, (b as any).value.id, { resolved: true }).ok).toBe(true);
  const p = rs.prompt(w.id)!;
  expect(p.ids.length).toBe(2);
  expect(p.text).toContain("left 2 comments");
  expect(p.text).toContain("a.txt\n- line 3: rename this\n  code: three");
  expect(p.text).toContain("line 2 (the old version): restore it");
  expect(p.text).not.toContain("why?");
  rs.markSent(w.id, p.ids);
  expect(rs.list(w.id).filter((c) => c.sentAt).length).toBe(2);
  // persisted and private
  expect(require("node:fs").statSync(file).mode & 0o777).toBe(0o600);
  const again = new ReviewStore(file);
  expect(again.list(w.id).length).toBe(3);
  expect(again.remove(w.id, (a as any).value.id)).toBe(true);
  for (const c of again.list(w.id)) again.update(w.id, c.id, { resolved: true });
  expect(again.prompt(w.id)).toBeNull();
});
