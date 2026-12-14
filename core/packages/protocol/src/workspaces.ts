// Protocol v1, workspaces subset: a git worktree + branch for one task. Additive within v1.
import { z } from "zod";

const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const WorkspaceId = z.string().regex(/^ws-[a-z0-9]{6}$/);

/** The script slots. Empty string = none. `run` is started by the user, never automatically. */
export const ProjectScripts = z.object({
  /** Runs first in a new workspace (dependencies). */
  install: z.string().max(4000).default(""),
  /** Runs after install in a new workspace. */
  setup: z.string().max(4000).default(""),
  /** Started by the user from the workspace. */
  run: z.string().max(4000).default(""),
  /** Runs when the workspace is archived, before its folder is removed. */
  teardown: z.string().max(4000).default(""),
});
export type ProjectScripts = z.infer<typeof ProjectScripts>;

/** What the user chose for one project, kept by belayd. Scripts typed here were written by the user, so they run without a card. */
export const ProjectSettings = z.object({
  /** An emoji or one or two letters. Never an image. "" = the first letter of the name. */
  icon: z.string().max(8).default(""),
  /** New workspaces start from this branch. "" = the repository's own default. */
  baseBranch: z.string().max(200).default(""),
  /** Engine id a new workspace starts with. "" = whatever the box last used. */
  agent: z.string().max(40).default(""),
  /** Put in front of every new workspace branch. "" = none. */
  branchPrefix: z.string().max(40).default("belay/"),
  scripts: ProjectScripts.default({ install: "", setup: "", run: "", teardown: "" }),
});
export type ProjectSettings = z.infer<typeof ProjectSettings>;

/** `.belay/config.toml` in the repository, as read. Untrusted: it is the repository's text, not the user's. */
export const RepoConfig = z.object({
  /** False when the file is missing. */
  found: z.boolean(),
  /** Why it could not be read, in words. */
  error: z.string().optional(),
  scripts: ProjectScripts,
  ports: z.array(z.number().int().min(1).max(65535)).max(16),
  /** Fingerprint of the scripts; an approval is for exactly this text. */
  hash: z.string(),
  /** True when the user approved exactly this fingerprint for this project. */
  approved: z.boolean(),
  /** "imported": the scripts come from an import (Paradev), not from `.belay/config.toml`. Absent: `.belay/config.toml`. */
  source: z.enum(["belay", "imported"]).optional(),
  /** For an import: the files it was read from. */
  sources: z.array(z.string().max(400)).max(24).optional(),
});
export type RepoConfig = z.infer<typeof RepoConfig>;

/** A port label found in an imported config (`ports.json`, `[ports.*]`, or a bare number). */
export const ImportedPort = z.object({ port: z.number().int().min(1).max(65535), label: z.string().max(200) });
export type ImportedPort = z.infer<typeof ImportedPort>;

/** What the user imported from Paradev and Belay stored: a snapshot. It is as untrusted as the repo's own file until approved. */
export const ImportedConfig = z.object({
  from: z.literal("paradev"),
  sources: z.array(z.string().max(400)).max(24),
  scripts: ProjectScripts,
  ports: z.array(ImportedPort).max(32),
  hash: z.string().max(80),
  importedAt: z.string(),
});
export type ImportedConfig = z.infer<typeof ImportedConfig>;

export const Project = z.object({
  id: Slug,
  name: z.string(),
  path: z.string(),
  defaultBranch: z.string(),
  branches: z.array(z.string()).max(50),
  settings: ProjectSettings.default({ icon: "", baseBranch: "", agent: "", branchPrefix: "belay/", scripts: { install: "", setup: "", run: "", teardown: "" } }),
  /** Fingerprint of the repo scripts the user approved ("" = none). */
  approvedHash: z.string().max(80).default(""),
  /** Scripts imported from Paradev/Superset files (migrate.ts). Need the same approval as the repo's own. */
  imported: ImportedConfig.optional(),
  /** Filled in when listing; not stored. */
  repo: RepoConfig.optional(),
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
  /** The title was made from the first words you typed and may be replaced once, in the background, by a better one (B-087). */
  autoTitle: z.boolean().optional(),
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
  z.object({ type: z.literal("workspace.project.settings"), id: z.string().max(64), settings: ProjectSettings }),
  /** The answer to the approval card: allow exactly these repo scripts (by fingerprint) for this project. hash "" revokes. */
  z.object({ type: z.literal("workspace.project.trust"), id: z.string().max(64), hash: z.string().max(80) }),
  /** Start the project's run script in a terminal of this workspace. Only ever on a user action. */
  z.object({ type: z.literal("workspace.script.run"), id: z.string().max(16), /** A listed package.json or Makefile script (`workspace.scripts`); left out, the project's own run script. */ script: z.string().max(100).optional() }),
  z.object({ type: z.literal("workspace.create"), projectId: z.string().max(64), title: z.string().max(200), buddy: z.string().max(40).default(""), base: z.string().max(200).optional(), local: z.boolean().default(false), autoTitle: z.boolean().optional() }),
  z.object({ type: z.literal("workspace.status"), id: z.string().max(16) }),
  z.object({ type: z.literal("workspace.diff"), id: z.string().max(16), path: z.string().max(4096).optional() }),
  /** Commits locally. Belay never pushes from here: pushing is outward and needs the rope. */
  z.object({ type: z.literal("workspace.commit"), id: z.string().max(16), message: z.string().max(10000), /** true: commit only what is staged (refused if nothing is). false: stage everything first. */ onlyStaged: z.boolean().default(false),
    /** After committing, ask to push ("push") or to push and then open a pull request ("pr"). Each is still a card you answer. */
    then: z.enum(["push", "pr"]).optional() }),
  /** A new title. belayd keeps it and answers every window with `workspace.updated`, so the sidebar, tabs and chat header agree. */
  z.object({ type: z.literal("workspace.rename"), id: z.string().max(16), title: z.string().max(200) }),
  z.object({ type: z.literal("workspace.archive"), id: z.string().max(16), removeWorktree: z.boolean().default(false) }),
]);

/** Core to shell. */
export const WorkspaceEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.list.result"), projects: z.array(Project), workspaces: z.array(Workspace) }),
  z.object({ type: z.literal("workspace.project.add.result"), project: Project }),
  z.object({ type: z.literal("workspace.project.remove.result"), id: z.string() }),
  z.object({ type: z.literal("workspace.project.settings.result"), project: Project }),
  z.object({ type: z.literal("workspace.project.trust.result"), project: Project }),
  z.object({ type: z.literal("workspace.script.run.result"), id: z.string(), terminalId: z.string() }),
  z.object({ type: z.literal("workspace.create.result"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.status.result"), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.diff.result"), id: z.string(), path: z.string(), diff: z.string(), truncated: z.boolean() }),
  z.object({ type: z.literal("workspace.commit.result"), id: z.string(), sha: z.string(), status: WorkspaceStatus }),
  z.object({ type: z.literal("workspace.archive.result"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.updated"), workspace: Workspace }),
  z.object({ type: z.literal("workspace.refused"), why: z.string() }),
]);
