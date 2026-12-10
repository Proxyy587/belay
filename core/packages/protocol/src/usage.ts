// Protocol v1, usage subset (B-075): what the agents themselves reported for each turn Belay ran, summed. Additive within v1.
// Belay estimates nothing: a number here is a number an agent printed, and a missing one is null ("not reported"), never zero.
import { z } from "zod";

/** What one model used in one stretch of time. Costs are in US dollars as the agent reported them; `null` means it did not say. */
export const UsageFigures = z.object({
  runs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheWriteTokens: z.number().int().nonnegative(),
  /** Sum of the costs the agent reported. `null` when none of these runs reported a cost. */
  costUsd: z.number().nonnegative().nullable(),
  /** How many of `runs` reported no cost (the sum above leaves them out). */
  costUnreported: z.number().int().nonnegative(),
});
export type UsageFigures = z.infer<typeof UsageFigures>;

export const UsageModelRow = UsageFigures.extend({ engine: z.string().max(60), model: z.string().max(200).nullable() });
export type UsageModelRow = z.infer<typeof UsageModelRow>;
export const UsageWorkspaceRow = UsageFigures.extend({ workspaceId: z.string().max(40), title: z.string().max(200), project: z.string().max(200) });
export type UsageWorkspaceRow = z.infer<typeof UsageWorkspaceRow>;
export const UsageDayRow = UsageFigures.extend({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export type UsageDayRow = z.infer<typeof UsageDayRow>;

export const UsageReport = z.object({
  /** The window asked for, in days, ending now. */
  days: z.number().int().min(1).max(90),
  from: z.string().max(40),
  to: z.string().max(40),
  totals: UsageFigures,
  byModel: z.array(UsageModelRow).max(200),
  byWorkspace: z.array(UsageWorkspaceRow).max(500),
  /** One row for every day in the window, oldest first (zeros for quiet days), local time. */
  byDay: z.array(UsageDayRow).max(90),
  /** Words about what is missing from the numbers, or null. */
  note: z.string().max(400).nullable(),
});
export type UsageReport = z.infer<typeof UsageReport>;

export const UsageRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("usage.report"), days: z.number().int().min(1).max(90).optional() }),
]);
export const UsageReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("usage.report.result"), report: UsageReport }),
]);
