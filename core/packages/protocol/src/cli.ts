// Protocol v1, command-line subset (docs/cli.md, ADR 0037): what the `belay` command asks of belayd. Additive within v1.
// Reads answer at once. Anything that changes state (create, archive, send) raises a card first and answers only after the user did.
import { z } from "zod";

const Ref = z.string().min(1).max(200);
export const CliUntil = z.enum(["settled", "blocked"]);
export type CliUntil = z.infer<typeof CliUntil>;
export const CliOutcome = z.enum(["settled", "blocked", "timeout"]);
export type CliOutcome = z.infer<typeof CliOutcome>;
export const CliState = z.enum(["idle", "working", "blocked"]);

export const CliScriptName = z.enum(["setup", "run", "teardown"]);
export type CliScriptName = z.infer<typeof CliScriptName>;
export const CliTerminal = z.object({ id: z.string().max(12), name: z.string().max(40), cwd: z.string().max(500), exit: z.number().int().nullable() });
export const CliPort = z.object({ port: z.number().int(), pid: z.number().int(), process: z.string().max(120), label: z.string().max(200) });

export const CliWorkspace = z.object({
  id: z.string().max(16), title: z.string().max(200), project: z.string().max(80), branch: z.string().max(200), path: z.string().max(4096),
  archived: z.boolean(), local: z.boolean(), parent: z.string().max(16).nullable(),
  /** The real session state: idle (not running or finished), working, or blocked (waiting on a person's answer). */
  state: CliState, waiting: z.string().max(300).nullable(), engine: z.string().max(48).nullable(),
});
export type CliWorkspace = z.infer<typeof CliWorkspace>;

export const CliRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cli.status") }),
  /** The same checks as `belay doctor`, for Settings. Reads only; the answer never contains a secret. */
  z.object({ type: z.literal("doctor.run") }),
  z.object({ type: z.literal("cli.agents") }),
  z.object({ type: z.literal("cli.workspaces"), archived: z.boolean().optional() }),
  /** `project` is an id, a name or a path. Asks first. */
  z.object({ type: z.literal("cli.workspace.create"), project: Ref, title: z.string().min(1).max(200), base: z.string().max(200).optional() }),
  /** `workspace` is an id or an exact title. Asks first. */
  z.object({ type: z.literal("cli.workspace.archive"), workspace: Ref, removeWorktree: z.boolean().default(false) }),
  /** Gives the workspace's agent a message. Asks first. The agent's own questions still come to the person, as always. */
  z.object({ type: z.literal("cli.send"), workspace: Ref, text: z.string().min(1).max(20_000), agent: z.string().max(48).optional() }),
  /** Holds the reply until the workspace is settled (turn finished), or blocked, or the time is up. Never answers a card. */
  z.object({ type: z.literal("cli.wait"), workspace: Ref, until: CliUntil, timeoutSeconds: z.number().min(1).max(86_400).default(600) }),
  // B-099 (CLI 2). Reads answer at once; `cli.terminal.send` and `cli.script.run` raise a card first. `cli.replies` is the one request
  // whose answer carries the agent's own words, because that is its whole job.
  z.object({ type: z.literal("cli.terminals"), workspace: Ref }),
  z.object({ type: z.literal("cli.terminal.read"), workspace: Ref, id: z.string().min(1).max(12), lines: z.number().int().min(1).max(400).default(120) }),
  z.object({ type: z.literal("cli.terminal.send"), workspace: Ref, id: z.string().min(1).max(12), text: z.string().min(1).max(4000), enter: z.boolean().default(true) }),
  z.object({ type: z.literal("cli.ports"), workspace: Ref }),
  z.object({ type: z.literal("cli.script.run"), workspace: Ref, name: CliScriptName }),
  z.object({ type: z.literal("cli.replies"), workspace: Ref, last: z.number().int().min(1).max(50).default(1) }),
  /** The person's answer to a `cli.approval` card that has no conversation to sit in (only the app sends this). */
  z.object({ type: z.literal("cli.answer"), id: z.string().max(64), allow: z.boolean() }),
]);

export const DoctorCheck = z.object({
  group: z.enum(["agents", "providers", "ports", "data"]),
  level: z.enum(["ok", "warn", "fail"]),
  what: z.string().max(600),
  /** The command or step that fixes it. */
  fix: z.string().max(800).optional(),
});
export type DoctorCheck = z.infer<typeof DoctorCheck>;

export const CliReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("doctor.result"), checks: z.array(DoctorCheck).max(100), failed: z.number().int(), warned: z.number().int(), summary: z.string().max(200) }),
  z.object({
    type: z.literal("cli.status.result"), protocol: z.literal(1), projects: z.number().int(), workspaces: z.number().int(),
    working: z.number().int(), blocked: z.number().int(), maxRunning: z.number().int(),
  }),
  z.object({
    type: z.literal("cli.agents.result"),
    agents: z.array(z.object({ id: z.string().max(48), name: z.string().max(80), installed: z.boolean(), auth: z.string().max(16), version: z.string().max(80).nullable() })),
    sessions: z.array(z.object({ workspaceId: z.string().max(16), title: z.string().max(200), engine: z.string().max(48).nullable(), state: CliState, waiting: z.string().max(300).nullable() })),
  }),
  z.object({ type: z.literal("cli.workspaces.result"), workspaces: z.array(CliWorkspace) }),
  z.object({ type: z.literal("cli.workspace.result"), workspace: CliWorkspace }),
  z.object({ type: z.literal("cli.send.result"), workspaceId: z.string().max(16), state: CliState }),
  z.object({ type: z.literal("cli.wait.result"), workspaceId: z.string().max(16), outcome: CliOutcome, state: CliState, waiting: z.string().max(300).nullable(), changed: z.number().int() }),
  z.object({ type: z.literal("cli.terminals.result"), workspaceId: z.string().max(16), terminals: z.array(CliTerminal) }),
  z.object({ type: z.literal("cli.terminal.read.result"), id: z.string().max(12), text: z.string().max(100_000), exit: z.number().int().nullable() }),
  z.object({ type: z.literal("cli.terminal.send.result"), id: z.string().max(12) }),
  z.object({ type: z.literal("cli.ports.result"), workspaceId: z.string().max(16), ports: z.array(CliPort) }),
  z.object({ type: z.literal("cli.script.run.result"), workspaceId: z.string().max(16), name: CliScriptName, terminalId: z.string().max(12) }),
  z.object({ type: z.literal("cli.replies.result"), workspaceId: z.string().max(16), replies: z.array(z.string().max(100_000)) }),
  /** Not done, and why in words. `denied`: the person said no (or never answered). */
  z.object({ type: z.literal("cli.refused"), code: z.enum(["denied", "invalid", "missing", "busy"]), why: z.string().max(600) }),
  /** Pushed to the app: a command-line request waits for a yes or a no. */
  z.object({ type: z.literal("cli.approval"), id: z.string().max(64), title: z.string().max(300), detail: z.string().max(600).nullable() }),
  z.object({ type: z.literal("cli.approval.resolved"), id: z.string().max(64) }),
]);
