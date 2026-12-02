// Protocol v1, sessions subset: the session bus for agents started outside Belay (B-016, B-017, ADR 0035).
// Additive within v1. The hook socket the agents' hooks talk to is NOT this protocol (it is the `belay-hook` shim's own
// line format, see core/packages/belayd/src/sessions/hook.ts); this file is what the shell sees.
import { z } from "zod";

/** The agents whose hooks Belay can read. Others are not listed here until their hooks are verified. */
export const HookAgent = z.enum(["claude", "codex"]);
export type HookAgent = z.infer<typeof HookAgent>;

/**
 * What a session is doing, by urgency (least first, as Paradev orders it, with `idle` below all):
 * idle < review < working < failed < permission.
 * `review` means "finished and you have not looked yet" (seen-gated); a finish you watched goes straight to `idle`.
 */
export const SessionStatus = z.enum(["idle", "review", "working", "failed", "permission"]);
export type SessionStatus = z.infer<typeof SessionStatus>;

/** A question the agent is waiting on. `holdable`: Belay is holding the hook open, so `sessions.answer` can settle it. */
export const PendingAsk = z.object({
  requestId: z.string().max(64),
  tool: z.string().max(200),
  /** One line of what it wants ("bun test", "src/a.ts"). Data to read, never an instruction (ADR 0011). */
  summary: z.string().max(300),
  holdable: z.boolean(),
  /** When the hold runs out and the agent asks in its own terminal instead (ISO time), or null when not held. */
  holdUntil: z.string().datetime().nullable(),
});
export type PendingAsk = z.infer<typeof PendingAsk>;

export const SessionTerminal = z.object({
  /** "Terminal", "iTerm2", "Ghostty", or the TERM_PROGRAM text when unknown. */
  name: z.string().max(60),
  /** What to activate to bring it forward, when known. */
  bundleId: z.string().max(120).nullable(),
});

export const Session = z.object({
  /** `<agent>:<sessionId>`. */
  id: z.string().max(260),
  agent: HookAgent,
  cwd: z.string().max(4096),
  /** Last folder name of `cwd`. */
  project: z.string().max(200),
  status: SessionStatus,
  /** One short line: the tool it is running, or what it said last. Never persisted. */
  activity: z.string().max(300).nullable(),
  startedAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  subagents: z.number().int().min(0),
  terminal: SessionTerminal.nullable(),
  pending: PendingAsk.nullable(),
});
export type Session = z.infer<typeof Session>;

/** How an agent's hooks stand in its own settings file. */
export const HookState = z.object({
  agent: HookAgent,
  /** The file Belay would edit (path only; its contents are never sent here). */
  path: z.string().max(4096),
  fileExists: z.boolean(),
  /** All of Belay's entries are there. */
  installed: z.boolean(),
  /** Some but not all, or pointing at a Belay that has moved: Install repairs it. */
  needsRepair: z.boolean(),
  /** How many hook entries in the file are yours (not Belay's). They are never touched. */
  foreignEntries: z.number().int().min(0),
  /** Why Belay will not edit the file ("not plain JSON"), or null. */
  blocked: z.string().max(300).nullable(),
});
export type HookState = z.infer<typeof HookState>;

export const SessionRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("sessions.list") }),
  /** You looked at it: a finished session stops asking for attention. */
  z.object({ type: z.literal("sessions.seen"), id: z.string().max(260) }),
  /** Forget a session row (it comes back if the agent sends another event). */
  z.object({ type: z.literal("sessions.dismiss"), id: z.string().max(260) }),
  /**
   * Your answer to a held question. This is the only way a hook is allowed (ADR 0005): the words of the question
   * and everything in the session are data and can never answer (ADR 0011).
   */
  z.object({ type: z.literal("sessions.answer"), requestId: z.string().max(64), decision: z.enum(["allow", "deny"]), message: z.string().max(500).optional() }),
  /** Whether Belay holds a Claude Code permission question open so you can answer it from Belay. Off by default. */
  z.object({ type: z.literal("sessions.hold"), enabled: z.boolean(), seconds: z.number().int().min(5).max(600).optional() }),
  z.object({ type: z.literal("hooks.status") }),
  /** The change Belay would make to the agent's settings file, as a diff, without touching it. */
  z.object({ type: z.literal("hooks.preview"), agent: HookAgent, action: z.enum(["install", "uninstall"]) }),
  /** Make the change you previewed. `expect` is the preview's `digest`; if the file changed since, nothing is written. */
  z.object({ type: z.literal("hooks.install"), agent: HookAgent, expect: z.string().max(64) }),
  z.object({ type: z.literal("hooks.uninstall"), agent: HookAgent, expect: z.string().max(64) }),
]);

export const SessionEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sessions.result"),
    sessions: z.array(Session),
    hold: z.object({ enabled: z.boolean(), seconds: z.number().int() }),
    /** Sessions that need you: permission + review + failed (the Dock badge). */
    attention: z.number().int().min(0),
  }),
  /** Pushed on every change to one session. */
  z.object({ type: z.literal("session.updated"), session: Session, attention: z.number().int().min(0) }),
  z.object({ type: z.literal("session.removed"), id: z.string().max(260), attention: z.number().int().min(0) }),
  z.object({ type: z.literal("hooks.status.result"), agents: z.array(HookState), shim: z.string().max(4096), socket: z.string().max(4096) }),
  z.object({
    type: z.literal("hooks.preview.result"), agent: HookAgent, action: z.enum(["install", "uninstall"]), path: z.string().max(4096),
    changed: z.boolean(), diff: z.string().max(400_000), digest: z.string().max(64),
  }),
  z.object({ type: z.literal("hooks.changed"), agents: z.array(HookState) }),
  z.object({ type: z.literal("hooks.refused"), why: z.string().max(600) }),
]);

/**
 * The one line `belayd --hook` sends on the hook socket (not the shell protocol): what an agent's hook said, plus where it ran.
 * The reply on that socket is either nothing or the JSON the agent's hook should print.
 */
export const HookWire = z.object({
  v: z.literal(1),
  agent: HookAgent,
  event: z.string().regex(/^[A-Za-z_-]{1,64}$/),
  env: z.object({ termProgram: z.string().max(80).optional(), bundleId: z.string().max(120).optional() }).default({}),
  payload: z.record(z.unknown()),
});
export type HookWire = z.infer<typeof HookWire>;
