// The crew roster (docs/buddies.md §2a; ADR 0027: no limit on how many, and a character may repeat under a new name). Buddies are never made on their own: you make one, or a buddy you already have
// makes one, and either way it is shown. Rules here are the whole policy, so the tests can pin them.
import { readJson, writeJson } from "../persist/jsonfile";
import { dirname, isAbsolute } from "node:path";
import { hasDotDot } from "../platform/pathutil";
import { AgentId, Buddy as BuddySchema, JOB_DESCRIPTION_MAX } from "@belay/protocol";
import type { Autonomy, Buddy, BuddySpec, Tier } from "@belay/protocol";

/** A buddy may make at most this many (beepo, the front door, has no cap: ADR 0027), and a buddy made by a buddy may not make any: no runaway spawning. */
export const MAX_CHILDREN = 3;

const TIERS: Tier[] = ["observe", "errands", "hands", "sandbox"];
const AUTONOMY: Autonomy[] = ["ask", "edits", "full"];
/** The sprites that exist (brand/buddies/buddies.json). */
export const SPRITES = ["beepo", "sprout", "willo", "pip", "gloop", "barnaby", "fig", "poko", "crush", "fizz", "otto", "bram", "breeze", "ziggy", "toby"] as const;

export type Maker = "you" | string;
export type Result<T> = { ok: true; value: T } | { ok: false; why: string };

/** beepo is the one buddy every install has: it takes what you say and hands it to whoever should do it. */
export const BEEPO: Buddy = {
  id: "beepo", name: "beepo", sprite: "beepo", job: "routes what you ask", engine: "rules",
  tiers: ["observe"], autonomy: "ask", createdBy: "you", description: "",
};

/** The fields of a buddy you may change after it is made. `""` clears description, provider, model and folder. Reach and approval level are not here on purpose. */
export interface BuddyPatch { name?: string; job?: string; description?: string; provider?: string; model?: string; folder?: string }

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
}

/** An earlier job description: `at` is when it was replaced. */
export interface DescriptionVersion { at: string; text: string }
export const DESCRIPTION_VERSIONS_KEPT = 20;

export class Registry {
  private list: Buddy[] = [{ ...BEEPO }];
  private history: Record<string, DescriptionVersion[]> = {};
  /** `file`: where the roster is kept (0600), so buddies survive a restart. Absent: memory only (tests). `historyFile`: earlier job descriptions. */
  constructor(private file?: string, private historyFile?: string) {
    const h = historyFile ? readJson(historyFile) : null;
    if (h && h.value && typeof h.value === "object" && !Array.isArray(h.value)) {
      for (const [id, v] of Object.entries(h.value as Record<string, unknown>)) {
        if (!Array.isArray(v)) continue;
        this.history[id] = v.filter((x): x is DescriptionVersion => !!x && typeof x.at === "string" && typeof x.text === "string").slice(0, DESCRIPTION_VERSIONS_KEPT);
      }
    }
    if (!file) return;
    const saved = readJson(file);
    if (!saved || !Array.isArray(saved.value)) return;
    const seen = new Set<string>();
    const kept: Buddy[] = [];
    for (const r of saved.value) {
      const b = BuddySchema.safeParse(r);
      if (b.success && !seen.has(b.data.id)) { seen.add(b.data.id); kept.push(b.data); }
    }
    const beepo = kept.find((b) => b.id === BEEPO.id);
    // beepo is always first and always exists; what was saved of it (its description, agent, model, folder) is kept, its reach is not.
    this.list = [{ ...BEEPO, ...(beepo ? { description: beepo.description, provider: beepo.provider, model: beepo.model, folder: beepo.folder, job: beepo.job, pinned: beepo.pinned, unread: beepo.unread } : {}) }, ...kept.filter((b) => b.id !== BEEPO.id)];
  }
  private save() { if (this.file) writeJson(this.file, this.list); }
  private saveHistory() { if (this.historyFile) writeJson(this.historyFile, this.history); }
  /** Earlier job descriptions of a buddy, newest first. */
  descriptionHistory(id: string): DescriptionVersion[] { return this.get(id) ? (this.history[id] ?? []) : []; }
  /** Put an earlier job description back; the text it replaces becomes the newest version, so a restore can be undone. */
  restoreDescription(id: string, at: string): Result<Buddy> {
    if (!this.get(id)) return { ok: false, why: `${id} is not on your crew` };
    const v = (this.history[id] ?? []).find((x) => x.at === at);
    if (!v) return { ok: false, why: "that version is no longer kept" };
    const r = this.update(id, { description: v.text });
    // The version is live again, so it leaves the list (what it replaced is now the newest entry).
    if (r.ok) { this.history[id] = (this.history[id] ?? []).filter((x) => x.text !== v.text); this.saveHistory(); }
    return r;
  }
  get buddies(): readonly Buddy[] { return this.list; }
  get(id: string): Buddy | undefined { return this.list.find((b) => b.id === id); }
  children(of: string): Buddy[] { return this.list.filter((b) => b.createdBy === of); }

