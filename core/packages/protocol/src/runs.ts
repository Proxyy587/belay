// Protocol v1, runs subset: the run inspector. One run is one turn of one agent: what you asked, each step it took with how long it took,
// how it ended and what the agent said it cost. Belay's own record, built from the events the shell already sees. Additive within v1.
import { z } from "zod";

export const InspectorRunId = z.string().regex(/^run-[a-z0-9]{6,12}$/);

export const RunStep = z.object({
  id: z.string().max(200),
  label: z.string().max(300),
  status: z.enum(["running", "done", "failed"]),
  /** Milliseconds after the run began when the step first showed. */
  at: z.number().int().min(0),
  /** How long it took; null while it runs. */
  ms: z.number().int().min(0).nullable(),
  /** What it was given and what came back, trimmed. */
  detail: z.string().max(1500).optional(),
});
export type RunStep = z.infer<typeof RunStep>;

/** One approval decision in a run: who asked, what, the answer, who gave it, when (T-07). `waiting` only while a card is open. */
export const RunApproval = z.object({
  /** The card's id; absent for a use that went ahead with no card (the level or an Always rule allowed it). */
  id: z.string().max(64).optional(),
  /** The chat (buddy or workspace) whose agent asked. */
  asker: z.string().max(200),
  what: z.string().max(300),
  detail: z.string().max(1500).nullable().optional(),
  answer: z.enum(["allowed", "denied", "waiting"]),
  /** "you", "level:edits", "level:full", "always-rule", "timeout", "nobody-there", "belayd-restarted", "agent-stopped". */
  by: z.string().max(80).nullable(),
  at: z.string().datetime(),
});
export type RunApproval = z.infer<typeof RunApproval>;

export const Run = z.object({
  id: InspectorRunId,
  /** The chat it ran in (a workspace or buddy thread). */
  thread: z.string().max(200),
  engine: z.string().max(80).nullable(),
  model: z.string().max(200).nullable(),
  prompt: z.string().max(2000),
  /** Set when the routing policy picked the agent or model: "Code: gpt-5". */
  route: z.string().max(200).nullable().optional(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  outcome: z.enum(["running", "done", "cancelled", "error"]),
  message: z.string().max(400).nullable(),
  /** The cost line the agent's own CLI reported, if it did. Never estimated here. */
  cost: z.string().max(400).nullable(),
  /** What the agent itself reported using this turn (tokens, and a cost only if it gave one). Absent: it reported nothing. Never estimated. */
  usage: z.object({
    inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0), cacheReadTokens: z.number().int().min(0), cacheWriteTokens: z.number().int().min(0),
    costUsd: z.number().min(0).nullable(),
    /** Per model when the agent split the turn between models. */
    models: z.array(z.object({ model: z.string().max(200), inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0), cacheReadTokens: z.number().int().min(0), cacheWriteTokens: z.number().int().min(0), costUsd: z.number().min(0).nullable() })).max(20),
  }).optional(),
  /** Characters of the reply. */
  words: z.number().int().min(0),
  steps: z.array(RunStep).max(200),
  /** Every approval decision this run, in order. */
  approvals: z.array(RunApproval).max(300).optional(),
});
export type Run = z.infer<typeof Run>;

export const RunsRequest = z.discriminatedUnion("type", [
  /** Newest first. `thread` narrows to one chat. */
  z.object({ type: z.literal("runs.list"), thread: z.string().max(200).optional() }),
  z.object({ type: z.literal("runs.delete"), id: InspectorRunId }),
  z.object({ type: z.literal("runs.clear"), thread: z.string().max(200).optional() }),
]);

export const RunsReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("runs.result"), runs: z.array(Run).max(300) }),
]);
