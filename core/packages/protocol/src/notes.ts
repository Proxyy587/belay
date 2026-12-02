// Protocol v1, notes subset: what a buddy remembers, kept in Belay's own store and editable by you. Additive within v1.
import { z } from "zod";
import { BuddyId } from "./crew";

export const NoteKind = z.enum(["preference", "person", "fact", "howto"]);
export type NoteKind = z.infer<typeof NoteKind>;

export const Note = z.object({
  id: z.string().max(40),
  kind: NoteKind,
  /** Small markdown. */
  text: z.string().min(1).max(600),
  pinned: z.boolean(),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
});
export type Note = z.infer<typeof Note>;

/** A note a buddy suggests through its `remember` tool. It is kept only if you accept it (you may edit it first). */
export const NoteProposal = z.object({ id: z.string().max(40), buddy: BuddyId, kind: NoteKind, text: z.string().min(1).max(600), at: z.string().max(40) });
export type NoteProposal = z.infer<typeof NoteProposal>;

const Text = z.string().min(1).max(600);

export const NotesRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notes.list"), buddy: BuddyId }),
  z.object({ type: z.literal("notes.add"), buddy: BuddyId, kind: NoteKind, text: Text, pinned: z.boolean().optional() }),
  z.object({ type: z.literal("notes.edit"), buddy: BuddyId, id: z.string().max(40), kind: NoteKind.optional(), text: Text.optional() }),
  z.object({ type: z.literal("notes.delete"), buddy: BuddyId, id: z.string().max(40) }),
  z.object({ type: z.literal("notes.pin"), buddy: BuddyId, id: z.string().max(40), pinned: z.boolean() }),
  z.object({ type: z.literal("notes.proposal.accept"), id: z.string().max(40), kind: NoteKind.optional(), text: Text.optional() }),
  z.object({ type: z.literal("notes.proposal.dismiss"), id: z.string().max(40) }),
]);

export const NotesReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notes.result"), buddy: BuddyId, notes: z.array(Note), proposals: z.array(NoteProposal), budgetTokens: z.number().int() }),
  z.object({ type: z.literal("notes.proposal"), proposal: NoteProposal }),
  z.object({ type: z.literal("notes.refused"), why: z.string().max(400) }),
]);
