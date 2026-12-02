// Protocol v1, git flow subset: stage, push, pull request, review comments. Additive within v1.
// Every outward step (push, PR create, merge, close) is a pending action: core describes it, only the shell's answer runs it (ADR 0005).
import { z } from "zod";
import { WorkspaceStatus } from "./workspaces";

export const PendingKind = z.enum(["push", "pr.create", "pr.compare", "pr.merge", "pr.close"]);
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

export const PrCheck = z.object({ name: z.string().max(200), state: z.enum(["pass", "fail", "pending", "skipped"]) });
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
});
export type PrInfo = z.infer<typeof PrInfo>;

export const ReviewComment = z.object({
  id: z.string().max(32),
  path: z.string().max(4096),
  line: z.number().int().min(1),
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

export const GitFlowRequest = z.discriminatedUnion("type", [
  /** Stage or unstage files (the index only; the working tree is never touched). */
  z.object({ type: z.literal("workspace.stage"), id: Id, paths: z.array(z.string().max(4096)).min(1).max(500), staged: z.boolean() }),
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
  z.object({ type: z.literal("workspace.review.list"), id: Id }),
  z.object({
    type: z.literal("workspace.review.add"), id: Id, path: z.string().max(4096), line: z.number().int().min(1).max(1_000_000),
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
  z.object({ type: z.literal("workspace.stage.result"), id: z.string(), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.action.pending"), action: PendingAction }),
  z.object({ type: z.literal("workspace.action.done"), actionId: z.string(), workspaceId: z.string(), kind: PendingKind, ok: z.boolean(), message: z.string().max(1200), url: z.string().max(2000).optional() }),
  z.object({ type: z.literal("workspace.pr.status.result"), id: z.string(), gh: GhState, pr: PrInfo.nullable(), compareUrl: z.string().max(2000).nullable(), note: z.string().max(400).nullable() }),
  z.object({ type: z.literal("workspace.review.result"), id: z.string(), comments: z.array(ReviewComment) }),
  z.object({ type: z.literal("workspace.review.sent"), id: z.string(), count: z.number().int() }),
]);
