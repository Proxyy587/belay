// Team packs: a whole team (buddies with job descriptions, provider hints and routines) as ONE Markdown file with front matter.
// Reading a file is never trusting it. Every field is checked with zod and capped; keys, folders, paths, reach and any approval level
// above "ask" never come in (a dropped item is reported, never silent); the text inside is data, never instructions. The new buddies
// start as careful as any new buddy, a longer description becomes a note you accept, and a routine only makes a task that waits for
// your OK to its plan. `previewTeam` changes nothing; `installTeam` is only called with what the preview showed (its hash).
import { createHash } from "node:crypto";
import { TeamPack, type Schedule } from "@belay/protocol";
import { SPRITES, slug, type Result } from "../crew/registry";
import { freeName } from "./pack";

export const MAX_TEAM_BYTES = 2_000_000;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const FIELDS = ["sprite", "job", "provider", "autonomy", "tiers"];
const EVENTS = ["session.done", "battery.low", "calendar.soon", "file.added"];

const SECRET = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bBearer\s+[A-Za-z0-9._~+/=-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b[A-Za-z0-9+/_-]{40,}\b/g;
const PATH = /(?:~[\\/]|\/(?:Users|home|var|etc|opt|tmp|private|Volumes|mnt)\/|[A-Za-z]:\\)[^\s,;)"'`]*/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g;

/** Strip secrets, paths and control characters from text. `changed` says whether anything was taken out. */
export function scrub(text: string): { text: string; changed: boolean } {
  const base = text.replace(CONTROL, "");
  const out = base.replace(SECRET, "<removed>").replace(PATH, "<path>");
  return { text: out, changed: out !== base };
}

export function scheduleText(s: Schedule): string | null {
  switch (s.kind) {
    case "every": return s.minutes % 60 === 0 ? `every ${s.minutes / 60}h` : `every ${s.minutes}m`;
    case "daily": return `daily ${s.time}${s.days.length ? ` ${s.days.map((d) => DAYS[d]).join(",")}` : ""}`;
    case "event": return `on ${s.name}`;
    case "once": return null;
  }
}

export function parseSchedule(t: string): Schedule | null {
  const s = t.trim().toLowerCase();
  let m = /^every (\d{1,4})(m|h)$/.exec(s);
  if (m) { const n = Number(m[1]) * (m[2] === "h" ? 60 : 1); return n >= 5 && n <= 7 * 24 * 60 ? { kind: "every", minutes: n } : null; }
  m = /^daily ([01]\d|2[0-3]):([0-5]\d)(?: (.+))?$/.exec(s);
  if (m) {
    const days = new Set<number>();
    for (const part of (m[3] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
      const r = /^([a-z]{3})-([a-z]{3})$/.exec(part);
      if (r) { const a = DAYS.indexOf(r[1]!), b = DAYS.indexOf(r[2]!); if (a < 0 || b < 0) return null; for (let d = a; ; d = (d + 1) % 7) { days.add(d); if (d === b) break; } }
      else { const i = DAYS.indexOf(part); if (i < 0) return null; days.add(i); }
    }
    return { kind: "daily", time: `${m[1]}:${m[2]}`, days: [...days].sort((x, y) => x - y) };
  }
  m = /^on ([a-z.]+)$/.exec(s);
  if (m && EVENTS.includes(m[1]!)) return { kind: "event", name: m[1] as "session.done" };
  return null;
}

export interface Parsed { pack: TeamPack; hash: string; warnings: string[] }

export function parseTeam(text: string): Result<Parsed> | { ok: false; why: string } {
  if (Buffer.byteLength(text) > MAX_TEAM_BYTES) return { ok: false, why: "that file is too large to be a Crew team" };
  const lines = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "").split("\n");
  if (lines[0]?.trim() !== "---") return { ok: false, why: "that is not a Crew team file (it should start with ---)" };
  const end = lines.indexOf("---", 1);
  if (end < 0) return { ok: false, why: "that is not a Crew team file (the front matter never closes)" };
  const warnings: string[] = [];
  const fm: Record<string, string> = {};
  for (const l of lines.slice(1, end)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(l);
    if (m) fm[m[1]!] = m[2]!.trim().replace(/^["'](.*)["']$/, "$1");
  }
  if (fm.format !== "belay-team") return { ok: false, why: "that is not a Crew team file" };
  if (fm.v !== "1") return { ok: false, why: "that team file is from a newer Belay" };

  const clean = (s: string, who: string): string => {
    const r = scrub(s);
    if (r.changed) warnings.push(`${who}: a secret or a path was taken out of the text`);
    return r.text;
  };

  const buddies: unknown[] = [];
  let cur: { name: string; fields: Record<string, string>; about: string[]; routines: { schedule: Schedule; goal: string }[]; inRoutines: boolean } | null = null;
  const flush = () => {
    if (!cur) return;
    const f = cur.fields, who = cur.name;
    for (const k of Object.keys(f)) if (!FIELDS.includes(k)) warnings.push(`${who}: "${k}" is not shared in a team file, so it was dropped`);
    if (f.autonomy && f.autonomy.trim().toLowerCase() !== "ask") warnings.push(`${who}: autonomy "${clean(f.autonomy, who).slice(0, 20)}" ignored, it starts at ask`);
    if (f.tiers) warnings.push(`${who}: tiers ignored, it starts with observe only`);
    const about = cur.about.join(" ").replace(/\s+/g, " ").trim();
    buddies.push({
      name: clean(who, who).trim(),
      sprite: (SPRITES as readonly string[]).includes(f.sprite ?? "") ? f.sprite : (warnings.push(`${who}: no such character "${clean(f.sprite ?? "", who).slice(0, 20)}", using ${SPRITES[0]}`), SPRITES[0]),
      job: clean(f.job ?? "", who),
      ...(f.provider ? { provider: f.provider.toLowerCase() } : {}),
      ...(about ? { about: clean(about, who) } : {}),
      routines: cur.routines.map((r) => ({ schedule: r.schedule, goal: clean(r.goal, who) })),
    });
    cur = null;
  };
  for (const raw of lines.slice(end + 1)) {
    const line = raw.replace(CONTROL, "");
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2 && !line.startsWith("###")) { flush(); cur = { name: h2[1]!, fields: {}, about: [], routines: [], inRoutines: false }; continue; }
    if (!cur) continue;
    if (/^###\s+routines\s*$/i.test(line)) { cur.inRoutines = true; continue; }
    if (/^#{1,6}\s/.test(line)) { cur.inRoutines = false; continue; }
    if (!line.trim()) continue;
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (cur.inRoutines) {
      if (!bullet) continue;
      const m = /^(.+?):\s+(.+)$/.exec(bullet[1]!);
      const sched = m ? parseSchedule(m[1]!) : null;
      if (!m || !sched) { warnings.push(`${cur.name}: routine "${bullet[1]!.slice(0, 60)}" was skipped, it needs a schedule like "daily 08:30 mon-fri: goal"`); continue; }
      cur.routines.push({ schedule: sched, goal: m[2]!.trim() });
      continue;
    }
    const kv = bullet ? /^([A-Za-z][\w-]*):\s*(.*)$/.exec(bullet[1]!) : null;
    if (kv) cur.fields[kv[1]!] = kv[2]!.trim(); else cur.about.push(line.trim());
  }
  flush();

  const r = TeamPack.safeParse({ format: fm.format, v: 1, name: scrub(fm.name ?? "").text, description: scrub(fm.description ?? "").text, buddies });
  if (!r.success) {
    const i = r.error.issues[0]!;
    const at = i.path.length ? i.path.map((p) => (typeof p === "number" ? `#${p + 1}` : p)).join(" ") : "file";
    return { ok: false, why: `that is not a valid Crew team file: ${at}: ${i.message}`.slice(0, 300) };
  }
  const hash = createHash("sha256").update(JSON.stringify(r.data)).digest("hex");
  return { ok: true, value: { pack: r.data, hash, warnings } };
}

export interface Preview { buddies: { name: string; willBeNamed: string; sprite: string; job: string; provider: string | null; routines: string[]; about: boolean }[]; diff: string[] }

/** What installing would do, as a list of additions. `taken` says whether a buddy name is already used. */
export function previewTeam(pack: TeamPack, taken: (n: string) => boolean): Preview {
  const used = new Set<string>();
  const free = (n: string) => taken(n) || used.has(slug(n));
  const buddies: Preview["buddies"] = [];
  const diff: string[] = [];
  for (const b of pack.buddies) {
    const name = freeName(b.name, free);
    used.add(slug(name));
    const routines = b.routines.map((r) => `${scheduleText(r.schedule)}: ${r.goal}`);
    buddies.push({ name: b.name, willBeNamed: name, sprite: b.sprite, job: b.job, provider: b.provider ?? null, routines, about: !!b.about });
    diff.push(`+ buddy ${name} (${b.sprite}): ${b.job || "no job yet"}${name !== b.name ? `  [renamed from ${b.name}, that name is taken]` : ""}${b.provider ? `  [provider hint: ${b.provider}, not applied]` : ""}`);
    if (b.about) diff.push(`+ note for ${name}: waits as a suggestion you accept`);
    for (const r of routines) diff.push(`+ routine for ${name}: ${r}`);
  }
  return { buddies, diff };
}

export interface InstallDeps {
  taken(name: string): boolean;
  createBuddy(spec: { name: string; sprite: string; job: string }): Result<{ id: string; name: string }>;
  addRoutine(buddy: string, goal: string, schedule: Schedule): Result<unknown>;
  proposeNote(buddy: string, text: string): boolean;
}

export function installTeam(pack: TeamPack, d: InstallDeps): { buddies: number; routines: number; notes: number; skipped: string[] } {
  const used = new Set<string>();
  const out = { buddies: 0, routines: 0, notes: 0, skipped: [] as string[] };
  for (const b of pack.buddies) {
    const name = freeName(b.name, (n) => d.taken(n) || used.has(slug(n)));
    const made = d.createBuddy({ name, sprite: b.sprite, job: b.job });
    if (!made.ok) { out.skipped.push(`${b.name}: ${made.why}`); continue; }
    used.add(slug(name));
    out.buddies++;
    if (b.about && d.proposeNote(made.value.id, b.about)) out.notes++;
    for (const r of b.routines) {
      const x = d.addRoutine(made.value.id, r.goal, r.schedule);
      if (x.ok) out.routines++; else out.skipped.push(`${made.value.name}: routine "${r.goal.slice(0, 40)}": ${x.why}`);
    }
  }
  return out;
}

export interface ExportBuddy { name: string; sprite: string; job: string; engine: string; routines: { schedule: Schedule; goal: string }[] }

/** The team as Markdown. Only the shared fields; paths and secrets are stripped from every line; one-off routines are not shared. */
export function buildTeam(name: string, buddies: ExportBuddy[]): string {
  const one = (s: string) => scrub(s).text.replace(/\s+/g, " ").trim();
  const out = ["---", "format: belay-team", "v: 1", `name: ${one(name)}`, "---", "", `# ${one(name)}`, ""];
  for (const b of buddies) {
    out.push(`## ${one(b.name)}`, `- sprite: ${b.sprite}`, `- job: ${one(b.job)}`);
    if (b.engine !== "rules" && b.engine !== "fake") out.push(`- provider: ${b.engine}`);
    const rs = b.routines.map((r) => [scheduleText(r.schedule), r.goal] as const).filter((r): r is [string, string] => !!r[0]);
    if (rs.length) { out.push("", "### Routines"); for (const [s, g] of rs) out.push(`- ${s}: ${one(g)}`); }
    out.push("");
  }
  return out.join("\n");
}