  create(by: Maker, spec: BuddySpec): Result<Buddy> {
    const maker = by === "you" ? null : this.get(by);
    if (by !== "you" && !maker) return { ok: false, why: `${by} is not on your crew` };
    if (maker) {
      if (maker.createdBy !== "you") return { ok: false, why: `${maker.name} was made by a Crew buddy, so it can't make more` };
      if (maker.id !== BEEPO.id && this.children(maker.id).length >= MAX_CHILDREN) return { ok: false, why: `${maker.name} has already made ${MAX_CHILDREN}` };
    }
    const id = slug(spec.name);
    if (id.length < 2) return { ok: false, why: "give the Crew buddy a name" };
    // A conversation is keyed by a workspace's id ("ws-…") or a buddy's id: the two must never meet.
    if (id.startsWith("ws-")) return { ok: false, why: "a name can't start with ws-" };
    if (id === "about-me") return { ok: false, why: "that name is kept for the notes every Crew buddy shares" };
    if (this.get(id)) return { ok: false, why: `there is already a Crew buddy called ${id}` };
    if (!SPRITES.includes(spec.sprite as (typeof SPRITES)[number])) return { ok: false, why: `no character called ${spec.sprite}` };

    // A buddy can only hand on what it has: never more reach, never more freedom than its maker.
    const extra = checkExtras(spec);
    if (!extra.ok) return extra;
    const wantTiers = spec.tiers ?? ["observe"];
    const wantAuto = spec.autonomy ?? "ask";
    if (maker) {
      const over = wantTiers.filter((t) => !maker.tiers.includes(t));
      if (over.length) return { ok: false, why: `${maker.name} can't give ${over.join(", ")}: it doesn't have it` };
      if (AUTONOMY.indexOf(wantAuto) > AUTONOMY.indexOf(maker.autonomy)) return { ok: false, why: `${maker.name} can't give more freedom than it has` };
    }
    // Reach is ordered: a tier you can't picture below another is not a reason to mix them up, so keep catalogue order.
    const tiers = TIERS.filter((t) => wantTiers.includes(t));
    const buddy: Buddy = {
      id, name: spec.name.trim(), sprite: spec.sprite, job: spec.job.trim(), engine: "rules",
      tiers, autonomy: wantAuto, createdBy: by,
      description: (spec.description ?? "").trim(),
      ...(spec.provider ? { provider: spec.provider } : {}), ...(spec.model?.trim() ? { model: spec.model.trim() } : {}), ...(spec.folder?.trim() ? { folder: spec.folder.trim() } : {}),
    };
    this.list.push(buddy);
    this.save();
    return { ok: true, value: buddy };
  }

  /** Only you change a buddy's freedom, and a buddy made by another can never have more than its maker. */
  setAutonomy(id: string, autonomy: Autonomy): Result<Buddy> {
    const b = this.get(id);
    if (!b) return { ok: false, why: `${id} is not on your crew` };
    const maker = b.createdBy === "you" ? null : this.get(b.createdBy);
    if (maker && AUTONOMY.indexOf(autonomy) > AUTONOMY.indexOf(maker.autonomy)) return { ok: false, why: `${maker.name} can't give more freedom than it has` };
    b.autonomy = autonomy;
    // Whatever this buddy made may not keep more freedom than it now has.
    for (const c of this.children(id)) if (AUTONOMY.indexOf(c.autonomy) > AUTONOMY.indexOf(autonomy)) c.autonomy = autonomy;
    this.save();
    return { ok: true, value: b };
  }

  /** Change what a buddy is told and where it runs. Only you (the shell) may; a buddy cannot rewrite another's job. */
  update(id: string, patch: BuddyPatch): Result<Buddy> {
    const cur = this.get(id);
    if (!cur) return { ok: false, why: `${id} is not on your crew` };
    const extra = checkExtras(patch);
    if (!extra.ok) return extra;
    if (patch.job !== undefined && patch.job.length > 80) return { ok: false, why: "the one-line job is at most 80 characters" };
    const next: Buddy = { ...cur };
    if (patch.name !== undefined) {
      // The id stays (chats, notes, routines and tasks hang off it); only the name people see changes, under the same rules as making one.
      const name = patch.name.trim();
      if (id === BEEPO.id) return { ok: false, why: "beepo keeps its name: it is how you reach the rest" };
      if (!name) return { ok: false, why: "give the Crew buddy a name" };
      if (name.length > 24) return { ok: false, why: "a name is at most 24 characters" };
      const wanted = slug(name);
      if (wanted.length < 2) return { ok: false, why: "give the Crew buddy a name" };
      if (wanted.startsWith("ws-")) return { ok: false, why: "a name can't start with ws-" };
      if (wanted === "about-me") return { ok: false, why: "that name is kept for the notes every Crew buddy shares" };
      if (this.list.some((b) => b.id !== id && (b.id === wanted || b.name.toLowerCase() === name.toLowerCase()))) return { ok: false, why: `there is already a Crew buddy called ${name}` };
      next.name = name;
    }
    if (patch.job !== undefined) next.job = patch.job.trim();
    if (patch.description !== undefined) {
      next.description = patch.description.trim();
      // The text being replaced is kept (not blanks, not an unchanged save), newest first, 20 at most.
      if (cur.description.trim() && next.description !== cur.description) {
        const kept = (this.history[id] ?? []).filter((v) => v.text !== cur.description);
        let at = new Date().toISOString();
        while (kept.some((v) => v.at === at)) at = new Date(Date.parse(at) + 1).toISOString();
        this.history[id] = [{ at, text: cur.description }, ...kept].slice(0, DESCRIPTION_VERSIONS_KEPT);
        this.saveHistory();
      }
    }
    for (const k of ["provider", "model", "folder"] as const) {
      if (patch[k] === undefined) continue;
      const v = patch[k]!.trim();
      if (v) (next as Record<string, unknown>)[k] = v; else delete (next as Record<string, unknown>)[k];
    }
    this.list = this.list.map((b) => (b.id === id ? next : b));
    this.save();
    return { ok: true, value: next };
  }

