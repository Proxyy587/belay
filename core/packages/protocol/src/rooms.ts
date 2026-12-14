// Protocol v1, rooms subset: several buddies in one thread (docs/rooms-notes-connectors.md). Additive within v1.
import { z } from "zod";
import { AgentEvent, AgentId, Effort } from "./agents";
import { Autonomy, BuddyId } from "./crew";

export const RoomId = z.string().regex(/^rm[a-z0-9]{3,10}$/);

export const RoomMember = z.object({ buddy: BuddyId, muted: z.boolean() });
export type RoomMember = z.infer<typeof RoomMember>;

/** A handoff is its own kind of message with typed fields, never a convention in the text. */
export const Handoff = z.object({ from: BuddyId, to: BuddyId, task: z.string().min(1).max(2000), hop: z.number().int().min(1).max(16) });
export type Handoff = z.infer<typeof Handoff>;

export const RoomMessage = z.object({
  id: z.string().max(40),
  at: z.string().max(40),
  /** you: what you wrote. buddy: a finished reply. handoff: one buddy gave work to another. system: Belay says why something did not happen. */
  kind: z.enum(["you", "buddy", "handoff", "system"]),
  from: z.string().max(24),
  to: z.array(BuddyId).max(32),
  text: z.string().max(100_000),
  handoff: Handoff.optional(),
  /** On your message when belayd chose who answers (you named nobody): who, why in one line, and how it chose. `to` holds the same buddy. */
  route: z.object({ buddy: BuddyId, reason: z.string().max(200), by: z.enum(["model", "keywords", "lead", "you"]) }).optional(),
});
export type RoomMessage = z.infer<typeof RoomMessage>;

export const Room = z.object({
  id: RoomId,
  name: z.string().min(1).max(40),
  members: z.array(RoomMember).max(16),
  createdAt: z.string().max(40),
});
export type Room = z.infer<typeof Room>;

/** How a room's turns are run: the same fields as `agent.send`, kept with the room so a handoff can start a turn on its own. */
export const RoomRun = z.object({
  engine: AgentId, model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: Effort.optional(), account: z.string().max(40).optional(),
});
export type RoomRun = z.infer<typeof RoomRun>;

export const RoomRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room.list") }),
  z.object({ type: z.literal("room.create"), name: z.string().min(1).max(40), members: z.array(BuddyId).min(1).max(16) }),
  z.object({ type: z.literal("room.rename"), roomId: RoomId, name: z.string().min(1).max(40) }),
  z.object({ type: z.literal("room.remove"), roomId: RoomId }),
  z.object({ type: z.literal("room.member.add"), roomId: RoomId, buddy: BuddyId }),
  z.object({ type: z.literal("room.member.remove"), roomId: RoomId, buddy: BuddyId }),
  z.object({ type: z.literal("room.member.mute"), roomId: RoomId, buddy: BuddyId, muted: z.boolean() }),
  /** Say something in the room. `@name` addresses one buddy, `@all` every unmuted member, nothing goes to the room's lead (its first unmuted member). */
  z.object({ type: z.literal("room.send"), roomId: RoomId, text: z.string().min(1).max(20_000), run: RoomRun,
    /** The most freedom you will let an unaddressed message reach. Sent: belayd picks the best buddy at or below it. Absent: the lead answers, as before. */
    level: Autonomy.optional(),
    /** Override the choice: answer with this buddy (a @mention in the text does the same). */
    to: BuddyId.optional() }),
  z.object({ type: z.literal("room.stop"), roomId: RoomId }),
  z.object({ type: z.literal("room.approve"), roomId: RoomId, buddy: BuddyId, approvalId: z.string().max(64), optionId: z.string().max(200) }),
  z.object({ type: z.literal("room.history"), roomId: RoomId }),
]);

export const RoomReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("room.list.result"), rooms: z.array(Room) }),
  z.object({ type: z.literal("room.updated"), room: Room }),
  z.object({ type: z.literal("room.removed"), roomId: RoomId }),
  z.object({ type: z.literal("room.message"), roomId: RoomId, message: RoomMessage }),
  /** What one member's agent is doing now (text as it streams, tool rows, approval cards). The finished reply also arrives as `room.message`. */
  z.object({ type: z.literal("room.event"), roomId: RoomId, buddy: BuddyId, event: AgentEvent, seq: z.number().int().positive().optional(), epoch: z.string().max(40).optional() }),
  z.object({ type: z.literal("room.history.result"), roomId: RoomId, messages: z.array(RoomMessage) }),
  z.object({ type: z.literal("room.refused"), why: z.string().max(400) }),
]);
