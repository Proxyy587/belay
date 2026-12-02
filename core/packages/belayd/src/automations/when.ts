// "When" for automations: plain-language schedules ("weekdays at 8:30"), a five-field cron subset, next runs, and the catch-up
// decision after a sleep. Pure: the clock is always passed in. Local wall-clock time, like schedule.ts.
import type { Schedule } from "@belay/protocol";
import { describe as describeSchedule, missedRuns, nextRun } from "../crew/schedule";

export type Parsed = { ok: true; schedule?: Schedule; cron?: string } | { ok: false; why: string };

const DAY_NAMES: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MONTH_NAMES: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// ---------------------------------------------------------------- cron

export interface Cron { minutes: number[]; hours: number[]; dom: number[]; months: number[]; dow: number[]; domAny: boolean; dowAny: boolean }

function field(src: string, lo: number, hi: number, names?: Record<string, number>): number[] | null {
  const out = new Set<number>();
  for (const part of src.toLowerCase().split(",")) {
    const m = part.match(/^(\*|[a-z0-9]+(?:-[a-z0-9]+)?)(?:\/(\d+))?$/);
    if (!m) return null;
    const step = m[2] ? Number(m[2]) : 1;
    if (step < 1) return null;
    const num = (s: string) => (names && s in names ? names[s]! : /^\d+$/.test(s) ? Number(s) : NaN);
    let a = lo, b = hi;
    if (m[1] !== "*") {
      const [x, y] = m[1]!.split("-");
      a = num(x!);
      b = y === undefined ? (m[2] ? hi : a) : num(y);
    }
    if (Number.isNaN(a) || Number.isNaN(b) || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return [...out].sort((p, q) => p - q);
}

export function parseCron(expr: string): Cron | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const minutes = field(f[0]!, 0, 59), hours = field(f[1]!, 0, 23), dom = field(f[2]!, 1, 31), months = field(f[3]!, 1, 12, MONTH_NAMES);
  let dow = field(f[4]!, 0, 7, DAY_NAMES);
  if (!minutes || !hours || !dom || !months || !dow) return null;
  dow = [...new Set(dow.map((d) => d % 7))].sort((p, q) => p - q);
  return { minutes, hours, dom, months, dow, domAny: f[2] === "*", dowAny: f[4] === "*" };
}

/** The first run strictly after `after`. Day by day, so it is cheap and keeps wall-clock time across DST. */
export function nextCron(expr: string, after: Date): Date | null {
  const c = parseCron(expr);
  if (!c) return null;
  for (let i = 0; i < 366 * 5; i++) {
    const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + i);
    if (!c.months.includes(day.getMonth() + 1)) continue;
    const domOk = c.dom.includes(day.getDate()), dowOk = c.dow.includes(day.getDay());
    // Standard cron: when both day fields are restricted, either may match.
    const dayOk = c.domAny || c.dowAny ? domOk && dowOk : domOk || dowOk;
    if (!dayOk) continue;
    for (const h of c.hours) for (const m of c.minutes) {
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
      if (t.getTime() > after.getTime()) return t;
    }
  }
  return null;
}

// ---------------------------------------------------------------- plain language

const WORD_DAYS: [RegExp, number][] = [
  [/^(sun|sunday|sundays)$/, 0], [/^(mon|monday|mondays)$/, 1], [/^(tue|tues|tuesday|tuesdays)$/, 2], [/^(wed|wednesday|wednesdays)$/, 3],
  [/^(thu|thur|thurs|thursday|thursdays)$/, 4], [/^(fri|friday|fridays)$/, 5], [/^(sat|saturday|saturdays)$/, 6],
];
const dayOf = (w: string): number | null => WORD_DAYS.find(([re]) => re.test(w))?.[1] ?? null;
const pad = (n: number) => String(n).padStart(2, "0");

function clock(h: number, m: number, ap?: string): string | null {
  if (m < 0 || m > 59) return null;
  if (ap) { if (h < 1 || h > 12) return null; h = (h % 12) + (ap === "pm" ? 12 : 0); }
  else if (h < 0 || h > 23) return null;
  return `${pad(h)}:${pad(m)}`;
}

/** Understand what a person types. Examples: "weekdays at 8:30", "every 2 hours", "mon, wed, fri at 5pm", "every morning",
 *  "monday to friday 9am", "0 9 * * 1-5". Not understood: a reason in words, never a guess. */
