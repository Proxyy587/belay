// Protocol v1, project policy subset (T-40, ADR 0052): the repo's `.belay/policy.json`, read, suggested and saved by the owner from the app.
// The policy only ever refuses (it never allows anything), and only the app can write it: an agent that tries to write under `.belay/` gets a card.
import { z } from "zod";

export const ProjectPolicy = z.object({
  version: z.literal(1).default(1),
  /** Files no agent may read (globs; with no "/" a glob means any file of that name, so `.env*` covers `a/.env.local`). */
  denyRead: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** Exceptions to denyRead, for example `.env.example`. */
  allowRead: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** Command patterns: words in order, `*` wildcards, or `/regex/`. Matched inside `sh -c`, `npm run` scripts and `find -exec` too. */
  denyCommands: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** No commit, merge, rebase, reset or push on these branches (globs allowed). */
  protectedBranches: z.array(z.string().min(1).max(200)).max(100).default([]),
  /** false (the default): refuse writes outside the workspace folder. */
  allowOutsideWorktree: z.boolean().default(false),
});
export type ProjectPolicy = z.infer<typeof ProjectPolicy>;

export const PolicyRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("policy.get"), projectId: z.string().max(64) }),
  /** Save the file for this project (a user action in the app). The engine checks it; a bad file is refused, never half-written. */
  z.object({ type: z.literal("policy.set"), projectId: z.string().max(64), policy: ProjectPolicy }),
  /** A starting policy from file names and package.json. Never opens a .env file. */
  z.object({ type: z.literal("policy.suggest"), projectId: z.string().max(64) }),
]);
export type PolicyRequest = z.infer<typeof PolicyRequest>;

export const PolicyEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("policy.result"), projectId: z.string(),
    found: z.boolean(), file: z.string().nullable(),
    policy: ProjectPolicy.nullable(),
    /** Set when the file exists but cannot be used; the strict defaults are then in force. */
    error: z.string().nullable(),
    /** One quiet line for the start of a workspace, or null with no policy. */
    line: z.string().nullable(),
  }),
  z.object({ type: z.literal("policy.suggested"), projectId: z.string(), policy: ProjectPolicy, notes: z.array(z.string().max(300)).max(20) }),
  /** A workspace started under a policy: show `line` quietly. */
  z.object({ type: z.literal("policy.active"), workspaceId: z.string(), line: z.string().nullable() }),
  z.object({ type: z.literal("policy.refused"), why: z.string() }),
  /** The project's policy just refused something an agent tried (no card was raised). `line` is one short sentence for the notch. */
  z.object({ type: z.literal("policy.blocked"), workspaceId: z.string(), rule: z.enum(["read", "command", "branch", "outside"]), line: z.string().max(80) }),
]);
export type PolicyEvent = z.infer<typeof PolicyEvent>;
