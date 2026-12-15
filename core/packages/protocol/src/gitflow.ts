// Protocol v1, git flow subset: stage, push, pull request, review comments. Additive within v1.
// Every outward step (push, PR create, merge, close) is a pending action: core describes it, only the shell's answer runs it (ADR 0005).
import { z } from "zod";
import { WorkspaceStatus } from "./workspaces";

export const PendingKind = z.enum(["push", "pr.create", "pr.compare", "pr.merge", "pr.close", "pr.thread.reply", "pr.thread.resolve", "port.kill", "checkpoint.restore"]);
export type PendingKind = z.infer<typeof PendingKind>;

/** A card waiting for your answer. `lines` are exactly what will run and what it does; nothing else will. */
export const PendingAction = z.object({
  id: z.string().max(64),
  workspaceId: z.string(),
  kind: PendingKind,
  /** Who asked: you pressed the button, or the workspace's agent used its git tool. Either way only your answer runs it. */
  origin: z.enum(["you", "agent"]),
  title: z.string().max(200),
  lines: z.array(z.string().max(1200)).max(20),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type PendingAction = z.infer<typeof PendingAction>;

export const GhState = z.object({ installed: z.boolean(), authed: z.boolean() });
export type GhState = z.infer<typeof GhState>;

export const PrCheck = z.object({
  name: z.string().max(200), state: z.enum(["pass", "fail", "pending", "skipped"]),
  /** The check's details page (a GitHub Actions job address, usually). Omitted when gh gave none. */
  link: z.string().max(1000).optional(),
});
export const PrInfo = z.object({
  number: z.number().int(),
  url: z.string().max(1000),
  title: z.string().max(400),
  state: z.enum(["open", "merged", "closed"]),
  draft: z.boolean(),
  review: z.enum(["approved", "changes-requested", "review-required", "none"]),
  mergeable: z.enum(["yes", "no", "unknown"]),
  checks: z.array(PrCheck).max(100),
  checksState: z.enum(["pass", "fail", "pending", "none"]),
  /** The base branch has commits this branch lacks (GitHub's mergeStateStatus BEHIND). */
  behind: z.boolean(),
  baseBranch: z.string().max(300),
});
export type PrInfo = z.infer<typeof PrInfo>;

export const ReviewComment = z.object({
  id: z.string().max(32),
  path: z.string().max(4096),
  line: z.number().int().min(1),
  /** Last line of a range comment; absent for a single line. */
  endLine: z.number().int().min(1).optional(),
  /** The agent turn whose changes this comment was made on, when it was made in a turn diff. */
  turnId: z.string().max(32).optional(),
  side: z.enum(["new", "old"]),
  text: z.string().max(4000),
  /** The code on that line when the comment was made, so the agent sees what you meant. */
  lineText: z.string().max(400),
  resolved: z.boolean(),
  createdAt: z.string(),
  /** When this comment was last sent to the agent, or null. */
  sentAt: z.string().nullable(),
});
export type ReviewComment = z.infer<typeof ReviewComment>;

const Id = z.string().max(16);

/** The git hosts besides GitHub (B-085). GitHub goes through the user's own `gh`; these use a token the user pastes. */
export const HostKindId = z.enum(["gitlab", "bitbucket", "forgejo", "azure"]);
export type HostKindId = z.infer<typeof HostKindId>;
/** One host the shell can show: connected (a token is stored, its value never leaves belayd) and how many of your projects live there. */
export const GitHostEntry = z.object({ kind: HostKindId, hostname: z.string().max(253), connected: z.boolean(), projects: z.number().int().min(0) });
export type GitHostEntry = z.infer<typeof GitHostEntry>;

/** The words of one reviewer on a thread. Written by other people: the shell shows it, and agents get it quoted as data. */
export const PrThreadComment = z.object({ author: z.string().max(100), body: z.string().max(2000), createdAt: z.string().max(40) });
export const PrThread = z.object({
  id: z.string().max(100),
  path: z.string().max(4096),
  line: z.number().int().nullable(),
  resolved: z.boolean(),
  outdated: z.boolean(),
  comments: z.array(PrThreadComment).max(20),
});
export type PrThread = z.infer<typeof PrThread>;

const SendPick = { engine: z.string().max(48), model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: z.string().max(16).optional(), account: z.string().max(40).optional() };

export const GitFlowRequest = z.discriminatedUnion("type", [
  /** Stage or unstage files (the index only; the working tree is never touched). */
  z.object({ type: z.literal("workspace.stage"), id: Id, paths: z.array(z.string().max(4096)).min(1).max(500), staged: z.boolean() }),
  /** The right panel's git: local branches, and what you can do to them. Nothing outward; refused in plain words. */
  z.object({ type: z.literal("workspace.branches"), id: Id }),
  z.object({ type: z.literal("workspace.branch.create"), id: Id, name: z.string().max(200) }),
  /** Refused while tracked files have uncommitted changes. */
  z.object({ type: z.literal("workspace.branch.switch"), id: Id, name: z.string().max(200) }),
  z.object({ type: z.literal("workspace.branch.rename"), id: Id, name: z.string().max(200) }),
  /** Fast-forward from the branch's own remote copy. Never merges or rebases. */
  z.object({ type: z.literal("workspace.pull"), id: Id }),
  /** The last commits on this branch (not only since the base), each marked pushed or not. */
  z.object({ type: z.literal("workspace.log"), id: Id }),
  /** A one-line summary of what is staged (or of everything, when `onlyStaged` is false). No model is called. */
  z.object({ type: z.literal("workspace.commit.suggest"), id: Id, onlyStaged: z.boolean().default(false) }),
  /** package.json scripts and Makefile targets this workspace's folder has. */
  z.object({ type: z.literal("workspace.scripts"), id: Id }),
  /** Ask to do something outward. Nothing runs: core answers with a pending card (`workspace.action.pending`). */
  z.object({
    type: z.literal("workspace.action.propose"), id: Id, action: z.enum(["push", "pr.create", "pr.merge", "pr.close"]),
    title: z.string().max(256).optional(), body: z.string().max(20_000).optional(), base: z.string().max(200).optional(),
    draft: z.boolean().optional(), method: z.enum(["merge", "squash", "rebase"]).optional(),
  }),
  /** Your answer to a card. Only this runs the action. */
  z.object({ type: z.literal("workspace.action.answer"), actionId: z.string().max(64), allow: z.boolean() }),
  z.object({ type: z.literal("workspace.pr.status"), id: Id }),
  /** Poll this workspace's pull request while its pane is open; `open: false` stops. */
  z.object({ type: z.literal("workspace.pr.watch"), id: Id, open: z.boolean() }),
  /** CI watch: read the failing check's log tail (scrubbed, bounded) so the shell can show it. Sends nothing. */
  z.object({ type: z.literal("workspace.pr.ci.prepare"), id: Id, check: z.string().max(200).optional() }),
  /** Your press on "Ask the Crew buddy to fix it": the core re-reads the log and sends it through the normal agent path. */
  z.object({
    type: z.literal("workspace.pr.ci.send"), id: Id, check: z.string().max(200), engine: z.string().max(48),
    model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: z.string().max(16).optional(), account: z.string().max(40).optional(),
  }),
  /** Git hosts: which are connected or needed. Replies with `host.state`. */
  z.object({ type: z.literal("host.list") }),
  /** Store a personal access token for a host (a private 0600 file). The token is never returned, logged or put in an error. */
  z.object({ type: z.literal("host.token.set"), kind: HostKindId, hostname: z.string().min(3).max(253).regex(/^[A-Za-z0-9.-]+$/), token: z.string().min(6).max(500) }),
  z.object({ type: z.literal("host.token.clear"), kind: HostKindId, hostname: z.string().min(3).max(253).regex(/^[A-Za-z0-9.-]+$/) }),
  /** One tap: read every failing check's log (up to 3), scrub it, and send one prompt to the workspace's agent. Only your press sends. */
  z.object({ type: z.literal("pr.fixchecks"), id: Id, ...SendPick }),
  /** The review threads on this workspace's pull request (read only). */
  z.object({ type: z.literal("pr.threads.list"), id: Id }),
  /** One tap: send the open threads to the workspace's agent as quoted feedback. */
  z.object({ type: z.literal("pr.threads.address"), id: Id, ...SendPick }),
  /** Ask to reply on a thread: core answers with a card; nothing is posted until you Allow it. */
  z.object({ type: z.literal("pr.thread.reply"), id: Id, threadId: z.string().max(100), body: z.string().min(1).max(4000) }),
  z.object({ type: z.literal("pr.thread.resolve"), id: Id, threadId: z.string().max(100) }),
  /** Watch this workspace's pull request and get a notice (through your notification settings) on failed checks, requested changes and merge. */
  z.object({ type: z.literal("workspace.pr.notify"), id: Id, on: z.boolean() }),
  z.object({ type: z.literal("workspace.pr.notify.list") }),
  z.object({ type: z.literal("workspace.review.list"), id: Id }),
  z.object({
    type: z.literal("workspace.review.add"), id: Id, path: z.string().max(4096), line: z.number().int().min(1).max(1_000_000),
    endLine: z.number().int().min(1).max(1_000_000).optional(), turnId: z.string().max(32).optional(),
    side: z.enum(["new", "old"]).default("new"), text: z.string().min(1).max(4000), lineText: z.string().max(400).default(""),
  }),
  z.object({ type: z.literal("workspace.review.update"), id: Id, commentId: z.string().max(32), text: z.string().min(1).max(4000).optional(), resolved: z.boolean().optional() }),
  z.object({ type: z.literal("workspace.review.delete"), id: Id, commentId: z.string().max(32) }),
  /** Turn the open comments into one message to the workspace's agent (the agent.send path). */
  z.object({
    type: z.literal("workspace.review.send"), id: Id, engine: z.string().max(48),
    model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: z.string().max(16).optional(), account: z.string().max(40).optional(),
  }),
]);

export const GitFlowEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.branches.result"), id: z.string(), current: z.string().max(200), branches: z.array(z.object({ name: z.string().max(200), current: z.boolean(), upstream: z.string().max(200).nullable() })).max(200) }),
  z.object({ type: z.literal("workspace.pull.result"), id: z.string(), message: z.string().max(400), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.log.result"), id: z.string(), upstream: z.string().max(200).nullable(), commits: z.array(z.object({ sha: z.string().max(64), subject: z.string().max(500), author: z.string().max(200), at: z.string(), pushed: z.boolean().nullable() })).max(50) }),
  z.object({ type: z.literal("workspace.commit.suggest.result"), id: z.string(), message: z.string().max(300) }),
  z.object({ type: z.literal("workspace.scripts.result"), id: z.string(), scripts: z.array(z.object({ id: z.string().max(100), name: z.string().max(100), source: z.enum(["package.json", "Makefile"]), command: z.string().max(200) })).max(80) }),
  z.object({ type: z.literal("workspace.stage.result"), id: z.string(), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.action.pending"), action: PendingAction }),
  z.object({ type: z.literal("workspace.action.done"), actionId: z.string(), workspaceId: z.string(), kind: PendingKind, ok: z.boolean(), message: z.string().max(1200), url: z.string().max(2000).optional() }),
  z.object({ type: z.literal("workspace.pr.status.result"), id: z.string(), gh: GhState, pr: PrInfo.nullable(), compareUrl: z.string().max(2000).nullable(), note: z.string().max(400).nullable(), /** Set when the project is on GitLab, Bitbucket, Forgejo/Gitea or Azure DevOps (no `gh`). */ host: HostKindId.optional() }),
  z.object({ type: z.literal("workspace.pr.ci.result"), id: z.string(), prNumber: z.number().int(), check: z.string().max(200), text: z.string().max(8000), truncated: z.boolean() }),
  /** The workspaces whose pull request is being watched. */
  z.object({ type: z.literal("workspace.pr.notify.state"), ids: z.array(z.string().max(16)).max(100) }),
  z.object({ type: z.literal("workspace.pr.ci.sent"), id: z.string(), check: z.string().max(200) }),
  /** `skipped`: failing checks whose logs Belay could not read, so the shell can say so. */
  z.object({ type: z.literal("pr.fixchecks.sent"), id: z.string(), checks: z.array(z.string().max(200)).max(10), skipped: z.array(z.string().max(200)).max(100) }),
  z.object({ type: z.literal("host.state"), hosts: z.array(GitHostEntry).max(50) }),
  z.object({ type: z.literal("pr.threads.result"), id: z.string(), prNumber: z.number().int(), threads: z.array(PrThread).max(50) }),
  z.object({ type: z.literal("pr.threads.sent"), id: z.string(), count: z.number().int() }),
  z.object({ type: z.literal("workspace.review.result"), id: z.string(), comments: z.array(ReviewComment) }),
  /** `queued`: the agent was working, so the message goes as its next turn instead of interrupting it. */
  z.object({ type: z.literal("workspace.review.sent"), id: z.string(), count: z.number().int(), queued: z.boolean().optional() }),
]);

// ---- Turn diffs (B-070): what each agent turn changed in a workspace.

export const TurnDiffFile = z.object({
  path: z.string().max(4096),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  binary: z.boolean(),
  /** You put this file back with Undo. */
  undone: z.boolean().optional(),
});
export type TurnDiffFile = z.infer<typeof TurnDiffFile>;

export const TurnDiff = z.object({
  turnId: z.string().max(32),
  workspaceId: z.string().max(16),
  /** The words you sent, on one line. */
  prompt: z.string().max(300),
  startedAt: z.string(),
  endedAt: z.string(),
  files: z.array(TurnDiffFile).max(300),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  /** More files changed than are listed, or the patch was cut at its size cap. */
  truncated: z.boolean(),
});
export type TurnDiff = z.infer<typeof TurnDiff>;

export const TurnDiffRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("turn.diff.list"), id: Id }),
  /** One turn's patch; with `path`, only that file's part. */
  z.object({ type: z.literal("turn.diff.get"), id: Id, turnId: z.string().max(32), path: z.string().max(4096).optional() }),
  /** Put one file back as it was before this turn. Refused, nothing written, when the file is not exactly as the turn left it. */
  z.object({ type: z.literal("turn.file.undo"), id: Id, turnId: z.string().max(32), path: z.string().max(4096) }),
  /** B-107: the commits this workspace's branch has made since its base branch, and one of them as a patch. */
  z.object({ type: z.literal("workspace.commits"), id: Id }),
  z.object({ type: z.literal("workspace.commits.diff"), id: Id, sha: z.string().max(64) }),
]);

