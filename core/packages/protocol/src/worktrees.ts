// Protocol v1, one-click worktree subset (T-41): a branch and a worktree under ~/.belay/worktrees, the project's install command, and an env
// profile, with a list of worktrees and a safe remove. Nothing runs until the app says so, and only commands Belay detected itself ever run.
import { z } from "zod";
import { Workspace } from "./workspaces";

export const InstallPlan = z.object({
  /** bun, pnpm, yarn, npm, pip or cargo: found from the lockfile or manifest. */
  manager: z.enum(["bun", "pnpm", "yarn", "npm", "pip", "cargo"]),
  /** The exact command, as one line to show on the card. */
  command: z.string().max(200),
  /** The file that told us. */
  because: z.string().max(100),
});
export type InstallPlan = z.infer<typeof InstallPlan>;

export const EnvPlan = z.object({
  /** The example file a placeholder copy would use (`.env.example`, `.env.sample`, `.env.template`), or null. */
  example: z.string().nullable(),
  /** The project has its own `.env` (its contents are never read), which "copy" would copy. */
  hasEnv: z.boolean(),
});
export type EnvPlan = z.infer<typeof EnvPlan>;

export const EnvChoice = z.enum(["placeholder", "copy", "none"]);
export type EnvChoice = z.infer<typeof EnvChoice>;

export const WorktreeRow = z.object({
  workspaceId: z.string(),
  title: z.string(),
  branch: z.string(),
  path: z.string(),
  /** Files with uncommitted changes (0 = clean). */
  dirty: z.number().int().nonnegative(),
  ahead: z.number().int().nonnegative(),
  /** The buddy using it ("" for none) and whether its agent is working right now. */
  agent: z.string(),
  running: z.boolean(),
});
export type WorktreeRow = z.infer<typeof WorktreeRow>;

export const WorktreeRequest = z.discriminatedUnion("type", [
  /** What "new worktree" would do for this project: the detected install command and the env choices. Reads file names only. */
  z.object({ type: z.literal("worktree.plan"), projectId: z.string().max(64) }),
  z.object({
    type: z.literal("worktree.create"), projectId: z.string().max(64), title: z.string().max(200), buddy: z.string().max(40).default(""), base: z.string().max(200).optional(),
    /** The answer to "Run `bun install`?": true only when the user said yes to the command shown by worktree.plan. Belay re-detects it and runs that, nothing else. */
    runInstall: z.boolean().default(false),
    env: EnvChoice.default("none"),
    /** "copy" needs this: the user confirmed copying the project's own .env into the worktree. */
    confirmCopyEnv: z.boolean().default(false),
  }),
  z.object({ type: z.literal("worktree.list"), projectId: z.string().max(64) }),
  /** Remove a worktree's folder (the branch is kept). A dirty one is refused with a warning unless `force` (the user saw the warning). */
  z.object({ type: z.literal("worktree.remove"), workspaceId: z.string().max(16), force: z.boolean().default(false) }),
]);
export type WorktreeRequest = z.infer<typeof WorktreeRequest>;

export const WorktreeEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("worktree.plan.result"), projectId: z.string(), install: InstallPlan.nullable(), env: EnvPlan }),
  z.object({
    type: z.literal("worktree.create.result"), workspace: Workspace,
    install: z.object({ state: z.enum(["none", "skipped", "ran", "failed"]), command: z.string().max(200), /** The last lines of its output. */ tail: z.string().max(2000) }),
    env: z.object({ state: z.enum(["none", "placeholder", "copied", "skipped"]), note: z.string().max(300) }),
  }),
  z.object({ type: z.literal("worktree.list.result"), projectId: z.string(), rows: z.array(WorktreeRow).max(200) }),
  z.object({ type: z.literal("worktree.remove.warning"), workspaceId: z.string(), dirty: z.number().int().nonnegative(), message: z.string().max(400) }),
  z.object({ type: z.literal("worktree.removed"), workspaceId: z.string(), branch: z.string(), branchKept: z.boolean() }),
  z.object({ type: z.literal("worktree.refused"), why: z.string() }),
]);
export type WorktreeEvent = z.infer<typeof WorktreeEvent>;
