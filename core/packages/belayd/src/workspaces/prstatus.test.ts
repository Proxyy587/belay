// B-070 part 4 (a, c): the PR status strip's data and merge gating, against real temp repos and a fake `gh` built from gh's documented
// `--json` fields. Real gh output is UNVERIFIED (docs/gap/verify-live.md).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PendingAction } from "@belay/protocol";
import { PrInfo } from "@belay/protocol";
import { gitRun } from "./git";
import { GitFlow, makeGhRun, parsePr } from "./gitflow";
import { Workspaces } from "./service";

const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-prstatus-")));
const repo = join(tmp, "repo"), fake = join(tmp, "fakebin");
const git = async (a: string[], cwd = repo) => { const r = await gitRun(a, cwd); if (r.code) throw new Error(a.join(" ") + r.stderr); return r.stdout; };
const calls = () => (existsSync(join(fake, "calls.log")) ? readFileSync(join(fake, "calls.log"), "utf8").split("\n").filter(Boolean) : []);
const setPr = (o: Record<string, unknown>) => writeFileSync(join(fake, "pr.json"), JSON.stringify({ number: 5, url: "https://github.com/acme/widgets/pull/5", title: "T", state: "OPEN", isDraft: false, reviewDecision: "APPROVED", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", baseRefName: "main", statusCheckRollup: [{ __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS", detailsUrl: "https://github.com/acme/widgets/actions/runs/11/job/22" }], ...o }));
const setRepo = (o: Record<string, unknown> | null) => { const f = join(fake, "repo.json"); if (o) writeFileSync(f, JSON.stringify(o)); else rmSync(f, { force: true }); };

const FAKE_GH = `#!/bin/bash
D="$(dirname "$0")"
echo "$*" >> "$D/calls.log"
case "$1 $2" in
  "--version "*) exit 0;;
  "auth status") exit 0;;
  "pr view") cat "$D/pr.json"; exit 0;;
  "repo view") if [ -e "$D/repo.json" ]; then cat "$D/repo.json"; exit 0; fi; echo "boom" >&2; exit 1;;
  "pr merge") exit 0;;
esac
echo "unexpected: $*" >&2; exit 2
`;

let flow: GitFlow, wid: string;
beforeAll(async () => {
  mkdirSync(repo, { recursive: true }); mkdirSync(fake, { recursive: true });
  await git(["init", "-b", "main"]); await git(["config", "user.name", "T"]); await git(["config", "user.email", "t@example.com"]);
  writeFileSync(join(repo, "a.txt"), "a\n"); await git(["add", "-A"]); await git(["commit", "-m", "init"]);
  await git(["remote", "add", "origin", "https://github.com/acme/widgets.git"]);
  writeFileSync(join(fake, "gh"), FAKE_GH); chmodSync(join(fake, "gh"), 0o755);
  const ws = new Workspaces({ stateDir: join(tmp, "state"), root: join(tmp, "wt") });
  await ws.addProject(repo);
  const r = await ws.createWorkspace("repo", "Feature", "");
  if (!r.ok) throw new Error(r.why);
  wid = r.value.id;
  await git(["commit", "--allow-empty", "-m", "work"], r.value.path);
  flow = new GitFlow({ ws, git: gitRun, gh: makeGhRun({ PATH: "/usr/bin:/bin", HOME: tmp }, tmp, [fake]), onPending: () => {}, ghTtlMs: 0 });
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

test("parsePr: behind base, base branch, check links; unknown and missing fields are tolerated", () => {
  const p = parsePr(JSON.stringify({ number: 1, mergeStateStatus: "BEHIND", baseRefName: "main", somethingNew: { x: 1 },
    statusCheckRollup: [{ name: "a", conclusion: "FAILURE", detailsUrl: "https://github.com/o/r/actions/runs/9/job/8" }, { context: "b", state: "SUCCESS", targetUrl: "https://ci.example/b" }, { name: "c" }, null, 7] }))!;
  expect(p).toMatchObject({ behind: true, baseBranch: "main", checksState: "fail" });
  expect(p.checks[0]).toEqual({ name: "a", state: "fail", link: "https://github.com/o/r/actions/runs/9/job/8" });
  expect(p.checks[1]).toEqual({ name: "b", state: "pass", link: "https://ci.example/b" });
  expect(p.checks[2]).toEqual({ name: "c", state: "pending" });
  expect(PrInfo.safeParse(p).success).toBe(true);
  const bare = parsePr(JSON.stringify({ number: 2 }))!;
  expect(bare).toMatchObject({ behind: false, baseBranch: "", checks: [], review: "none", mergeable: "unknown", state: "open" });
  expect(parsePr(JSON.stringify({ number: 3, mergeStateStatus: ["x"], statusCheckRollup: "nope" }))).toMatchObject({ behind: false, checks: [] });
  expect(parsePr("[]")).toBeNull();
});

test("merge is blocked with one plain reason when checks fail, the branch is behind, or it conflicts", async () => {
  setPr({ statusCheckRollup: [{ name: "build", conclusion: "SUCCESS" }, { name: "lint", conclusion: "FAILURE" }, { name: "unit", conclusion: "TIMED_OUT" }] });
  let r = await flow.propose(wid, { action: "pr.merge" }, "you");
  expect(r).toEqual({ ok: false, why: "Checks are failing (lint, unit): fix them before merging." });
  setPr({ mergeStateStatus: "BEHIND" });
  r = await flow.propose(wid, { action: "pr.merge" }, "you");
  expect(r).toEqual({ ok: false, why: "This branch is behind main: update it from main before merging." });
  setPr({ mergeable: "CONFLICTING" });
  r = await flow.propose(wid, { action: "pr.merge" }, "you");
  expect(r).toEqual({ ok: false, why: "This branch conflicts with main: resolve the conflicts before merging." });
  setPr({ isDraft: true });
  expect((await flow.propose(wid, { action: "pr.merge" }, "you") as any).why).toBe("This pull request is a draft: mark it ready before merging.");
  setPr({ reviewDecision: "CHANGES_REQUESTED" });
  expect((await flow.propose(wid, { action: "pr.merge" }, "you") as any).why).toBe("Changes were requested: address them before merging.");
  expect(calls().some((c) => c.startsWith("pr merge"))).toBe(false);
});

test("merge method comes from the repo's settings; a method the repo forbids is refused", async () => {
  setPr({});
  setRepo({ mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true });
  const card = ((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).value as PendingAction;
  expect(card.lines[0]).toBe("gh pr merge 5 --squash");
  const bad = await flow.propose(wid, { action: "pr.merge", method: "merge" }, "you");
  expect(bad).toEqual({ ok: false, why: "This repository does not allow merge commits: use squash or rebase." });
  const ok = ((await flow.propose(wid, { action: "pr.merge", method: "rebase" }, "you")) as any).value as PendingAction;
  expect(ok.lines[0]).toBe("gh pr merge 5 --rebase");
  // settings unreadable or in an unknown shape: fall back to a plain merge, never guess a forbidden method into a refusal
  setRepo(null);
  expect((((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).value as PendingAction).lines[0]).toBe("gh pr merge 5 --merge");
  writeFileSync(join(fake, "repo.json"), "[]");
  expect((((await flow.propose(wid, { action: "pr.merge" }, "you")) as any).value as PendingAction).lines[0]).toBe("gh pr merge 5 --merge");
  // nothing ran without an answer
  expect(calls().some((c) => c.startsWith("pr merge"))).toBe(false);
});
