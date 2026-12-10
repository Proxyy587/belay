// Protocol v1, workspace board subset (B-109): pin, groups, and bulk archive or delete with a preview first. Additive within v1.
// Pin state and group names live in belayd (board.json), never in the shell's defaults.
import { z } from "zod";

const Id = z.string().max(16);

export const BulkAction = z.enum(["archive", "delete"]);
export type BulkAction = z.infer<typeof BulkAction>;

/** What one workspace stands to lose, read before anything is done. */
export const BulkItem = z.object({
  id: z.string(),
  title: z.string().max(200),
  branch: z.string().max(200),
  /** A Local workspace is the project folder itself: only ever hidden, never removed. */
  local: z.boolean(),
  /** Files with uncommitted changes (a few names are in `dirtyFiles`). */
  dirty: z.number().int().nonnegative(),
  dirtyFiles: z.array(z.string().max(300)).max(8),
  /** Commits on the branch that no remote has. Never lost by archive or delete (the branch is kept), but shown. */
  unpushed: z.number().int().nonnegative(),
  /** "" when it can go; otherwise why it will be skipped. */
  blocked: z.string().max(300),
});
export type BulkItem = z.infer<typeof BulkItem>;

export const BulkSkip = z.object({ id: z.string(), why: z.string().max(300) });
export type BulkSkip = z.infer<typeof BulkSkip>;

export const BoardRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.board.get") }),
  z.object({ type: z.literal("workspace.pin"), id: Id, pinned: z.boolean() }),
  /** Put workspaces in a named group ("" takes them out). Names are short plain text. */
  z.object({ type: z.literal("workspace.group"), ids: z.array(Id).min(1).max(200), group: z.string().max(40) }),
  /** Without `token`: a preview, nothing is changed. With the token that preview returned: do it. */
  z.object({ type: z.literal("workspace.bulk"), action: BulkAction, ids: z.array(Id).min(1).max(200), token: z.string().max(64).optional() }),
]);

export const BoardEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("workspace.board.result"), pinned: z.array(z.string()), groups: z.record(z.string(), z.string()) }),
  z.object({ type: z.literal("workspace.bulk.preview"), token: z.string(), action: BulkAction, items: z.array(BulkItem) }),
  z.object({ type: z.literal("workspace.bulk.result"), action: BulkAction, done: z.array(z.string()), skipped: z.array(BulkSkip) }),
]);
