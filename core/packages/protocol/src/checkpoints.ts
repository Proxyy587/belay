// Protocol v1, checkpoints subset (B-070): files saved before each of your messages, and rewinding to one. Additive within v1.
// Restore never runs from a request: `checkpoint.restore` and `checkpoint.edit` only make an approval card (`workspace.action.pending`,
// kind "checkpoint.restore"); the files change when `workspace.action.answer` allows it.
import { z } from "zod";

const Id = z.string().max(16);
const TurnId = z.string().max(16);

export const CheckpointEntry = z.object({
  turnId: TurnId,
  /** "turn": saved before one of your messages. "undo": saved just before a rewind, so the rewind can be undone. */
  kind: z.enum(["turn", "undo"]),
  /** The message it was saved before (shortened), or what the undo point is for. */
  label: z.string().max(80),
  at: z.string().max(40),
  commit: z.string().max(40),
});
export type CheckpointEntry = z.infer<typeof CheckpointEntry>;

/** From your side: "added" is a file the rewind brings back, "deleted" one it removes. */
export const CheckpointFile = z.object({
  path: z.string().max(4096),
  change: z.enum(["added", "deleted", "modified", "typechange"]),
  binary: z.boolean(),
});
export type CheckpointFile = z.infer<typeof CheckpointFile>;

export const CheckpointPreview = z.object({
  id: z.string(),
  turnId: z.string(),
  label: z.string().max(80),
  files: z.array(CheckpointFile).max(2000),
  /** Unified diff of current files to the checkpoint's (what the rewind would do). */
  diff: z.string().max(400_000),
  truncated: z.boolean(),
});
export type CheckpointPreview = z.infer<typeof CheckpointPreview>;

export const CheckpointRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("checkpoint.list"), id: Id }),
  z.object({ type: z.literal("checkpoint.preview"), id: Id, turnId: TurnId }),
  /** Make a card to put the files back as they were at that checkpoint. Nothing is written until the card is allowed. */
  z.object({ type: z.literal("checkpoint.restore"), id: Id, turnId: TurnId }),
  /** Edit an earlier message: the same card; once allowed, the files are restored, the chat is cut back to that message, and `text` is sent. */
  z.object({
    type: z.literal("checkpoint.edit"), id: Id, turnId: TurnId, text: z.string().min(1).max(20_000), engine: z.string().max(48),
    model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: z.string().max(16).optional(), account: z.string().max(40).optional(),
  }),
]);

export const CheckpointEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("checkpoint.list.result"), id: z.string(), checkpoints: z.array(CheckpointEntry).max(200) }),
  z.object({ type: z.literal("checkpoint.preview.result"), preview: CheckpointPreview }),
]);
