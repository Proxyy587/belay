// Reads "you hit your usage limit" text from an agent and works out when it resets, so the chat can say when to come back.
// Own code, written from the messages Claude Code prints: an epoch after a bar ("Claude AI usage limit reached|1760000000"),
// or "limit reached ∙ resets 3pm" / "resets 11:30am (Europe/London)". Anything else returns null and the text is left alone.

const LIMIT = /limit|out of (usage|messages)/i;

type Parts = Record<string, number>;
function parts(zone: string, t: number, withTime: boolean): Parts {
  const o: Intl.DateTimeFormatOptions = { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" };
  if (withTime) Object.assign(o, { hourCycle: "h23", hour: "numeric", minute: "numeric" });
  return Object.fromEntries(new Intl.DateTimeFormat("en-US", o).formatToParts(new Date(t)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
}

/** The instant whose wall clock in `zone` reads y-mo-d h:mi (two passes absorb the zone offset). */
function inZone(y: number, mo: number, d: number, h: number, mi: number, zone: string): Date | null {
  try {
    const want = Date.UTC(y, mo, d, h, mi);
    let t = want;
    for (let i = 0; i < 2; i++) {
      const p = parts(zone, t, true);
      t += want - Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
    }
    return new Date(t);
  } catch { return null; }
}

export function parseLimitReset(text: string, now: Date = new Date()): Date | null {
  if (!LIMIT.test(text)) return null;
  const epoch = /limit reached\s*\|\s*(\d{10})\b/i.exec(text);
  if (epoch) { const d = new Date(Number(epoch[1]) * 1000); return d.getTime() > now.getTime() ? d : null; }
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([A-Za-z_]+\/[A-Za-z_\/+-]+|UTC)\))?/i.exec(text);
  if (!m || !/limit/i.test(text)) return null;
  const hour12 = Number(m[1]), mi = Number(m[2] ?? 0);
  if (hour12 < 1 || hour12 > 12 || mi > 59) return null;
  const h = (hour12 % 12) + (m[3]!.toLowerCase() === "pm" ? 12 : 0);
  const zone = m[4];
  for (let add = 0; add <= 1; add++) {
    let d: Date | null;
    if (zone) {
      try {
        const p = parts(zone, now.getTime() + add * 86_400_000, false);
        d = inZone(p.year!, p.month! - 1, p.day!, h, mi, zone);
      } catch { return null; }
    } else { d = new Date(now); d.setDate(d.getDate() + add); d.setHours(h, mi, 0, 0); }
    if (d && d.getTime() > now.getTime()) return d;
  }
  return null;
}

/** The agent's text plus one plain line saying when it can go on; unchanged when no time can be read. */
export function withResetNote(text: string, now: Date = new Date()): string {
  const at = parseLimitReset(text, now);
  if (!at) return text;
  const mins = Math.max(1, Math.round((at.getTime() - now.getTime()) / 60_000));
  const span = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
  return `${text}\nIt can go on in ${span} (${at.toISOString()}).`;
}
