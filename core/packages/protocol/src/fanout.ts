// Protocol v1, parallel work subset (T-47): fan a list of findings out to one agent each (own worktree and branch), saved audit recipes with an
// accept/dismiss review, an alarm when an agent touches files outside its worktree, and a merge-back helper that never pushes.
import { z } from "zod";
import { CheckRow } from "./checks";

// ---- fan-out ---------------------------------------------------------------------------------------------------------------------
export const Finding = z.object({
  title: z.string().min(1).max(200),
  detail: z.string().max(2000).default(""),
  file: z.string().max(500).optional(),
  line: z.number().int().positive().optional(),
});
export type Finding = z.infer<typeof Finding>;

export const FanoutItem = z.object({
  workspaceId: z.string(),
  title: z.string(),
  branch: z.string(),
  file: z.string().optional(),
  line: z.number().optional(),
  /** idle, working (the agent is running) or blocked (waiting for you). */
  state: z.enum(["idle", "working", "blocked"]),
  /** What it is waiting for you to answer, in words. */
  waiting: z.string().nullable(),
  dirty: z.number().int().nonnegative(),
  ahead: z.number().int().nonnegative(),
  /** How many times it reached outside its worktree. */
  alarms: z.number().int().nonnegative(),
  archived: z.boolean(),
});
export type FanoutItem = z.infer<typeof FanoutItem>;

export const FanoutGroup = z.object({
  id: z.string(),
  projectId: z.string(),
  createdAt: z.string(),
  engine: z.string(),
  items: z.array(FanoutItem).max(24),
  /** How many of its agents are waiting on you (the one approvals queue). */
  waiting: z.number().int().nonnegative(),
});
export type FanoutGroup = z.infer<typeof FanoutGroup>;

// ---- audit recipes ---------------------------------------------------------------------------------------------------------------
export const RecipeKind = z.enum(["grep", "check"]);
export const Recipe = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  name: z.string().min(1).max(80),
  kind: RecipeKind,
  /** grep: an extended regular expression for `git grep -E`. */
  pattern: z.string().max(300).default(""),
  /** grep: only these paths (git pathspecs such as `src/**\/*.ts`). */
  globs: z.array(z.string().max(120)).max(8).default([]),
  /** check: which detected check supplies the findings (typecheck or lint). */
  check: z.enum(["typecheck", "lint"]).optional(),
  /** What an agent should do about one finding. */
  fix: z.string().max(1000).default(""),
});
export type Recipe = z.infer<typeof Recipe>;

export const Decision = z.enum(["pending", "accept", "dismiss"]);
export type Decision = z.infer<typeof Decision>;
export const RecipeFinding = z.object({
  key: z.string().max(80),
  file: z.string().max(500),
  line: z.number().int().positive(),
  text: z.string().max(500),
  decision: Decision,
});
export type RecipeFinding = z.infer<typeof RecipeFinding>;

// ---- scope alarm ---------------------------------------------------------------------------------------------------------------------
export const ScopeAlarm = z.object({
  workspaceId: z.string(),
  at: z.number(),
  access: z.enum(["read", "write"]),
  tool: z.string().max(40),
  path: z.string().max(500),
});
export type ScopeAlarm = z.infer<typeof ScopeAlarm>;

// ---- merge-back ----------------------------------------------------------------------------------------------------------------------
export const MergeCommit = z.object({ sha: z.string(), subject: z.string().max(300) });
export const MergePlan = z.object({
  workspaceId: z.string(),
  branch: z.string(),
  base: z.string(),
  commits: z.array(MergeCommit).max(100),
  /** The files the branch changes against its base. */
  files: z.number().int().nonnegative(),
  /** Uncommitted changes in the worktree (they would not be merged). */
  dirty: z.number().int().nonnegative(),
  /** Why a merge cannot start now, in words; null when it can. */
  blocked: z.string().nullable(),
});
export type MergePlan = z.infer<typeof MergePlan>;

export const MergeOutcome = z.enum(["merged", "conflict", "checks-failed", "refused"]);
export const MergeResult = z.object({
  workspaceId: z.string(),
  outcome: MergeOutcome,
  /** The merge commit, when merged. */
  sha: z.string().optional(),
  message: z.string().max(600),
  /** The checks that ran on the merge result. */
  checks: z.array(CheckRow).max(24),
  conflicts: z.array(z.string().max(300)).max(50),
});
export type MergeResult = z.infer<typeof MergeResult>;

export const FanoutRequest = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("fanout.start"), projectId: z.string().max(64), findings: z.array(Finding).min(1).max(12),
    engine: z.string().max(40), mode: z.string().max(20).optional(), base: z.string().max(200).optional(),
    /** What every agent is asked to do with its finding, ahead of the finding itself. */
    instruction: z.string().max(1000).default(""),
  }),
  z.object({ type: z.literal("fanout.list"), projectId: z.string().max(64) }),
  z.object({ type: z.literal("recipe.list"), projectId: z.string().max(64) }),
  z.object({ type: z.literal("recipe.save"), projectId: z.string().max(64), recipe: Recipe }),
  z.object({ type: z.literal("recipe.delete"), projectId: z.string().max(64), id: z.string().max(60) }),
  /** Run it and list the findings with the review decisions so far. `workspaceId` runs it in that worktree (default: the project folder). */
  z.object({ type: z.literal("recipe.run"), projectId: z.string().max(64), id: z.string().max(60), workspaceId: z.string().max(16).optional() }),
  z.object({ type: z.literal("recipe.review"), projectId: z.string().max(64), id: z.string().max(60), key: z.string().max(80), decision: Decision }),
  z.object({ type: z.literal("scope.list"), workspaceId: z.string().max(16) }),
  z.object({ type: z.literal("merge.plan"), workspaceId: z.string().max(16) }),
  /** Merge the branch into its base (`--no-ff`) in the project folder, but only commit it when `checks` pass on the merge result. Never pushes. */
  z.object({ type: z.literal("merge.run"), workspaceId: z.string().max(16), runChecks: z.boolean().default(true) }),
]);
export type FanoutRequest = z.infer<typeof FanoutRequest>;

export const FanoutEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fanout.started"), group: FanoutGroup, skipped: z.array(z.string().max(300)).max(12) }),
  z.object({ type: z.literal("fanout.list.result"), projectId: z.string(), groups: z.array(FanoutGroup).max(20) }),
  z.object({ type: z.literal("recipe.list.result"), projectId: z.string(), recipes: z.array(Recipe).max(40) }),
  z.object({ type: z.literal("recipe.run.result"), projectId: z.string(), id: z.string(), findings: z.array(RecipeFinding).max(300), truncated: z.boolean() }),
  z.object({ type: z.literal("scope.list.result"), workspaceId: z.string(), alarms: z.array(ScopeAlarm).max(50) }),
  z.object({ type: z.literal("scope.alarm"), alarm: ScopeAlarm }),
  z.object({ type: z.literal("merge.plan.result"), plan: MergePlan }),
  z.object({ type: z.literal("merge.result"), result: MergeResult }),
  z.object({ type: z.literal("fanout.refused"), why: z.string() }),
]);
export type FanoutEvent = z.infer<typeof FanoutEvent>;
