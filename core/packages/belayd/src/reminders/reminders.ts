// Reminders: "tell me at 3pm", "every weekday at 8:30". A reminder only notifies; it never starts an agent or touches anything, so it
// needs no rope. A Mac that slept through one still tells you once when it wakes (a missed one is shown, never replayed twice).
// The clock and the timer are passed in so the tests never wait.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Reminder } from "@belay/protocol";
import { describeTimed, nextTimed, parseWhen, type Timed } from "../automations/when";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_REMINDERS = 100;

interface Rec { id: string; text: string; by: string; createdAt: string; lastFiredAt: string | null; due: string | null; timed: Timed | null; repeat: string | null }

export interface Options {
  file?: string;
  now?: () => Date;
  /** Called when one is due. */
  fire(r: Reminder): void;
  /** Called after every change so the shell's list stays true. */
  changed?(): void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/** "in 20 minutes", "in 2 hours", "tomorrow at 9:15", an ISO time, or anything `parseWhen` understands (those repeat). */
export function parseReminderWhen(input: string, now: Date): Result<{ due: Date; timed: Timed | null; repeat: string | null }> {
  const s = input.trim().toLowerCase();
  const rel = s.match(/^in\s+(\d+)\s*(seconds?|secs?|minutes?|mins?|m|hours?|hrs?|h|days?|d)$/);
  if (rel) {
    const n = Number(rel[1]);
    const u = rel[2]![0]!;
    const ms = u === "s" ? n * 1000 : u === "m" ? n * 60_000 : u === "h" ? n * 3_600_000 : n * 86_400_000;
    if (n < 1 || ms > 366 * 86_400_000) return { ok: false, why: "pick a time between a moment and a year from now" };
    return { ok: true, value: { due: new Date(now.getTime() + ms), timed: null, repeat: null } };
  }
  const tm = s.match(/^(today|tomorrow)\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (tm) {
    let h = Number(tm[2]);
    const m = tm[3] ? Number(tm[3]) : 0;
    if (tm[4] === "pm" && h < 12) h += 12;
    if (tm[4] === "am" && h === 12) h = 0;
    if (h > 23 || m > 59) return { ok: false, why: "that is not a time of day" };
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (tm[1] === "tomorrow" ? 1 : 0), h, m, 0, 0);
    if (d.getTime() <= now.getTime()) return { ok: false, why: "that time has already passed" };
    return { ok: true, value: { due: d, timed: null, repeat: null } };
  }
  if (/^\d{4}-\d{2}-\d{2}t/i.test(input.trim())) {
    const d = new Date(input.trim());
    if (Number.isNaN(d.getTime())) return { ok: false, why: "that date is not valid" };
    if (d.getTime() <= now.getTime()) return { ok: false, why: "that time has already passed" };
    return { ok: true, value: { due: d, timed: null, repeat: null } };
  }
  const p = parseWhen(input);
  if (!p.ok) return { ok: false, why: `${p.why}. Try "in 20 minutes", "tomorrow at 9", or "weekdays at 8:30"` };
  const timed: Timed = { schedule: p.schedule, cron: p.cron };
  const due = nextTimed(timed, now, null);
  if (!due) return { ok: false, why: "that time never comes" };
  return { ok: true, value: { due, timed, repeat: describeTimed(timed) } };
}

export class Reminders {
  private recs: Rec[] = [];
  private timer: unknown = null;
  private n = 0;
  private now: () => Date;

  constructor(private o: Options) {
    this.now = o.now ?? (() => new Date());
    if (o.file && existsSync(o.file)) {
      try { const raw = JSON.parse(readFileSync(o.file, "utf8")); if (Array.isArray(raw)) this.recs = raw as Rec[]; } catch { /* an unreadable file is an empty list */ }
    }
  }

  private save() {
    if (!this.o.file) return;
    try {
      mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.o.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.recs, null, 1), { mode: 0o600 });
      renameSync(tmp, this.o.file);
    } catch { /* the next change tries again */ }
  }

  private view(r: Rec): Reminder {
    return { id: r.id, text: r.text, next: r.due, repeat: r.repeat, by: r.by, createdAt: r.createdAt, lastFiredAt: r.lastFiredAt };
  }

  list(): Reminder[] {
    return [...this.recs].sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9")).map((r) => this.view(r));
  }

  add(text: string, when: string, by = "you"): Result<Reminder> {
    const t = text.trim();
    if (!t) return { ok: false, why: "say what to remind you about" };
    if (this.recs.filter((r) => r.due).length >= MAX_REMINDERS) return { ok: false, why: `you have ${MAX_REMINDERS} reminders waiting: delete some first` };
    const p = parseReminderWhen(when, this.now());
    if (!p.ok) return p;
    const rec: Rec = { id: `rm-${this.now().getTime().toString(36).slice(-5)}${(++this.n).toString(36)}${Math.random().toString(36).slice(2, 5)}`, text: t.slice(0, 300), by: by.slice(0, 80), createdAt: this.now().toISOString(), lastFiredAt: null, due: p.value.due.toISOString(), timed: p.value.timed, repeat: p.value.repeat };
    this.recs.push(rec);
    this.save(); this.arm(); this.o.changed?.();
    return { ok: true, value: this.view(rec) };
  }

  remove(id: string): boolean {
    const before = this.recs.length;
    this.recs = this.recs.filter((r) => r.id !== id);
    if (this.recs.length === before) return false;
    this.save(); this.arm(); this.o.changed?.();
    return true;
  }

  snooze(id: string, minutes: number): Result<Reminder> {
    const r = this.recs.find((x) => x.id === id);
    if (!r) return { ok: false, why: "no such reminder" };
    r.due = new Date(this.now().getTime() + minutes * 60_000).toISOString();
    this.save(); this.arm(); this.o.changed?.();
    return { ok: true, value: this.view(r) };
  }

  /** Fire everything due now. A repeating reminder moves to its next time; a one-off is kept as finished for a day so you can see it fired. */
  tick(): number {
    const now = this.now();
    let fired = 0;
    for (const r of this.recs) {
      if (!r.due || new Date(r.due).getTime() > now.getTime()) continue;
      r.lastFiredAt = now.toISOString();
      r.due = r.timed ? (nextTimed(r.timed, now, now)?.toISOString() ?? null) : null;
      fired++;
      this.o.fire(this.view(r));
    }
    const cutoff = now.getTime() - 86_400_000;
    this.recs = this.recs.filter((r) => r.due || (r.lastFiredAt && new Date(r.lastFiredAt).getTime() > cutoff));
    if (fired) { this.save(); this.o.changed?.(); }
    this.arm();
    return fired;
  }

  /** One timer for the earliest due time. Re-armed after every change; capped so a long sleep re-checks within a minute of waking. */
  arm() {
    const clear = this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    if (this.timer) clear(this.timer);
    this.timer = null;
    const next = this.recs.map((r) => (r.due ? new Date(r.due).getTime() : Infinity)).reduce((a, b) => Math.min(a, b), Infinity);
    if (next === Infinity) return;
    const ms = Math.min(Math.max(next - this.now().getTime(), 250), 60_000);
    const set = this.o.setTimer ?? ((fn, m) => { const t = setTimeout(fn, m); (t as { unref?: () => void }).unref?.(); return t; });
    this.timer = set(() => { this.timer = null; this.tick(); }, ms);
  }

  stop() { if (this.timer) (this.o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.timer); this.timer = null; }
}
