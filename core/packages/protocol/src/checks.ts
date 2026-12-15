// Protocol v1, checks subset (T-42): typecheck, lint and tests for one workspace, run on request or when files change. belayd detects the
// commands from the project's own manifests (a client never sends a command, only which detected check to run) and parses the output.
import { z } from "zod";

export const CheckKind = z.enum(["typecheck", "lint", "test", "build"]);
export type CheckKind = z.infer<typeof CheckKind>;

export const CheckState = z.enum(["idle", "running", "pass", "fail", "blocked"]);
export type CheckState = z.infer<typeof CheckState>;

/** One thing that went wrong. `file` is relative to the workspace folder, so a click can open it at `line`. */
export const CheckFailure = z.object({
  /** "unhandled" = an error thrown between tests (not inside one), which test runners report apart. */
  kind: z.enum(["error", "test", "unhandled"]),
  title: z.string().max(300),
  message: z.string().max(2000),
  file: z.string().max(500).optional(),
  line: z.number().int().positive().optional(),
  col: z.number().int().positive().optional(),
  /** The stack, one frame per line, node_modules frames dropped. */
  stack: z.array(z.string().max(300)).max(14),
});
export type CheckFailure = z.infer<typeof CheckFailure>;

export const CheckRow = z.object({
  id: z.string().max(80),
  kind: CheckKind,
  name: z.string().max(80),
  /** The exact command, for the tooltip. */
  command: z.string().max(300),
  /** Where it runs, relative to the workspace ("" = the workspace root). */
  dir: z.string().max(200),
  state: CheckState,
  startedAt: z.number().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  failures: z.array(CheckFailure).max(60),
  /** More failures than are listed. */
  more: z.number().int().nonnegative().default(0),
  /** The last lines of output, for a failure with nothing to link to. */
  tail: z.string().max(3000),
  /** Why it was not run (the project's policy refuses this command). */
  note: z.string().max(400).optional(),
});
export type CheckRow = z.infer<typeof CheckRow>;

export const CheckRequest = z.discriminatedUnion("type", [
  /** Detect the checks for this workspace and send the current state. Runs nothing. */
  z.object({ type: z.literal("checks.state"), workspaceId: z.string().max(16) }),
  /** Run these detected checks (omitted: all of them). */
  z.object({ type: z.literal("checks.run"), workspaceId: z.string().max(16), ids: z.array(z.string().max(80)).max(24).optional() }),
  /** Re-run the checks a moment after files change, until turned off. */
  z.object({ type: z.literal("checks.watch"), workspaceId: z.string().max(16), on: z.boolean() }),
]);
export type CheckRequest = z.infer<typeof CheckRequest>;

export const CheckEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("checks.state.result"), workspaceId: z.string(), watching: z.boolean(), rows: z.array(CheckRow).max(24) }),
  z.object({ type: z.literal("checks.refused"), workspaceId: z.string().optional(), why: z.string() }),
]);
export type CheckEvent = z.infer<typeof CheckEvent>;
