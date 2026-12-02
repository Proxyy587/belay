// Protocol v1, races subset: one prompt, several contenders, each its own worktree and agent session. Additive within v1.
import { z } from "zod";
import { AgentId, Effort } from "./agents";
import { FileChange, WorkspaceId } from "./workspaces";

export const RaceId = z.string().regex(/^race-[a-z0-9]{6}$/);
export const MIN_CONTENDERS = 2;
export const MAX_CONTENDERS = 5;

/** What one contender runs on: any installed agent, any of its models, any of its accounts. The same agent twice is valid. */
export const ContenderSpec = z.object({
  engine: AgentId,
  model: z.string().max(200).optional(),
  mode: z.string().max(64).optional(),
  effort: Effort.optional(),
  account: z.string().max(40).optional(),
});
export type ContenderSpec = z.infer<typeof ContenderSpec>;

export const ContenderState = z.enum(["queued", "working", "needs-you", "done", "failed", "stopped"]);
export type ContenderState = z.infer<typeof ContenderState>;

/** The user's own verify command, run in that contender's worktree after it finishes. */
export const VerifyResult = z.object({
  state: z.enum(["none", "running", "passed", "failed", "timeout"]),
  code: z.number().int().nullable(),
  /** The last part of the output, capped. */
  tail: z.string().max(4000),
  ms: z.number().int().nonnegative().nullable(),
});
export type VerifyResult = z.infer<typeof VerifyResult>;

export const Contender = z.object({
  /** 1-based, also the branch suffix: belay/<title>-<n>. */
  n: z.number().int().min(1).max(MAX_CONTENDERS),
  workspaceId: WorkspaceId,
  engine: AgentId,
  model: z.string().nullable(),
  mode: z.string().nullable(),
  effort: Effort.nullable(),
  account: z.string().nullable(),
  branch: z.string(),
  state: ContenderState,
  /** ISO times. Elapsed is `endedAt ?? now` minus `startedAt`; the shell may tick it locally. */
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  elapsedMs: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /** Not reported by the agent events yet: always null today (UNVERIFIED which engines could say). */
  costUsd: z.number().nullable(),
  contextPercent: z.number().nullable(),
  /** The agent's own words when it failed, or why Belay stopped it. */
  note: z.string().max(600).nullable(),
  verify: VerifyResult,
});
export type Contender = z.infer<typeof Contender>;

export const Race = z.object({
  id: RaceId,
  projectId: z.string(),
  title: z.string(),
  prompt: z.string(),
  base: z.string(),
  baseSha: z.string(),
  createdAt: z.string().datetime(),
  /** running: someone is still queued or working (or being verified). finished: all ended. picked: a winner was kept. */
  status: z.enum(["running", "finished", "picked"]),
  winner: WorkspaceId.nullable(),
  verifyCommand: z.string().nullable(),
  verifyTimeoutSec: z.number().int(),
  contenders: z.array(Contender).min(MIN_CONTENDERS).max(MAX_CONTENDERS),
});
export type Race = z.infer<typeof Race>;

/** One file across the contenders: who touched it, and whether they ended with the same content. */
export const CompareFile = z.object({
  path: z.string(),
  touchedBy: z.array(WorkspaceId),
  /** Two or more contenders touched it. */
  overlap: z.boolean(),
  /** Two or more touched it and every one ended with the identical file (or all deleted it). */
  same: z.boolean(),
  by: z.record(WorkspaceId, FileChange.pick({ status: true, additions: true, deletions: true })),
});
export type CompareFile = z.infer<typeof CompareFile>;

export const RaceCompare = z.object({
  raceId: RaceId,
  base: z.string(),
  baseSha: z.string(),
  contenders: z.array(z.object({ workspaceId: WorkspaceId, n: z.number().int(), engine: AgentId, model: z.string().nullable(), state: ContenderState, files: z.array(FileChange), additions: z.number().int(), deletions: z.number().int() })),
  files: z.array(CompareFile),
  overlapCount: z.number().int().nonnegative(),
});
export type RaceCompare = z.infer<typeof RaceCompare>;

export const RaceRequest = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("race.create"), projectId: z.string().max(64), title: z.string().max(200).default(""), prompt: z.string().min(1).max(20_000),
    base: z.string().max(200).optional(), contenders: z.array(ContenderSpec).min(MIN_CONTENDERS).max(MAX_CONTENDERS),
    /** Run in each contender's worktree after it finishes (through `sh -c`, with a time limit). Empty: none. */
    verify: z.string().max(500).optional(), verifyTimeoutSec: z.number().int().min(5).max(900).default(120),
  }),
  z.object({ type: z.literal("race.list") }),
  z.object({ type: z.literal("race.status"), id: z.string().max(16) }),
  z.object({ type: z.literal("race.compare"), id: z.string().max(16) }),
  /** One contender's diff against the shared base commit (committed and uncommitted work together). */
  z.object({ type: z.literal("race.diff"), id: z.string().max(16), workspaceId: z.string().max(16), path: z.string().max(4096).optional() }),
  /** Keep `winner`; copy the listed files from other contenders into it; archive the others (their branches are kept). */
  z.object({
    type: z.literal("race.pick"), id: z.string().max(16), winner: z.string().max(16),
    files: z.array(z.object({ from: z.string().max(16), path: z.string().max(4096) })).max(200).default([]),
  }),
  z.object({ type: z.literal("race.stop"), id: z.string().max(16) }),
]);

export const RaceEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("race.list.result"), races: z.array(Race) }),
  z.object({ type: z.literal("race.create.result"), race: Race }),
  z.object({ type: z.literal("race.status.result"), race: Race }),
  z.object({ type: z.literal("race.updated"), race: Race }),
  z.object({ type: z.literal("race.compare.result"), compare: RaceCompare }),
  z.object({ type: z.literal("race.diff.result"), id: z.string(), workspaceId: z.string(), path: z.string(), diff: z.string(), truncated: z.boolean() }),
  /** `kept`: losers whose folder could not be removed safely (their work is still on their branch). */
  z.object({ type: z.literal("race.pick.result"), race: Race, kept: z.array(z.object({ workspaceId: z.string(), why: z.string().max(300) })) }),
  z.object({ type: z.literal("race.refused"), why: z.string().max(400) }),
]);
