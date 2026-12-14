// Protocol v1, chat bridges subset (B-101, ADR 0044): approval cards answered from the user's own Telegram or Discord bot.
// The token travels only app -> belayd (`bridges.configure`) and is never returned: state carries `hasToken`, nothing more.
import { z } from "zod";

export const BridgeKind = z.enum(["telegram", "discord", "slack"]);
export type BridgeKind = z.infer<typeof BridgeKind>;

export const BridgeRow = z.object({
  kind: BridgeKind,
  enabled: z.boolean(),
  hasToken: z.boolean(),
  /** Telegram: private chat ids. Discord: user ids. Slack: member ids (U...). Only these may answer, and only with an option the card offered. */
  allow: z.array(z.string().max(32)).max(10),
  /** Connected right now (the last call to the service worked). */
  running: z.boolean(),
  /** The bot's own name once the token was checked, for the settings row. */
  botName: z.string().max(80).nullable(),
  error: z.string().max(300).nullable(),
});
export type BridgeRow = z.infer<typeof BridgeRow>;

export const BridgeLogRow = z.object({
  at: z.number(), kind: BridgeKind,
  what: z.enum(["sent", "answered", "refused", "error"]),
  note: z.string().max(300),
});
export type BridgeLogRow = z.infer<typeof BridgeLogRow>;

export const BridgesState = z.object({
  type: z.literal("bridges.state"),
  bridges: z.array(BridgeRow),
  /** Crew buddies whose cards are never sent to chat. */
  offBuddies: z.array(z.string().max(40)).max(500),
  /** The last answers, refusals and errors, newest last. Ids and words only, never a token. */
  log: z.array(BridgeLogRow).max(50),
});
export type BridgesState = z.infer<typeof BridgesState>;

export const BridgesRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bridges.state.get") }),
  /** `token` is optional: omitted keeps the saved one. Chat ids are digits (Telegram may be negative for groups, which are refused anyway). */
  z.object({ type: z.literal("bridges.configure"), kind: BridgeKind, enabled: z.boolean(), token: z.string().min(10).max(200).optional(), allow: z.array(z.string().regex(/^(-?\d{1,20}|[UW][A-Z0-9]{2,20})$/)).max(10) }),
  z.object({ type: z.literal("bridges.token.clear"), kind: BridgeKind }),
  z.object({ type: z.literal("bridges.buddy.set"), buddy: z.string().min(1).max(40), off: z.boolean() }),
  /** Send "Belay is connected" to the allow-listed chats. */
  z.object({ type: z.literal("bridges.test"), kind: BridgeKind }),
]);
export const BridgesReply = z.discriminatedUnion("type", [BridgesState]);