export const CommitInfo = z.object({
  sha: z.string().max(64),
  subject: z.string().max(500),
  author: z.string().max(200),
  at: z.string(),
  files: z.number().int().min(0),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
});
export type CommitInfo = z.infer<typeof CommitInfo>;

export const TurnDiffEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("turn.diff.list.result"), id: z.string(), turns: z.array(TurnDiff) }),
  z.object({ type: z.literal("turn.diff.get.result"), id: z.string(), turnId: z.string(), path: z.string(), diff: z.string(), truncated: z.boolean() }),
  z.object({ type: z.literal("turn.file.undo.result"), id: z.string(), turnId: z.string(), path: z.string(), turn: TurnDiff }),
  /** Pushed to every client when a turn that changed files ends. */
  z.object({ type: z.literal("turn.diff.updated"), id: z.string(), turn: TurnDiff }),
  z.object({ type: z.literal("workspace.commits.result"), id: z.string(), base: z.string(), commits: z.array(CommitInfo).max(100), truncated: z.boolean() }),
  z.object({ type: z.literal("workspace.commits.diff.result"), id: z.string(), sha: z.string(), diff: z.string(), truncated: z.boolean() }),
]);

// ---- Pull requests page (B-054): your open PRs and the ones waiting on you, across your projects, through the user's own `gh`.

