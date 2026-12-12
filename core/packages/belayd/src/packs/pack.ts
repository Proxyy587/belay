// Buddy packs: one buddy as a file you can hand to someone (a .belaybuddy file is plain JSON). It carries the buddy's name, character,
// job, notes and the skills switched on for it, and nothing else: no tools, connectors, keys, logins, routines or reach. Reading a file
// is never trusting it: every field is checked and capped, the new buddy starts as careful as any new buddy, notes become suggestions
// you accept, and skills come in switched off. Text inside it is data, never instructions.
import { BuddyPack } from "@belay/protocol";

type Pack = BuddyPack;
const Pack = BuddyPack;
export const MAX_PACK_BYTES = 2_000_000;

export function buildPack(buddy: { name: string; sprite: string; job: string; description?: string }, notes: { kind: Pack["notes"][number]["kind"]; text: string }[], skills: { name: string; description: string; body: string }[]): Pack {
  return { format: "belay-buddy", v: 1, buddy: { name: buddy.name, sprite: buddy.sprite, job: buddy.job, ...(buddy.description ? { description: buddy.description } : {}) }, notes: notes.map((n) => ({ kind: n.kind, text: n.text })), skills: skills.map((s) => ({ name: s.name, description: s.description, body: s.body })) };
}

export function parsePack(text: string): { ok: true; value: Pack } | { ok: false; why: string } {
  if (Buffer.byteLength(text) > MAX_PACK_BYTES) return { ok: false, why: "that file is too large to be a Crew buddy" };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, why: "that is not a Crew buddy file" }; }
  const r = Pack.safeParse(raw);
  if (!r.success) return { ok: false, why: "that is not a Crew buddy file, or it is from a newer Belay" };
  return { ok: true, value: r.data };
}

/** A name that is free: "Nova", then "Nova 2", "Nova 3". `taken` answers for an id made from the name. */
export function freeName(name: string, taken: (n: string) => boolean): string {
  const base = name.trim().slice(0, 20);
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? base : `${base} ${i}`;
    if (!taken(n)) return n;
  }
  return `${base.slice(0, 18)} ${Date.now() % 100}`;
}
