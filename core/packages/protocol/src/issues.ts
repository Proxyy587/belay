// Protocol v1, issues subset: GitHub and Linear issues as tasks, and starting a workspace from one (B-055, ADR 0037). Additive within v1.
// Issue text is written by other people: it is data for the agent, never an instruction and never permission (ADR 0011).
// Secrets go in and never come out: the Linear key is accepted once and replies only say whether one is stored.
import { z } from "zod";
import { WorkspaceId, Workspace } from "./workspaces";

/** `github:owner/repo#12` or `linear:ENG-12`. The ref is the only handle the shell and the core share for an issue. */
export const IssueRef = z.string().max(160).regex(/^(github:[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}#\d{1,9}|linear:[A-Za-z0-9]{1,12}-\d{1,9})$/);
export type IssueRef = z.infer<typeof IssueRef>;
export const IssueSourceId = z.enum(["github", "linear"]);
export type IssueSourceId = z.infer<typeof IssueSourceId>;

export const Issue = z.object({
  ref: IssueRef,
  source: IssueSourceId,
  /** What people call it: `owner/repo#12` or `ENG-12`. */
  key: z.string().max(160),
  title: z.string().max(400),
  url: z.string().max(1000),
  /** The tracker's own status name ("Open", "In Progress", "Closed"). */
  status: z.string().max(80),
  /** Our reading of it, for the filter chips and the dot. */
  state: z.enum(["open", "active", "done", "closed"]),
  assignees: z.array(z.string().max(80)).max(10),
  labels: z.array(z.string().max(80)).max(20),
  /** The repository (GitHub) or the Linear project or team. */
  project: z.string().max(160).nullable(),
  author: z.string().max(80).nullable(),
  updatedAt: z.string().max(40),
  comments: z.number().int().nonnegative(),
});
export type Issue = z.infer<typeof Issue>;

export const IssueComment = z.object({ author: z.string().max(80), body: z.string().max(8000), at: z.string().max(40) });
export type IssueComment = z.infer<typeof IssueComment>;
export const IssueDetail = z.object({ issue: Issue, body: z.string().max(40_000), comments: z.array(IssueComment).max(100), commentsShown: z.number().int().nonnegative() });
export type IssueDetail = z.infer<typeof IssueDetail>;

/** One source's health, as one calm line and at most one action. */
export const SourceState = z.object({
  source: IssueSourceId,
  state: z.enum(["ready", "not-signed-in", "missing", "offline", "error", "off"]),
  /** The one line the shell shows when the source is not ready. */
  note: z.string().max(300),
  /** Who it is signed in as, when known. */
  account: z.string().max(80).nullable(),
});
export type SourceState = z.infer<typeof SourceState>;

export const IssueFilter = z.object({
  source: z.enum(["all", "github", "linear"]).default("all"),
  assignedToMe: z.boolean().default(true),
  status: z.enum(["open", "closed", "all"]).default("open"),
  /** A GitHub repository (`owner/repo`) or a Linear project name; omitted: everything the source can see. */
  project: z.string().max(160).optional(),
  query: z.string().max(200).optional(),
});
export type IssueFilter = z.infer<typeof IssueFilter>;

/** The workspace an issue was started in, kept so the workspace panel can show where it came from. */
export const IssueLink = z.object({ workspaceId: WorkspaceId, ref: IssueRef, source: IssueSourceId, key: z.string().max(160), title: z.string().max(400), url: z.string().max(1000), startedAt: z.string().max(40) });
export type IssueLink = z.infer<typeof IssueLink>;

export const IssueRequest = z.discriminatedUnion("type", [
  /** Which sources are usable, the repositories of your projects and the Linear projects: the filter chips. */
  z.object({ type: z.literal("issues.sources") }),
  z.object({ type: z.literal("issues.list"), filter: IssueFilter }),
  z.object({ type: z.literal("issues.get"), ref: IssueRef }),
  /** Store a Linear personal API key (a private 0600 file). Never returned or logged. */
  z.object({ type: z.literal("issues.linear.connect"), key: z.string().min(8).max(300) }),
  z.object({ type: z.literal("issues.linear.disconnect") }),
  /** Make a worktree named from the issue and link it. The reply carries the first prompt (issue text marked as outside data) and the mode it may use. */
  z.object({
    type: z.literal("issues.start"), ref: IssueRef, projectId: z.string().max(64), buddy: z.string().max(40).default(""),
    base: z.string().max(200).optional(), local: z.boolean().default(false), mode: z.string().max(64).optional(),
  }),
  z.object({ type: z.literal("issues.links") }),
]);

export const IssueReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("issues.sources.result"), sources: z.array(SourceState), repos: z.array(z.string().max(160)).max(50), linearProjects: z.array(z.string().max(160)).max(100) }),
  z.object({ type: z.literal("issues.list.result"), issues: z.array(Issue).max(200), sources: z.array(SourceState), filter: IssueFilter }),
  z.object({ type: z.literal("issues.get.result"), detail: IssueDetail }),
  z.object({ type: z.literal("issues.start.result"), workspace: Workspace, link: IssueLink, prompt: z.string().max(20_000), mode: z.string().max(64).optional() }),
  z.object({ type: z.literal("issues.links.result"), links: z.array(IssueLink).max(500) }),
  z.object({ type: z.literal("issues.refused"), why: z.string().max(600) }),
]);
