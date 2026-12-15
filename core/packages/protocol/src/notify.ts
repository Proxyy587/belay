// Protocol v1, notification policy subset (P0 item 8). Additive within v1. The core decides whether anything interrupts you; the
// shell only renders what `notify.show` says and reports whether Belay (or the asking workspace's terminal) has focus.
import { z } from "zod";

const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** A quiet range. When `end` is before `start` it runs past midnight (22:00 to 07:00). */
export const QuietRange = z.object({ start: Clock, end: Clock });
export type QuietRange = z.infer<typeof QuietRange>;

export const NotifySettings = z.object({
  /** One range for every day, unless `days` says otherwise. */
  quiet: z.object({
    enabled: z.boolean().default(false),
    range: QuietRange.default({ start: "22:00", end: "07:00" }),
    /** Optional per weekday (0 is Sunday): a range, or null for "no quiet hours that day". Days not listed use `range`. */
    days: z.record(z.string().regex(/^[0-6]$/), QuietRange.nullable()).default({}),
  }).default({}),
  /** Crew buddy ids that never interrupt. */
  mutedBuddies: z.array(z.string().max(40)).max(500).default([]),
  /** Say nothing when the app, or the terminal of the asking workspace, is the front window. */
  silenceWhenFocused: z.boolean().default(true),
  /** Topics to always tell you about (they pass quiet hours and mutes) and topics never to tell you about. Plain words, matched in the title and text. */
  tell: z.array(z.string().min(1).max(120)).max(100).default([]),
  never: z.array(z.string().min(1).max(120)).max(100).default([]),
  /** Routines (automation ids) you said "stop sending me these" about. */
  mutedRoutines: z.array(z.string().max(64)).max(500).default([]),
});
export type NotifySettings = z.infer<typeof NotifySettings>;

export const NotifyKind = z.enum(["approval", "question", "finished", "failed"]);
export type NotifyKind = z.infer<typeof NotifyKind>;

/** Where a click lands: the workspace and/or task (and the routine run) the notice is about. */
export const NotifyLink = z.object({
  workspaceId: z.string().max(64).optional(),
  taskId: z.string().max(64).optional(),
  automationId: z.string().max(64).optional(),
  runId: z.string().max(64).optional(),
  /** A routine run (T-08): the shell opens the buddy's chat at that run. */
  routineRunId: z.string().max(64).optional(),
});
export type NotifyLink = z.infer<typeof NotifyLink>;

export const NotifyShow = z.object({
  id: z.string().max(80),
  kind: NotifyKind,
  title: z.string().max(200),
  body: z.string().max(400),
  link: NotifyLink,
  /** Set on a routine's message: the shell offers "Stop sending me these", which sends `notify.stop-routine`. */
  routineId: z.string().max(64).optional(),
  /** An approval the banner can answer itself: its Allow (once; null when only a standing rule would allow) and Deny buttons answer with these option ids through `agent.approve`. */
  approval: z.object({ workspaceId: z.string().max(64), approvalId: z.string().max(64), allowOptionId: z.string().max(200).nullable(), denyOptionId: z.string().max(200) }).optional(),
  /** The banner has a Reply box: what you type goes to that chat as your next message (`notify.reply`). */
  reply: z.boolean().optional(),
});
export type NotifyShow = z.infer<typeof NotifyShow>;

export const NotifyRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notify.get") }),
  z.object({ type: z.literal("notify.set"), settings: NotifySettings }),
  /** The shell tells the core what has focus. `workspaceId` is the workspace whose chat or terminal is in front, or null. */
  z.object({ type: z.literal("notify.focus"), appFocused: z.boolean(), workspaceId: z.string().max(64).nullable().default(null) }),
  /** "Stop sending me these" on a routine's message: adds it to the muted list and pauses the routine. */
  z.object({ type: z.literal("notify.stop-routine"), routineId: z.string().max(64) }),
  /** A reply typed into a banner: sent to the workspace's chat as the next message, to the agent that chat already uses. */
  z.object({ type: z.literal("notify.reply"), workspaceId: z.string().min(1).max(64), text: z.string().min(1).max(8000) }),
  z.object({ type: z.literal("notify.never"), text: z.string().min(1).max(120) }),
  z.object({ type: z.literal("notify.tell"), text: z.string().min(1).max(120) }),
]);

export const NotifyReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("notify.settings"), settings: NotifySettings }),
  z.object({ type: z.literal("notify.show"), notice: NotifyShow }),
]);
