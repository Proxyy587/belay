// Protocol v1, migration subset: bring a project over from Paradev (or its old name, Superset). Additive within v1.
// Reading is free; nothing imported runs until the user approves exactly that text (the same fingerprint as `.belay/config.toml`).
import { z } from "zod";
import { ImportedPort, Project, ProjectScripts } from "./workspaces";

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

export const MigrateRequest = z.discriminatedUnion("type", [
  /** Read `.paradev/`, `.superset/` and the per-user override for this project. Stores nothing. */
  z.object({ type: z.literal("workspace.import.preview"), projectId: z.string().max(64) }),
  /** Keep what the preview showed. `hash` must be the preview's: refused if the files changed since. `""` forgets the import. Does not allow it to run. */
  z.object({ type: z.literal("workspace.import.apply"), projectId: z.string().max(64), hash: z.string().max(80) }),
]);

export const MigrateEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.import.preview.result"), projectId: z.string(), preview: ParadevImport }),
  z.object({ type: z.literal("workspace.import.apply.result"), project: Project }),
]);
