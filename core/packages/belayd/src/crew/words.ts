// Plain-word schedules (T-08, T-08F): "every 2 minutes", "weekdays at 9am", "tomorrow at 3pm" -> a Schedule, plus the next run times to show.
// Pure: the clock is passed in. The idea of typing a schedule in words comes from other tools; this parser is Belay's own.
import type { Schedule } from "@belay/protocol";
import { describe, nextRun } from "./schedule";

export type Parsed = { ok: true; schedule: Schedule; /** The next 3 run times. Empty for an event. */ next: Date[]; /** The schedule in short words, as the list shows it. */ say: string } | { ok: false; why: string };

const SORRY = "I don't understand that. Try \"every 2 minutes\", \"weekdays at 9am\" or \"tomorrow at 3pm\".";
const DAY_NAMES: [RegExp, number][] = [[/\bsun(day)?s?\b/, 0], [/\bmon(day)?s?\b/, 1], [/\btue(s|sday)?s?\b/, 2], [/\bwed(nesday)?s?\b/, 3], [/\bthu(r|rs|rsday)?s?\b/, 4], [/\bfri(day)?s?\b/, 5], [/\bsat(urday)?s?\b/, 6]];
const MAX_MINUTES = 7 * 24 * 60;

/** "9am", "7:15 pm", "18:30", "noon", "midnight" found anywhere in the text. */
function timeIn(t: string): { hhmm: string; rest: string } | "bad" | null {
  if (/\bnoon\b/.test(t)) return { hhmm: "12:00", rest: t.replace(/\bnoon\b/, " ") };
  if (/\bmidnight\b/.test(t)) return { hhmm: "00:00", rest: t.replace(/\bmidnight\b/, " ") };
  const m = /(?:^|\s|at)(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\s|$|,)/.exec(` ${t}`.replace(/\bat\b/g, " at "));
  if (!m) return null;
  const hasMark = !!m[3] || m[2] !== undefined;
  const afterAt = /\bat\s+\d/.test(t);
  if (!hasMark && !afterAt) return null; // a bare number is not a time ("every 2 days")
  let h = Number(m[1]); const min = Number(m[2] ?? 0);
  const pm = m[3]?.startsWith("p");
  if (m[3]) { if (h < 1 || h > 12) return "bad"; h = (h % 12) + (pm ? 12 : 0); }
  if (h > 23 || min > 59) return "bad";
  return { hhmm: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`, rest: ` ${t} `.replace(m[0].trim(), " ") };
}

export function nextTimes(s: Schedule, from: Date, n: number): Date[] {
  const out: Date[] = [];
  let cursor = from;
  for (let i = 0; i < n; i++) {
    const t = nextRun(s, cursor, s.kind === "every" ? cursor : null);
    if (!t) break;
    out.push(t);
    cursor = t;
  }
  return out;
}

const done = (schedule: Schedule, now: Date): Parsed => ({ ok: true, schedule, next: nextTimes(schedule, now, 3), say: describe(schedule) });

export function parseWords(input: string, now: Date): Parsed {
  const t = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return { ok: false, why: SORRY };

  // events
  if (/^when\b/.test(t)) {
    if (/session.*(done|finish|end)|agent.*(done|finish)/.test(t)) return done({ kind: "event", name: "session.done" }, now);
    if (/battery/.test(t)) return done({ kind: "event", name: "battery.low" }, now);
    if (/calendar|meeting|event/.test(t)) return done({ kind: "event", name: "calendar.soon" }, now);
    if (/file/.test(t)) return done({ kind: "event", name: "file.added" }, now);
    return { ok: false, why: SORRY };
  }

  // in N minutes/hours (once)
  const inN = /^in (\d+) ?(min|mins|minute|minutes|m|hour|hours|hr|hrs|h)$/.exec(t);
  if (inN) {
    const mins = Number(inN[1]) * (/^h/.test(inN[2]!) ? 60 : 1);
    if (mins < 1) return { ok: false, why: "That has to be at least 1 minute from now." };
    if (mins > MAX_MINUTES) return { ok: false, why: "That is too far away: pick up to 7 days." };
    return done({ kind: "once", at: new Date(now.getTime() + mins * 60_000).toISOString() }, now);
  }

  // every N unit / hourly / every minute
  const interval = /^(?:every|each) (?:(\d+) ?)?(min|mins|minute|minutes|m|hour|hours|hr|hrs|h|day|days)$/.exec(t) ?? (t === "hourly" ? ["", "", "hour"] as unknown as RegExpExecArray : null);
  if (interval) {
    const n = interval[1] === undefined || interval[1] === "" ? 1 : Number(interval[1]);
    const unit = interval[2]!;
    if (/^d/.test(unit) && n === 1 && !interval[1]) { /* "every day" falls through to the time-of-day rules below */ }
    else {
      const mins = n * (/^d/.test(unit) ? 1440 : /^h/.test(unit) ? 60 : 1);
      if (n < 1) return { ok: false, why: "That has to be at least 1." };
      if (mins > MAX_MINUTES) return { ok: false, why: "That is too far apart: pick up to 7 days between runs." };
      return done({ kind: "every", minutes: mins }, now);
    }
  }

  // once: tomorrow / today / an ISO date
  const iso = /^(?:once )?(?:at )?(\d{4})-(\d{2})-(\d{2})(?: (?:at )?(\d{1,2}):(\d{2}))?$/.exec(t);
  const dayWord = /^(today|tomorrow)\b/.exec(t);
  if (iso || dayWord) {
    let when: Date;
    if (iso) when = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), Number(iso[4] ?? 9), Number(iso[5] ?? 0));
    else {
      const tm = timeIn(t.slice(dayWord![0].length));
      if (tm === "bad") return { ok: false, why: "That time of day is not between 00:00 and 23:59." };
      const [h, m] = (tm ? tm.hhmm : "09:00").split(":").map(Number);
      when = new Date(now); when.setDate(when.getDate() + (dayWord![1] === "tomorrow" ? 1 : 0)); when.setHours(h!, m!, 0, 0);
    }
    if (Number.isNaN(when.getTime())) return { ok: false, why: SORRY };
    if (when.getTime() <= now.getTime()) return { ok: false, why: "That time is already in the past." };
    return done({ kind: "once", at: when.toISOString() }, now);
  }
  if (/^yesterday\b/.test(t)) return { ok: false, why: "That time is already in the past." };

  // daily and weekly: days, a time of day, or a part of the day
  let rest = t;
  const tm = timeIn(rest);
  if (tm === "bad") return { ok: false, why: "That time of day is not between 00:00 and 23:59." };
  let hhmm = "09:00";
  if (tm) { hhmm = tm.hhmm; rest = tm.rest.trim(); }
  const days: number[] = [];
  if (/\bweekdays?\b/.test(rest)) days.push(1, 2, 3, 4, 5);
  else if (/\bweekends?\b/.test(rest)) days.push(0, 6);
  else for (const [re, d] of DAY_NAMES) if (re.test(rest)) days.push(d);
  const part = /\b(morning|evening|night|afternoon)\b/.exec(rest);
  if (part && !tm) hhmm = { morning: "09:00", afternoon: "14:00", evening: "18:00", night: "21:00" }[part[1]!]!;
  const known = tm || days.length || part || /^(every )?(day|daily)\b/.test(rest) || /\b(every ?day|daily)\b/.test(rest) || /^at\b/.test(t);
  if (!known) return { ok: false, why: SORRY };
  // Leftover words that mean nothing (every banana) are refused rather than guessed.
  const left = rest.replace(/\b(every|each|at|on|and|the|daily|day|days|weekdays?|weekends?|morning|afternoon|evening|night|am|pm)\b/g, " ").replace(DAY_NAMES.map(([r]) => r.source).join("|").length ? new RegExp(DAY_NAMES.map(([r]) => r.source).join("|"), "g") : /$^/, " ").replace(/[,.:\d]/g, " ").trim();
  if (left) return { ok: false, why: SORRY };
  return done({ kind: "daily", time: hhmm, days: [...new Set(days)].sort() }, now);
}