  /** Pin, mark unread or hide: marks you set on your own list. false clears the mark (the field is dropped, so the file stays small). beepo is the front door and is never hidden. */
  mark(id: string, m: { pinned?: boolean; unread?: boolean; hidden?: boolean }): Result<Buddy> {
    const cur = this.get(id);
    if (!cur) return { ok: false, why: `${id} is not on your crew` };
    if (m.hidden && id === BEEPO.id) return { ok: false, why: "beepo stays in the list: it is how you reach the rest" };
    const next: Buddy = { ...cur };
    for (const k of ["pinned", "unread", "hidden"] as const) {
      if (m[k] === undefined) continue;
      if (m[k]) next[k] = true; else delete next[k];
    }
    this.list = this.list.map((b) => (b.id === id ? next : b));
    this.save();
    return { ok: true, value: next };
  }

  /** A copy under "<name> copy" (then "copy 2", ...): the same job, reach, freedom, agent and folder. Made by you, so it counts against nobody's helper limit; chats, notes and routines stay behind. */
  duplicate(id: string): Result<Buddy> {
    const src = this.get(id);
    if (!src) return { ok: false, why: `${id} is not on your crew` };
    if (id === BEEPO.id) return { ok: false, why: "beepo is the one front door: there is only one" };
    let name = "";
    for (let n = 1; n < 100; n++) {
      const tail = n === 1 ? " copy" : ` copy ${n}`;
      const cand = `${src.name.slice(0, 24 - tail.length).trimEnd()}${tail}`;
      if (!this.list.some((b) => b.id === slug(cand) || b.name.toLowerCase() === cand.toLowerCase())) { name = cand; break; }
    }
    if (!name) return { ok: false, why: "too many copies of that Crew buddy already" };
    const copy: Buddy = {
      id: slug(name), name, sprite: src.sprite, job: src.job, engine: src.engine, tiers: [...src.tiers], autonomy: src.autonomy, createdBy: "you", description: src.description,
      ...(src.provider ? { provider: src.provider } : {}), ...(src.model ? { model: src.model } : {}), ...(src.folder ? { folder: src.folder } : {}),
    };
    this.list.push(copy);
    this.save();
    return { ok: true, value: copy };
  }

  /** You can remove any buddy but beepo. A buddy can remove only ones it made. Whatever a buddy made goes with it. */
  remove(by: Maker, id: string): Result<string[]> {
    const target = this.get(id);
    if (!target) return { ok: false, why: `${id} is not on your crew` };
    if (id === "beepo") return { ok: false, why: "beepo stays: it is how you reach the rest" };
    if (by !== "you" && target.createdBy !== by) return { ok: false, why: `${by} can only remove Crew buddies it made` };
    const gone = [id, ...this.children(id).map((b) => b.id)];
    this.list = this.list.filter((b) => !gone.includes(b.id));
    for (const g of gone) delete this.history[g];
    this.saveHistory();
    this.save();
    return { ok: true, value: gone };
  }
}

/** The checks shared by making a buddy and changing one: the job description's size, a real agent id, an absolute folder. */
function checkExtras(x: { description?: string; provider?: string; model?: string; folder?: string }): Result<null> {
  if (x.description !== undefined && x.description.length > JOB_DESCRIPTION_MAX) return { ok: false, why: `the job description is at most ${JOB_DESCRIPTION_MAX} characters` };
  if (x.provider && !AgentId.safeParse(x.provider).success) return { ok: false, why: `${x.provider} is not an agent Belay knows` };
  if (x.model !== undefined && x.model.length > 200) return { ok: false, why: "that model name is too long" };
  const f = x.folder?.trim();
  if (f && (!isAbsolute(f) || hasDotDot(f))) return { ok: false, why: "a folder must be a full path such as /Users/you/project" };
  return { ok: true, value: null };
}
