// Notification policy (P0 item 8). Belay interrupts for four reasons only: an agent needs approval, it has a question, it finished
// with something to show, or a routine failed. This file decides whether one of those may reach you; the shell renders the answer
// (ADR 0001). Order of rules: nothing to show, "never", muted routine, one failure per routine, quiet hours and buddy mutes (a
// "tell me about" topic passes both), then silence while you are looking at the asking workspace.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { NotifySettings, type NotifyKind, type NotifyLink, type NotifyShow, type QuietRange } from "@belay/protocol";

export interface Candidate {
  kind: NotifyKind;
  title: string;
  body: string;
  /** For "finished": what the work produced. Empty or missing means there is nothing to show, so nothing is sent. */
  result?: string | null;
  buddy?: string | null;
  link: NotifyLink;
  /** Set when a routine (automation) is the source. */
  routineId?: string;
  /** An approval the banner may answer in place (see `bannerAnswers`). */
  approval?: NotifyApproval;
}

export type NotifyApproval = NonNullable<NotifyShow["approval"]>;

/** Which of an approval's options the banner may offer: "Allow" (once, never a standing "always" rule or a chat-wide allow) and the deny. Null when there is no deny to offer. */
export function bannerAnswers(options: { id: string; label: string; allow: boolean }[]): { allowOptionId: string | null; denyOptionId: string } | null {
  const deny = options.find((o) => !o.allow);
  if (!deny) return null;
  const once = options.find((o) => o.allow && !/always|chat|session|rule/i.test(`${o.id} ${o.label}`));
  return { allowOptionId: once?.id ?? null, denyOptionId: deny.id };
}

export interface Focus { appFocused: boolean; workspaceId: string | null }

export type Why = "empty" | "never" | "routine-muted" | "repeat-failure" | "quiet-hours" | "buddy-muted" | "focused";
export type Decision = { show: true; notice: NotifyShow } | { show: false; why: Why };

const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Is `at` inside the quiet hours? Overnight ranges belong to the day they start on. */
export function inQuietHours(q: NotifySettings["quiet"], at: Date): boolean {
  if (!q.enabled) return false;
  const rangeOf = (day: number): QuietRange | null => (String(day) in q.days ? q.days[String(day)]! : q.range);
  const t = at.getHours() * 60 + at.getMinutes();
  const today = rangeOf(at.getDay());
  if (today) {
    const s = mins(today.start), e = mins(today.end);
    if (s !== e && (s < e ? t >= s && t < e : t >= s)) return true;
  }
  const yesterday = rangeOf((at.getDay() + 6) % 7);
  if (yesterday) {
    const s = mins(yesterday.start), e = mins(yesterday.end);
    if (s > e && t < e) return true;
  }
  return false;
}

const has = (list: string[], text: string) => { const low = text.toLowerCase(); return list.some((w) => w.trim() !== "" && low.includes(w.toLowerCase())); };

export class NotifyPolicy {
  private s: NotifySettings = NotifySettings.parse({});
  /** Routines whose failure was already announced; cleared when one of their runs works. */
  private failing = new Set<string>();
  private focus: Focus = { appFocused: false, workspaceId: null };
  private n = 0;

  constructor(private file: string | null, private now: () => Date = () => new Date()) { this.load(); }

  get settings(): NotifySettings { return this.s; }
  private owner: unknown = null;
  /** `owner` is the connection that reported it, so a shell that goes away can take its "I am in front" with it. */
  setFocus(f: Focus, owner: unknown = null) { this.focus = f; this.owner = owner; }
  /** A shell has reported that Belay is not the front app. False when no shell has said anything (pollers then stay at their front pace). */
  get appBackground(): boolean { return this.owner !== null && !this.focus.appFocused; }
  dropFocus(owner: unknown) { if (this.owner === owner) this.focus = { appFocused: false, workspaceId: null }; }

