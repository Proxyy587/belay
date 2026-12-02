import { beforeAll, describe, expect, test } from "bun:test";
import { dueRuns, nextCron, nextTimed, parseCron, parseWhen } from "./when";

beforeAll(() => { process.env.TZ = "UTC"; });
const at = (s: string) => new Date(s);

describe("plain-language schedules", () => {
  const table: [string, object][] = [
    ["weekdays at 8:30", { kind: "daily", time: "08:30", days: [1, 2, 3, 4, 5] }],
    ["Weekdays at 8:30am", { kind: "daily", time: "08:30", days: [1, 2, 3, 4, 5] }],
    ["every day at 9", { kind: "daily", time: "09:00", days: [] }],
    ["daily at 5pm", { kind: "daily", time: "17:00", days: [] }],
    ["every morning", { kind: "daily", time: "08:00", days: [] }],
    ["every evening", { kind: "daily", time: "18:00", days: [] }],
    ["weekends at 10:15", { kind: "daily", time: "10:15", days: [0, 6] }],
    ["every monday at 9am", { kind: "daily", time: "09:00", days: [1] }],
    ["mon, wed, fri at 7:05", { kind: "daily", time: "07:05", days: [1, 3, 5] }],
    ["monday to friday 9am", { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }],
    ["mon-fri at 6pm", { kind: "daily", time: "18:00", days: [1, 2, 3, 4, 5] }],
    ["at noon", { kind: "daily", time: "12:00", days: [] }],
    ["12am", { kind: "daily", time: "00:00", days: [] }],
    ["12pm", { kind: "daily", time: "12:00", days: [] }],
    ["every 30 minutes", { kind: "every", minutes: 30 }],
    ["every hour", { kind: "every", minutes: 60 }],
    ["every 2 hours", { kind: "every", minutes: 120 }],
    ["every minute", { kind: "every", minutes: 1 }],
  ];
  for (const [text, schedule] of table) test(`"${text}"`, () => expect(parseWhen(text)).toEqual({ ok: true, schedule } as never));

  test("a cron line is kept as cron", () => expect(parseWhen("0 9 * * 1-5")).toEqual({ ok: true, cron: "0 9 * * 1-5" }));
  test("refusals say why", () => {
    for (const bad of ["", "whenever", "weekdays", "at 25:00", "13pm", "weekdays at 8:75", "61 * * * *"]) {
      const r = parseWhen(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.why.length).toBeGreaterThan(5);
    }
  });
});

describe("cron", () => {
  test("fields: lists, ranges, steps, names", () => {
    expect(parseCron("*/15 9-11 * jan,feb mon-fri")?.minutes).toEqual([0, 15, 30, 45]);
    expect(parseCron("0 0 * * 7")?.dow).toEqual([0]);
    expect(parseCron("1 2 3")).toBeNull();
    expect(parseCron("0 24 * * *")).toBeNull();
    expect(parseCron("5-2 * * * *")).toBeNull();
  });
  test("next runs", () => {
    const n = (e: string, after: string) => nextCron(e, at(after))?.toISOString();
    expect(n("30 8 * * 1-5", "2026-11-27T08:30:00Z")).toBe("2026-11-30T08:30:00.000Z"); // Fri 08:30 is not after itself; next Monday
    expect(n("*/20 * * * *", "2026-11-27T10:05:00Z")).toBe("2026-11-27T10:20:00.000Z");
    expect(n("0 9 1 * *", "2026-11-27T10:00:00Z")).toBe("2026-12-01T09:00:00.000Z");
    expect(n("0 9 29 2 *", "2026-11-27T10:00:00Z")).toBe("2028-02-29T09:00:00.000Z"); // leap day
    expect(n("0 0 13 * 5", "2026-11-01T00:00:00Z")).toBe("2026-11-06T00:00:00.000Z"); // day-of-month OR weekday
  });
  test("next run of a plain schedule", () => {
    const t = { schedule: { kind: "daily" as const, time: "08:30", days: [1, 2, 3, 4, 5] } };
    expect(nextTimed(t, at("2026-11-27T09:00:00Z"), null)?.toISOString()).toBe("2026-11-30T08:30:00.000Z");
    expect(nextTimed({ schedule: { kind: "every", minutes: 90 } }, at("2026-11-27T09:00:00Z"), at("2026-11-27T08:00:00Z"))?.toISOString()).toBe("2026-11-27T09:30:00.000Z");
  });
});

describe("catch-up after a sleep", () => {
  const daily = { schedule: { kind: "daily" as const, time: "08:30", days: [] } };
  test("nothing due, then on time", () => {
    expect(dueRuns(daily, at("2026-11-27T08:00:00Z"), at("2026-11-27T08:20:00Z"), null)).toEqual({ kind: "none" });
    expect(dueRuns(daily, at("2026-11-27T08:29:50Z"), at("2026-11-27T08:30:05Z"), null)).toEqual({ kind: "on-time" });
  });
  test("a long sleep over the time is one miss, however many days", () => {
    expect(dueRuns(daily, at("2026-11-24T20:00:00Z"), at("2026-11-27T09:30:00Z"), null)).toEqual({ kind: "missed", count: 3 });
  });
  test("every N minutes counts from the last run", () => {
    const e = { schedule: { kind: "every" as const, minutes: 60 } };
    expect(dueRuns(e, at("2026-11-27T07:00:00Z"), at("2026-11-27T07:30:00Z"), at("2026-11-27T07:00:00Z"))).toEqual({ kind: "none" });
    expect(dueRuns(e, at("2026-11-27T07:00:00Z"), at("2026-11-27T08:00:30Z"), at("2026-11-27T07:00:00Z"))).toEqual({ kind: "on-time" });
    expect(dueRuns(e, at("2026-11-27T07:00:00Z"), at("2026-11-27T19:00:00Z"), at("2026-11-27T07:00:00Z"))).toEqual({ kind: "missed", count: 1 });
  });
  test("cron misses too", () => {
    expect(dueRuns({ cron: "0 9 * * *" }, at("2026-11-25T10:00:00Z"), at("2026-11-27T12:00:00Z"), null)).toEqual({ kind: "missed", count: 2 });
  });
  test("a one-off that passed while asleep is missed once", () => {
    const once = { schedule: { kind: "once" as const, at: "2026-11-27T09:00:00.000Z" } };
    expect(dueRuns(once, at("2026-11-27T08:00:00Z"), at("2026-11-27T15:00:00Z"), null)).toEqual({ kind: "missed", count: 1 });
  });
});