/** One open pull request. `workspaceId` is set when a Belay workspace made it (or was opened to review it). */
export const PrListItem = z.object({
  projectId: z.string().max(64),
  projectName: z.string().max(200),
  /** owner/name on GitHub */
  repo: z.string().max(200),
  number: z.number().int(),
  url: z.string().max(1000),
  title: z.string().max(400),
  author: z.string().max(100),
  headBranch: z.string().max(300),
  baseBranch: z.string().max(300),
  draft: z.boolean(),
  review: z.enum(["approved", "changes-requested", "review-required", "none"]),
  mergeable: z.enum(["yes", "no", "unknown"]),
  checks: z.array(PrCheck).max(100),
  checksState: z.enum(["pass", "fail", "pending", "none"]),
  updatedAt: z.string().max(40),
  /** You opened it. */
  mine: z.boolean(),
  /** GitHub asked you to review it. */
  reviewRequested: z.boolean(),
  workspaceId: z.string().nullable(),
  /** Which host it is on. Absent: GitHub. */
  host: HostKindId.optional(),
});
export type PrListItem = z.infer<typeof PrListItem>;

/** Why the list is empty or partial, in one word the shell turns into one line and one action. */
export const PrListProblem = z.enum(["none", "no-gh", "signed-out", "offline", "no-projects", "no-github-projects", "failed", "needs-token"]);
export type PrListProblem = z.infer<typeof PrListProblem>;

export const PullsRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pr.list") }),
  /** Open a pull request into review: the workspace that already has it, or a new one made from it (read-only fetch). */
  z.object({ type: z.literal("pr.review.open"), projectId: z.string().max(64), number: z.number().int().min(1).max(10_000_000) }),
]);

export const PullsEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pr.list.result"), items: z.array(PrListItem).max(300), problem: PrListProblem, note: z.string().max(400).nullable(), at: z.string() }),
  z.object({ type: z.literal("pr.review.open.result"), projectId: z.string(), number: z.number().int(), workspaceId: z.string(), created: z.boolean() }),
]);