  private load() {
    if (!this.file) return;
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8"));
      const p = NotifySettings.safeParse(j?.settings);
      if (p.success) this.s = p.data;
      if (Array.isArray(j?.failing)) this.failing = new Set(j.failing.filter((x: unknown): x is string => typeof x === "string"));
    } catch { /* defaults */ }
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, settings: this.s, failing: [...this.failing] }), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* settings stay in memory */ }
  }

  set(input: unknown): boolean {
    const p = NotifySettings.safeParse(input);
    if (!p.success) return false;
    this.s = p.data;
    this.save();
    return true;
  }

  private add(list: "tell" | "never", text: string) {
    const t = text.trim();
    if (!t || this.s[list].some((x) => x.toLowerCase() === t.toLowerCase())) return;
    this.s = { ...this.s, [list]: [...this.s[list], t].slice(-100) };
    this.save();
  }
  never(text: string) { this.add("never", text); }
  tell(text: string) { this.add("tell", text); }

  /** "Stop sending me these" on a routine's message. The caller pauses the routine. */
  muteRoutine(id: string) {
    if (!this.s.mutedRoutines.includes(id)) { this.s = { ...this.s, mutedRoutines: [...this.s.mutedRoutines, id] }; this.save(); }
  }

  /** A routine was deleted: its failure mark and its mute go with it, so neither grows forever. */
  forgetRoutine(id: string) {
    const was = this.failing.delete(id);
    const muted = this.s.mutedRoutines.includes(id);
    if (muted) this.s = { ...this.s, mutedRoutines: this.s.mutedRoutines.filter((x) => x !== id) };
    if (was || muted) this.save();
  }

  /** Drop every failure mark and mute for a routine or automation that no longer exists (it went away some way `forgetRoutine` did not see). */
  prune(live: ReadonlySet<string>) {
    const dead = [...this.failing].filter((id) => !live.has(id));
    const mutedDead = this.s.mutedRoutines.filter((id) => !live.has(id));
    if (!dead.length && !mutedDead.length) return;
    for (const id of dead) this.failing.delete(id);
    if (mutedDead.length) this.s = { ...this.s, mutedRoutines: this.s.mutedRoutines.filter((id) => live.has(id)) };
    this.save();
  }

  /** A routine's run worked: a later failure may be announced again. */
  routineOk(id: string) { if (this.failing.delete(id)) this.save(); }

  decide(c: Candidate): Decision {
    const s = this.s;
    if (c.kind === "finished" && !(c.result ?? "").trim()) { if (c.routineId) this.routineOk(c.routineId); return { show: false, why: "empty" }; }
    if (c.kind === "finished" && c.routineId) this.routineOk(c.routineId);
    const text = `${c.title} ${c.body}`;
    if (has(s.never, text)) return { show: false, why: "never" };
    if (c.routineId && s.mutedRoutines.includes(c.routineId)) return { show: false, why: "routine-muted" };
    if (c.kind === "failed" && c.routineId) {
      if (this.failing.has(c.routineId)) return { show: false, why: "repeat-failure" };
    }
    const told = has(s.tell, text);
    if (!told) {
      if (inQuietHours(s.quiet, this.now())) return { show: false, why: "quiet-hours" };
      if (c.buddy && s.mutedBuddies.includes(c.buddy)) return { show: false, why: "buddy-muted" };
    }
    if (s.silenceWhenFocused && this.focus.appFocused && (!c.link.workspaceId || this.focus.workspaceId === c.link.workspaceId)) return { show: false, why: "focused" };
    // Only a notice that goes out uses up the one failure notice.
    if (c.kind === "failed" && c.routineId) { this.failing.add(c.routineId); this.save(); }
    return { show: true, notice: { id: `n-${this.now().getTime().toString(36)}-${++this.n}`, kind: c.kind, title: c.title.slice(0, 200), body: c.body.slice(0, 400), link: c.link, ...(c.routineId ? { routineId: c.routineId } : {}), ...(c.approval ? { approval: c.approval } : {}), ...(!c.routineId && c.link.workspaceId && c.kind !== "approval" ? { reply: true } : {}) } };
  }
}
