// T-08/T-08F: plain-word schedules ("every 2 minutes", "weekdays at 9am") and the next run times shown as you type.
import { describe, expect, test } from "bun:test";
import { nextTimes, parseWords } from "./words";

// Monday 2026-12-14 10:00 local.
const NOW = new Date(2026, 11, 14, 10, 0, 0);
const ok = (t: string) => { const r = parseWords(t, NOW); if (!r.ok) throw new Error(`${t}: ${r.why}`); return r.schedule; };

describe("parseWords: what people type", () => {
  test("intervals", () => {
    expect(ok("every 2 minutes")).toEqual({ kind: "every", minutes: 2 });
    expect(ok("Every 15 min")).toEqual({ kind: "every", minutes: 15 });
    expect(ok("every minute")).toEqual({ kind: "every", minutes: 1 });
    expect(ok("every hour")).toEqual({ kind: "every", minutes: 60 });
    expect(ok("hourly")).toEqual({ kind: "every", minutes: 60 });
    expect(ok("every 3 hours")).toEqual({ kind: "every", minutes: 180 });
    expect(ok("every 90 minutes")).toEqual({ kind: "every", minutes: 90 });
    expect(ok("every 2 days")).toEqual({ kind: "every", minutes: 2880 });
  });
  test("times of day", () => {
    expect(ok("every day at 9am")).toEqual({ kind: "daily", time: "09:00", days: [] });
    expect(ok("daily 18:30")).toEqual({ kind: "daily", time: "18:30", days: [] });
    expect(ok("at 3pm")).toEqual({ kind: "daily", time: "15:00", days: [] });
    expect(ok("every morning")).toEqual({ kind: "daily", time: "09:00", days: [] });
    expect(ok("every evening at 7:15 pm")).toEqual({ kind: "daily", time: "19:15", days: [] });
    expect(ok("12am daily")).toEqual({ kind: "daily", time: "00:00", days: [] });
    expect(ok("noon")).toEqual({ kind: "daily", time: "12:00", days: [] });
  });
  test("days", () => {
    expect(ok("weekdays at 9am")).toEqual({ kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] });
    expect(ok("weekends 10:00")).toEqual({ kind: "daily", time: "10:00", days: [0, 6] });
    expect(ok("every monday at 8am")).toEqual({ kind: "daily", time: "08:00", days: [1] });
    expect(ok("mon, wed and fri at 7:15pm")).toEqual({ kind: "daily", time: "19:15", days: [1, 3, 5] });
    expect(ok("every Sunday")).toEqual({ kind: "daily", time: "09:00", days: [0] });
  });
  test("once", () => {
    expect(ok("tomorrow at 9am")).toEqual({ kind: "once", at: new Date(2026, 11, 15, 9, 0).toISOString() });
    expect(ok("in 30 minutes")).toEqual({ kind: "once", at: new Date(2026, 11, 14, 10, 30).toISOString() });
    expect(ok("in 2 hours")).toEqual({ kind: "once", at: new Date(2026, 11, 14, 12, 0).toISOString() });
    expect(ok("once at 2026-12-20 15:00")).toEqual({ kind: "once", at: new Date(2026, 11, 20, 15, 0).toISOString() });
    expect(ok("today at 5pm")).toEqual({ kind: "once", at: new Date(2026, 11, 14, 17, 0).toISOString() });
  });
  test("events", () => {
    expect(ok("when a session is done")).toEqual({ kind: "event", name: "session.done" });
    expect(ok("when the battery is low")).toEqual({ kind: "event", name: "battery.low" });
  });
  test("things it does not understand say so plainly", () => {
    for (const t of ["", "   ", "sometimes", "every banana", "every 0 minutes", "at 25:00", "every 99999 minutes", "whenever you feel like it", "in 0 minutes", "yesterday at 9am"]) {
      const r = parseWords(t, NOW);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.why).toMatch(/understand|between|at least|past|too/i);
    }
    const r = parseWords("sometimes", NOW);
    expect(!r.ok && r.why).toBe("I don't understand that. Try \"every 2 minutes\", \"weekdays at 9am\" or \"tomorrow at 3pm\".");
  });
});

describe("nextTimes", () => {
  test("the next 3 run times, in order", () => {
    expect(nextTimes({ kind: "every", minutes: 2 }, NOW, 3).map((d) => d.getTime())).toEqual([2, 4, 6].map((m) => NOW.getTime() + m * 60_000));
    const week = nextTimes({ kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }, NOW, 3);
    expect(week.map((d) => [d.getDay(), d.getHours()])).toEqual([[2, 9], [3, 9], [4, 9]]);
    expect(nextTimes({ kind: "once", at: new Date(2026, 11, 15, 9).toISOString() }, NOW, 3)).toHaveLength(1);
    expect(nextTimes({ kind: "event", name: "session.done" }, NOW, 3)).toEqual([]);
  });
  test("parse gives the preview too", () => {
    const r = parseWords("every 2 minutes", NOW);
    expect(r.ok && r.next).toHaveLength(3);
    expect(r.ok && r.say).toBe("every 2 min");
  });
});
