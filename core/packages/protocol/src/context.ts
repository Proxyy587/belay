// Protocol v1, context subset: what fills an agent's context window, by category (the "Context" section of the workspace panel).
// Every number here is one the agent's own CLI reported. A number it did not give is null, and the app shows only what is known: nothing is
// estimated or filled in (ADR 0004: the CLI is asked, its session files are never read). Additive within v1.
import { z } from "zod";

const Id = z.string().max(16);
const Tokens = z.number().int().nonnegative();

export const ContextCategoryId = z.enum(["messages", "systemTools", "mcpTools", "systemPrompt", "skills", "memoryFiles", "customAgents", "buffer", "free", "other"]);
export type ContextCategoryId = z.infer<typeof ContextCategoryId>;

export const ContextCategory = z.object({
  id: ContextCategoryId,
  /** The agent's own name for it, when it is not one of ours ("other"). */
  label: z.string().max(80).nullable(),
  /** Null: the agent did not say. */
  tokens: Tokens.nullable(),
});
export type ContextCategory = z.infer<typeof ContextCategory>;

/** One tool, file, agent or skill that takes room. `detail` is its server, folder or kind. */
export const ContextItem = z.object({
  name: z.string().max(300),
  detail: z.string().max(300).nullable(),
  tokens: Tokens.nullable(),
});
export type ContextItem = z.infer<typeof ContextItem>;

export const ContextBreakdown = z.object({
  id: Id,
  engine: z.string().max(48),
  model: z.string().max(200).nullable(),
  /** The window, and how much of it is used. Null: nothing was reported (no turn yet, or an agent that does not say). */
  windowTokens: Tokens.nullable(),
  usedTokens: Tokens.nullable(),
  percent: z.number().min(0).max(100).nullable(),
  /** `atTokens`: where the agent will compact on its own, when it says. `enabled` null: it did not say. */
  autoCompact: z.object({ enabled: z.boolean().nullable(), atTokens: Tokens.nullable() }),
  /** "agent": the agent's own breakdown. "meter": only its used/window figures. "none": nothing reported yet. */
  source: z.enum(["agent", "meter", "none"]),
  categories: z.array(ContextCategory).max(24),
  mcpTools: z.array(ContextItem).max(400),
  memoryFiles: z.array(ContextItem).max(100),
  customAgents: z.array(ContextItem).max(100),
  skills: z.array(ContextItem).max(400),
});
export type ContextBreakdown = z.infer<typeof ContextBreakdown>;

export const ContextRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("context.breakdown"), id: Id }),
]);
export const ContextReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("context.breakdown.result"), breakdown: ContextBreakdown }),
]);
