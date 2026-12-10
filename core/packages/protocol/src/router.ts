// Protocol v1, router subset: model routing by kind of task. A policy says, for each kind of message (code, research, quick, hard thinking,
// private), which agent and model should answer. Belay decides the kind with plain, listed rules (no model call), applies the policy only
// when you switched routing on, and never overrides a model you picked by hand. Additive within v1.
import { z } from "zod";
import { AgentId } from "./agents";

export const TaskKind = z.enum(["code", "research", "quick", "reasoning", "private"]);
export type TaskKind = z.infer<typeof TaskKind>;
export const TASK_KINDS: TaskKind[] = ["code", "research", "quick", "reasoning", "private"];

/** An agent and, optionally, one of its models (omitted: the agent's own default). */
export const RouteChoice = z.object({ engine: AgentId, model: z.string().max(200).nullable() });
export type RouteChoice = z.infer<typeof RouteChoice>;

export const RoutePolicy = z.object({
  enabled: z.boolean(),
  /** A kind with no choice is answered by whatever the chat already uses. */
  rules: z.record(TaskKind, RouteChoice.nullable()),
  /** The model for small chores (a thread title, a commit message). Not sent: keep what is stored. null: the thread's own model (B-091). Used even when routing is off. */
  chore: RouteChoice.nullable().optional(),
});
export type RoutePolicy = z.infer<typeof RoutePolicy>;

export const RoutePreview = z.object({
  kind: TaskKind,
  /** Why that kind, in words ("it has a code block"). */
  why: z.string().max(200),
  choice: RouteChoice.nullable(),
});
export type RoutePreview = z.infer<typeof RoutePreview>;

export const RouterRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("router.get") }),
  z.object({ type: z.literal("router.set"), policy: RoutePolicy }),
  /** What the policy would do with this message, without sending it anywhere. */
  z.object({ type: z.literal("router.preview"), text: z.string().max(20_000) }),
]);

export const RouterReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("router.result"), policy: RoutePolicy }),
  z.object({ type: z.literal("router.preview.result"), text: z.string().max(200), preview: RoutePreview }),
]);
