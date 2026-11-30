// Protocol v1, agents subset: talking to a coding agent inside a workspace (docs/agent-integration.md, phase A2). Additive within v1.
import { z } from "zod";
import { EngineId } from "./engines";

/** What the agent is doing, one small event at a time, the same for every engine. */
export const AgentEvent = z.discriminatedUnion("kind", [
  /** The session is open. `model` and `mode` are what the agent says it runs with now (null: it did not say). */
  z.object({ kind: z.literal("started"), engine: EngineId, model: z.string().max(200).nullable(), mode: z.string().max(64).nullable(), sessionId: z.string().max(200).nullable() }),
  /** A piece of the agent's answer. Append it to the message being written. */
  z.object({ kind: z.literal("text"), text: z.string().max(100_000) }),
  z.object({ kind: z.literal("thought"), text: z.string().max(100_000) }),
  /** A tool call as one line ("Ran bun test", "Read src/a.ts"). The same id again updates it. */
  z.object({ kind: z.literal("tool"), id: z.string().max(200), title: z.string().max(300), status: z.enum(["running", "done", "failed"]) }),
  /** The agent waits for you. Nothing runs until you answer (ADR 0005). */
  z.object({
    kind: z.literal("approval"), id: z.string().max(64), title: z.string().max(300), detail: z.string().max(600).nullable(),
    options: z.array(z.object({ id: z.string().max(200), label: z.string().max(120), allow: z.boolean() })).min(1).max(8),
  }),
  z.object({ kind: z.literal("approval.resolved"), id: z.string().max(64), allowed: z.boolean() }),
  /** The turn is over. `error` carries the agent's own words. */
  z.object({ kind: z.literal("done"), reason: z.enum(["end", "cancelled", "error"]), message: z.string().max(2000).nullable() }),
]);
export type AgentEvent = z.infer<typeof AgentEvent>;

export const AgentRequest = z.discriminatedUnion("type", [
  /** Give the workspace's agent a message. `model` and `mode` are the agent's own ids (see engines.insight); omitted: leave as they are. */
  z.object({
    type: z.literal("agent.send"), workspaceId: z.string().max(16), engine: EngineId, text: z.string().min(1).max(20_000),
    model: z.string().max(200).optional(), mode: z.string().max(64).optional(),
  }),
  z.object({ type: z.literal("agent.stop"), workspaceId: z.string().max(16) }),
  z.object({ type: z.literal("agent.approve"), workspaceId: z.string().max(16), approvalId: z.string().max(64), optionId: z.string().max(200) }),
]);

export const AgentReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("agent.event"), workspaceId: z.string(), event: AgentEvent }),
  /** The request was not accepted, and why in words. */
  z.object({ type: z.literal("agent.refused"), workspaceId: z.string(), why: z.string().max(400) }),
]);
