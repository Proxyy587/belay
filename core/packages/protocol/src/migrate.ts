// Protocol v1, migration subset: bring a project over from Paradev (or its old name, Superset). Additive within v1.
// Reading is free; nothing imported runs until the user approves exactly that text (the same fingerprint as `.belay/config.toml`).
import { z } from "zod";
import { ImportedPort, Project, ProjectScripts, Workspace } from "./workspaces";

/** A variable the imported scripts mention, and what Belay gives them (`becomes: ""` = Belay has no such variable). */
export const EnvAlias = z.object({ name: z.string().max(80), becomes: z.string().max(80) });
export type EnvAlias = z.infer<typeof EnvAlias>;

/** What Belay read from `.paradev/` or `.superset/`. A preview: nothing is stored or run by reading it. */
export const ParadevImport = z.object({
  found: z.boolean(),
  /** The files read, as the user would write them (`.paradev/config.toml`, `~/.paradev/projects/.../config.json`). */
  sources: z.array(z.string().max(400)).max(24),
  scripts: ProjectScripts,
  ports: z.array(ImportedPort).max(32),
  /** Fingerprint of the scripts (same as `RepoConfig.hash`); an approval is for exactly this text. */
  hash: z.string().max(80),
  envVars: z.array(EnvAlias).max(24),
  /** Things left out or changed, in words: cloud-only keys, extra terminals, a script too long to import. */
  notes: z.array(z.string().max(400)).max(30),
});
export type ParadevImport = z.infer<typeof ParadevImport>;

/** One git worktree of a project, as `git worktree list` knows it. */
export const WorktreeEntry = z.object({
  path: z.string().max(4096),
  /** "" when detached. */
  branch: z.string().max(300),
  /** Short commit. */
  head: z.string().max(40),
  /** The project's own folder (the first worktree). */
  main: z.boolean(),
  /** The workspace that already uses this folder, or null. */
  workspaceId: z.string().nullable(),
  /** Can it be adopted as a workspace right now? */
  adoptable: z.boolean(),
  /** Why not, or a hint, in words. */
  note: z.string().max(300),
});
export type WorktreeEntry = z.infer<typeof WorktreeEntry>;

/** A TCP port a process of this workspace is listening on (found by its working folder). */
export const PortEntry = z.object({
  port: z.number().int().min(1).max(65535),
  pid: z.number().int().min(2),
  /** The program's name as the system reports it. */
  process: z.string().max(80),
  /** "*", "127.0.0.1", "::1"... */
  address: z.string().max(80),
  /** From `ports.json` or an import; "" when unlabelled. */
  label: z.string().max(200),
  /** http://localhost:<port>, for "open in browser". */
  url: z.string().max(100),
});
export type PortEntry = z.infer<typeof PortEntry>;

export const MigrateRequest = z.discriminatedUnion("type", [
  /** The dev servers this workspace has running. Read only. */
  z.object({ type: z.literal("workspace.ports"), id: z.string().max(16) }),
  /** Ask to stop one. Nothing is stopped: core pushes a card (`workspace.action.pending`, kind `port.kill`), and only the answer does it. */
  z.object({ type: z.literal("workspace.ports.kill"), id: z.string().max(16), pid: z.number().int().min(2), port: z.number().int().min(1).max(65535) }),
  /** The project's worktrees (Paradev's, Superset's, or your own), and which are already workspaces. */
  z.object({ type: z.literal("workspace.worktrees.list"), projectId: z.string().max(64) }),
  /** Make an existing worktree a workspace, where it is. Belay never moves it, and never deletes a folder outside its own workspace folder. */
  z.object({ type: z.literal("workspace.worktrees.adopt"), projectId: z.string().max(64), path: z.string().min(1).max(4096) }),
  /** A workspace on an existing branch (local, or one from the remote). */
  z.object({ type: z.literal("workspace.open.branch"), projectId: z.string().max(64), branch: z.string().min(1).max(200) }),
  /** A workspace for a pull request given as a number or a GitHub address. With an address the project is found from it; a bare number needs `projectId`. Reads from GitHub only. */
  z.object({ type: z.literal("workspace.open.pr"), ref: z.string().min(1).max(500), projectId: z.string().max(64).optional() }),
  /** Read `.paradev/`, `.superset/` and the per-user override for this project. Stores nothing. */
  z.object({ type: z.literal("workspace.import.preview"), projectId: z.string().max(64) }),
  /** Keep what the preview showed. `hash` must be the preview's: refused if the files changed since. `""` forgets the import. Does not allow it to run. */
  z.object({ type: z.literal("workspace.import.apply"), projectId: z.string().max(64), hash: z.string().max(80) }),
]);

export const MigrateEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.ports.result"), id: z.string(), ports: z.array(PortEntry).max(64) }),
  z.object({ type: z.literal("workspace.worktrees.result"), projectId: z.string(), worktrees: z.array(WorktreeEntry).max(200) }),
  /** The workspace an adopt / open-branch / open-pr made, or the one that already had it (`created: false`). */
  z.object({ type: z.literal("workspace.open.result"), workspace: Workspace, created: z.boolean(), how: z.enum(["adopted", "branch", "pr"]) }),
  z.object({ type: z.literal("workspace.import.preview.result"), projectId: z.string(), preview: ParadevImport }),
  z.object({ type: z.literal("workspace.import.apply.result"), project: Project }),
]);
