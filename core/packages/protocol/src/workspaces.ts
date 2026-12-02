// Protocol v1, workspaces subset: a git worktree + branch for one task. Additive within v1.
import { z } from "zod";

const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const WorkspaceId = z.string().regex(/^ws-[a-z0-9]{6}$/);

export const Project = z.object({
  id: Slug,
  name: z.string(),
  path: z.string(),
  defaultBranch: z.string(),
  branches: z.array(z.string()).max(50),
});
export type Project = z.infer<typeof Project>;

export const Workspace = z.object({
  id: WorkspaceId,
  projectId: z.string(),
  title: z.string(),
  branch: z.string(),
  base: z.string(),
  path: z.string(),
  buddy: z.string(), // buddy id, or ""
  createdAt: z.string().datetime(),
  archived: z.boolean(),
  /** True: the agent works in the project folder itself, on its current branch, with no worktree. Never deleted by Belay. */
  local: z.boolean().default(false),
  /** The workspace whose agent started this one as a helper (docs/agent-integration.md §11). Absent: you started it. */
  parent: z.string().regex(/^ws-[a-z0-9]{6}$/).optional(),
});
export type Workspace = z.infer<typeof Workspace>;

export const FileChange = z.object({
  path: z.string(),
  status: z.enum(["added", "modified", "deleted", "renamed", "untracked"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  /** Some of this file's changes are in the index (they will be committed). */
  staged: z.boolean().default(false),
  /** Some of this file's changes are not in the index (working tree only, or untracked). */
  unstaged: z.boolean().default(true),
});
export type FileChange = z.infer<typeof FileChange>;

export const WorkspaceStatus = z.object({
  workspaceId: z.string(),
  branch: z.string(),
  head: z.string(), // 7-char sha or ""
  files: z.array(FileChange),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
});
export type WorkspaceStatus = z.infer<typeof WorkspaceStatus>;

/** Shell to core. */
export const WorkspaceRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.list") }),
  z.object({ type: z.literal("workspace.project.add"), path: z.string().min(1).max(4096) }),
  z.object({ type: z.literal("workspace.project.remove"), id: z.string().max(64) }),
  z.object({ type: z.literal("workspace.create"), projectId: z.string().max(64), title: z.string().max(200), buddy: z.string().max(40).default(""), base: z.string().max(200).optional(), local: z.boolean().default(false) }),
  z.object({ type: z.literal("workspace.status"), id: z.string().max(16) }),
  z.object({ type: z.literal("workspace.diff"), id: z.string().max(16), path: z.string().max(4096).optional() }),
  /** Commits locally. Belay never pushes from here: pushing is outward and needs the rope. */
  z.object({ type: z.literal("workspace.commit"), id: z.string().max(16), message: z.string().max(10000), /** true: commit only what is staged (refused if nothing is). false: stage everything first. */ onlyStaged: z.boolean().default(false) }),
  z.object({ type: z.literal("workspace.archive"), id: z.string().max(16), removeWorktree: z.boolean().default(false) }),
]);

/** Core to shell. */
export const WorkspaceEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.list.result"), projects: z.array(Project), workspaces: z.array(Workspace) }),
  z.object({ type: z.literal("workspace.project.add.result"), project: Project }),
  z.object({ type: z.literal("workspace.project.remove.result"), id: z.string() }),
  z.object({ type: z.literal("workspace.create.result"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.status.result"), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.diff.result"), id: z.string(), path: z.string(), diff: z.string(), truncated: z.boolean() }),
  z.object({ type: z.literal("workspace.commit.result"), id: z.string(), sha: z.string(), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.archive.result"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.updated"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.refused"), why: z.string() }),
]);
