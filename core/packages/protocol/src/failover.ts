// Protocol v1, failover and provider meter subset (T-13, T-14). Additive within v1.
// A backup agent takes over when the first is signed out or at its limit; at a limit with no backup, the message waits and is sent
// again when the limit resets. The meter shows, per agent, what it reported using and whether it is limited now.
import { z } from "zod";
import { AgentId, ThreadKey } from "./agents";

export const FailoverConfig = z.object({
  /** For each agent, the agents to try next, in order. An agent is never its own backup. */
  backups: z.record(AgentId, z.array(AgentId).max(4)),
  /** At a limit with no backup: hold the message and send it again when the limit resets. */
  pauseAtLimit: z.boolean(),
});
export type FailoverConfig = z.infer<typeof FailoverConfig>;

/** A message held until its agent's limit resets. */
export const PausedTurn = z.object({
  workspaceId: ThreadKey, engine: AgentId,
  /** The first words of the message, so the card can say what is waiting. */
  preview: z.string().max(120),
  resumesAt: z.string().max(40),
});
export type PausedTurn = z.infer<typeof PausedTurn>;

/** An agent that said it hit its limit. `resetsAt` is null when its words gave no time (Belay looks again after a while). */
export const LimitRow = z.object({ engine: AgentId, resetsAt: z.string().max(40).nullable() });
export type LimitRow = z.infer<typeof LimitRow>;

const Figures = z.object({ runs: z.number().int().nonnegative(), inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative().nullable() });

export const ProviderMeterRow = z.object({
  engine: AgentId,
  /** Figures the agent reported, today (local time) and over the last 7 days. A number it did not report is left out, never guessed. */
  today: Figures,
  week: Figures,
  limited: z.boolean(),
  resetsAt: z.string().max(40).nullable(),
  /** Messages held for this agent until it resets. */
  paused: z.number().int().nonnegative(),
});
export type ProviderMeterRow = z.infer<typeof ProviderMeterRow>;

export const FailoverRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("failover.get") }),
  z.object({ type: z.literal("failover.set"), config: FailoverConfig }),
  /** Stop waiting for a limit to reset: the held message is dropped, not sent. */
  z.object({ type: z.literal("failover.cancel"), workspaceId: ThreadKey }),
  z.object({ type: z.literal("usage.providers") }),
]);
export const FailoverReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("failover.state"), config: FailoverConfig, paused: z.array(PausedTurn).max(200), limits: z.array(LimitRow).max(50) }),
  z.object({ type: z.literal("failover.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("usage.providers.result"), providers: z.array(ProviderMeterRow).max(60) }),
]);
