// Suggestions: a buddy that notices a goal may offer ONE next step. It is only an offer: nothing runs until you press Do it.
// Rules (docs/newbot-parity.md row 9, written in our words): one open suggestion per buddy; "Not now" rests that goal three days;
// "Don't suggest this" mutes it for good; a buddy can't nag, so at most one new suggestion per buddy per day.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Suggestion } from "@belay/protocol";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const REST_MS = 3 * 24 * 3600 * 1000;
export const DAY_MS = 24 * 3600 * 1000;

interface Saved { rests: Record<string, number>; muted: string[]; last: Record<string, number> }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export class Suggestions {
  private open = new Map<string, Suggestion>();
  private saved: Saved = { rests: {}, muted: [], last: {} };
  private n = 0;

  constructor(private file?: string, private now: () => number = () => Date.now()) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8"));
        if (raw && typeof raw === "object") this.saved = { rests: raw.rests ?? {}, muted: raw.muted ?? [], last: raw.last ?? {} };
      } catch { /* an unreadable file is an empty one */ }
    }
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.saved), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* the next change tries again */ }
  }

  list(): Suggestion[] { return [...this.open.values()]; }
  get(id: string): Suggestion | undefined { return this.open.get(id); }

  propose(buddy: string, goal: string, step: string): Result<Suggestion> {
    const g = norm(goal);
    if (!g || !step.trim()) return { ok: false, why: "a suggestion needs a goal and one next step" };
    if (this.saved.muted.includes(g)) return { ok: false, why: "you asked not to be given suggestions about this goal" };
    const rest = this.saved.rests[g];
    if (rest && rest > this.now()) return { ok: false, why: "you said not now to this goal: it rests for a few days" };
    if ([...this.open.values()].some((s) => s.buddy === buddy)) return { ok: false, why: "there is already a suggestion waiting from this Crew buddy" };
    const last = this.saved.last[buddy];
    if (last && this.now() - last < DAY_MS) return { ok: false, why: "this Crew buddy already made a suggestion today" };
    const s: Suggestion = { id: `s${this.now().toString(36)}${(++this.n).toString(36)}`, buddy, goal: goal.trim().slice(0, 120), step: step.trim().slice(0, 600), at: new Date(this.now()).toISOString() };
    this.open.set(s.id, s);
    this.saved.last[buddy] = this.now();
    this.save();
    return { ok: true, value: s };
  }

  /** Closes a suggestion. `do` hands the step back to be sent; the other two remember the choice. */
  act(id: string, action: "do" | "later" | "never"): Result<Suggestion> {
    const s = this.open.get(id);
    if (!s) return { ok: false, why: "that suggestion is gone" };
    this.open.delete(id);
    const g = norm(s.goal);
    if (action === "later") this.saved.rests[g] = this.now() + REST_MS;
    if (action === "never" && !this.saved.muted.includes(g)) this.saved.muted.push(g);
    this.save();
    return { ok: true, value: s };
  }

  forget(buddy: string) { for (const [id, s] of this.open) if (s.buddy === buddy) this.open.delete(id); delete this.saved.last[buddy]; this.save(); }
}