export function parseWhen(input: string): Parsed {
  const text = input.toLowerCase().trim().replace(/[,;]/g, " ").replace(/\s+/g, " ");
  if (!text) return { ok: false, why: "say when, like \"weekdays at 8:30\" or \"every 2 hours\"" };

  const raw = input.trim().split(/\s+/);
  if (raw.length === 5 && /^[\d*/,\-a-zA-Z]+$/.test(raw.join(""))) {
    return parseCron(input) ? { ok: true, cron: raw.join(" ") } : { ok: false, why: "that cron line is not valid (minute hour day month weekday)" };
  }

  const every = text.match(/^(?:every|each)\s+(\d+\s*)?(minutes?|mins?|m|hours?|hrs?|h)$/);
  if (every) {
    const n = every[1] ? Number(every[1]) : 1;
    const unit = every[2]![0] === "h" ? 60 : 1;
    const minutes = n * unit;
    if (n < 1 || minutes > 7 * 24 * 60) return { ok: false, why: "pick between every minute and every 7 days" };
    return { ok: true, schedule: { kind: "every", minutes } };
  }

  // Everything else is days plus a time of day.
  let t = text.replace(/\bevery morning\b/, "daily at 8:00").replace(/\bevery evening\b/, "daily at 18:00").replace(/\bevery night\b/, "daily at 22:00");
  t = t.replace(/\bnoon\b/, "12:00").replace(/\bmidnight\b/, "00:00");
  let time: string | null = null;
  const tm = t.match(/(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=\s|$)/);
  if (tm) {
    time = clock(Number(tm[1]), tm[2] ? Number(tm[2]) : 0, tm[3]);
    if (!time) return { ok: false, why: "that is not a time of day" };
    t = t.replace(tm[0], " ");
  }
  if (!time) return { ok: false, why: "say a time too, like \"weekdays at 8:30\"" };

  const words = t.replace(/\b(at|on|every|each|and|the|of|a)\b/g, " ").split(/\s+/).filter(Boolean);
  const days = new Set<number>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w === "daily" || w === "everyday" || w === "day" || w === "days") { for (let d = 0; d < 7; d++) days.add(d); continue; }
    if (w === "weekday" || w === "weekdays") { [1, 2, 3, 4, 5].forEach((d) => days.add(d)); continue; }
    if (w === "weekend" || w === "weekends") { days.add(0); days.add(6); continue; }
    const a = dayOf(w.split("-")[0]!);
    if (a !== null) {
      const range = w.includes("-") ? dayOf(w.split("-")[1]!) : (words[i + 1] === "to" || words[i + 1] === "through" || words[i + 1] === "thru") ? dayOf(words[i + 2] ?? "") : null;
      if (range !== null) {
        for (let d = a; ; d = (d + 1) % 7) { days.add(d); if (d === range) break; }
        if (!w.includes("-")) i += 2;
      } else days.add(a);
      continue;
    }
    if (w === "to" || w === "through" || w === "thru") continue;
    return { ok: false, why: `I don't understand "${w}"; try "weekdays at 8:30" or "every 2 hours"` };
  }
  if (days.size === 0) days.add(-1);
  const list = days.has(-1) || days.size === 7 ? [] : [...days].sort();
  return { ok: true, schedule: { kind: "daily", time, days: list } };
}

// ---------------------------------------------------------------- triggers in time

export type Timed = { schedule?: Schedule; cron?: string };

export function describeTimed(t: Timed): string {
  if (t.cron) return `cron ${t.cron}`;
  return t.schedule ? describeSchedule(t.schedule) : "never";
}

/** The next run after `after` (`lastRunAt` anchors "every N minutes"). */
export function nextTimed(t: Timed, after: Date, lastRunAt: Date | null): Date | null {
  if (t.cron) return nextCron(t.cron, after);
  return t.schedule ? nextRun(t.schedule, after, lastRunAt) : null;
}

export type Due = { kind: "none" } | { kind: "on-time" } | { kind: "missed"; count: number };

/** Did a run come due in (since, now]? "on-time" when the latest was within `graceMs` (the clock ticks every 15 s); "missed" when
 *  the Mac was asleep or off through it. However many were missed, the caller makes one decision, never a pile of runs. */
export function dueRuns(t: Timed, since: Date, now: Date, lastRunAt: Date | null, graceMs = 120_000): Due {
  let times: Date[] = [];
  if (t.cron) {
    let cursor = since;
    for (let i = 0; i < 500; i++) {
      const n = nextCron(t.cron, cursor);
      if (!n || n.getTime() > now.getTime()) break;
      times.push(n);
      cursor = n;
    }
  } else if (t.schedule?.kind === "every") {
    // Counted from the last run: due once a full interval has passed, however long ago.
    const due = new Date((lastRunAt ?? since).getTime() + t.schedule.minutes * 60_000);
    times = due.getTime() <= now.getTime() ? [due] : [];
  } else if (t.schedule) {
    times = missedRuns(t.schedule, since, now, 500);
  }
  if (times.length === 0) return { kind: "none" };
  const latest = times[times.length - 1]!;
  return now.getTime() - latest.getTime() <= graceMs ? { kind: "on-time" } : { kind: "missed", count: times.length };
}
