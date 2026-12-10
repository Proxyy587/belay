// Protocol v1, suggestions subset: one next step a buddy offers when it notices a goal. Additive within v1.
import { z } from "zod";
import { BuddyId } from "./crew";

/** A suggestion waiting for you. Nothing runs until you press Do it. */
export const Suggestion = z.object({
  id: z.string().max(40),
  buddy: BuddyId,
  /** The goal the buddy noticed, in a few words. It is what "Don't suggest this" matches on. */
  goal: z.string().min(1).max(120),
  /** The one next step, as a message the buddy would be sent. */
  step: z.string().min(1).max(600),
  at: z.string().max(40),
});
export type Suggestion = z.infer<typeof Suggestion>;

export const SuggestionRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("suggestion.list") }),
  /** do: the step is sent to the buddy. later: it rests three days. never: that goal is not suggested again. */
  z.object({ type: z.literal("suggestion.act"), id: z.string().max(40), action: z.enum(["do", "later", "never"]) }),
]);

export const SuggestionReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("suggestion.result"), suggestions: z.array(Suggestion) }),
  z.object({ type: z.literal("suggestion.refused"), why: z.string().max(400) }),
]);
