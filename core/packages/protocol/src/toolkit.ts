// Protocol v1, toolkit subset: reminders and reports, the two things a buddy leaves behind for you. Additive within v1.
// A reminder is a notification at a time; it runs no agent and does nothing but tell you. A report is a file a buddy wrote into Belay's
// own Reports folder (never anywhere else), listed here so you can read, reveal or delete it.
import { z } from "zod";

export const ReminderId = z.string().regex(/^rm-[a-z0-9]{6,12}$/);

export const Reminder = z.object({
  id: ReminderId,
  text: z.string().min(1).max(300),
  /** Next time it fires (ISO), or null when it has finished. */
  next: z.string().datetime().nullable(),
  /** The plain-language repeat ("weekdays at 8:30"), or null for a one-off. */
  repeat: z.string().max(100).nullable(),
  /** "you" when made in Belay, or the thread of the agent that suggested it. */
  by: z.string().max(80),
  createdAt: z.string().datetime(),
  lastFiredAt: z.string().datetime().nullable(),
});
export type Reminder = z.infer<typeof Reminder>;

export const ReportFormat = z.enum(["md", "html", "csv", "txt", "json"]);
export type ReportFormat = z.infer<typeof ReportFormat>;

export const Report = z.object({
  /** File name inside the Reports folder (no folders). */
  name: z.string().min(1).max(120),
  format: ReportFormat,
  bytes: z.number().int().min(0),
  createdAt: z.string().datetime(),
  /** The thread that wrote it, when known. */
  by: z.string().max(80),
});
export type Report = z.infer<typeof Report>;

export const ToolkitRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reminders.list") }),
  z.object({ type: z.literal("reminders.add"), text: z.string().min(1).max(300), when: z.string().min(1).max(100) }),
  z.object({ type: z.literal("reminders.delete"), id: ReminderId }),
  z.object({ type: z.literal("reminders.snooze"), id: ReminderId, minutes: z.number().int().min(1).max(7 * 24 * 60) }),
  z.object({ type: z.literal("reports.list") }),
  z.object({ type: z.literal("reports.read"), name: z.string().min(1).max(120) }),
  z.object({ type: z.literal("reports.delete"), name: z.string().min(1).max(120) }),
  /** Show the file in Finder (the shell does it; the core only says where). */
  z.object({ type: z.literal("reports.path"), name: z.string().min(1).max(120) }),
]);

export const ToolkitReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reminders.result"), reminders: z.array(Reminder) }),
  /** A reminder is due. The shell posts one macOS notification; nothing else happens. */
  z.object({ type: z.literal("reminders.fired"), reminder: Reminder }),
  z.object({ type: z.literal("reminders.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("reports.result"), reports: z.array(Report), dir: z.string().max(1000) }),
  z.object({ type: z.literal("reports.read.result"), name: z.string().max(120), text: z.string().max(400_000), truncated: z.boolean() }),
  z.object({ type: z.literal("reports.path.result"), name: z.string().max(120), path: z.string().max(1200) }),
  z.object({ type: z.literal("reports.refused"), why: z.string().max(400) }),
]);
