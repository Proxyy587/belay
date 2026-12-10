// Tool selection per buddy (N-04): narrow the tools Belay lends one buddy's agents. Useful for small local models that cannot spare the
// context for every tool. A selector is a tool name, or a name ending in `*` for a prefix. Exclude always wins. With `only` on, only the
// Allow list is offered (an empty Allow list offers none); with it off, everything is offered except Exclude. This only ever removes
// tools: it never adds one, and never lowers an approval (ADR 0005).
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

export interface Selection { only: boolean; allow: string[]; exclude: string[] }
const NONE: Selection = { only: false, allow: [], exclude: [] };
const SELECTOR = /^[A-Za-z0-9_.:-]{1,100}\*?$|^\*$/;

export function matches(sel: string, name: string): boolean {
  return sel.endsWith("*") ? name.startsWith(sel.slice(0, -1)) : sel === name;
}
export function offered(s: Selection, name: string): boolean {
  if (s.exclude.some((x) => matches(x, name))) return false;
  return s.only ? s.allow.some((x) => matches(x, name)) : true;
}
/** Clean what the user typed: trim, drop blanks and duplicates, refuse anything that is not a plain selector. */
export function clean(list: unknown): string[] | null {
  if (!Array.isArray(list) || list.length > 200) return null;
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== "string") return null;
    const t = x.trim();
    if (!t) continue;
    if (!SELECTOR.test(t)) return null;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

export class ToolSelections {
  private by: Record<string, Selection> = {};
  constructor(private file?: string) {
    try {
      if (file && existsSync(file)) {
        const j = JSON.parse(readFileSync(file, "utf8")) as Record<string, Selection>;
        for (const [b, s] of Object.entries(j)) {
          const allow = clean(s?.allow), exclude = clean(s?.exclude);
          if (allow && exclude) this.by[b] = { only: s.only === true, allow, exclude };
        }
      }
    } catch { this.by = {}; }
  }
  get(buddy: string): Selection { return this.by[buddy] ?? NONE; }
  set(buddy: string, s: { only: boolean; allow: unknown; exclude: unknown }): Selection | null {
    const allow = clean(s.allow), exclude = clean(s.exclude);
    if (!allow || !exclude) return null;
    const sel = { only: s.only === true, allow, exclude };
    if (!sel.only && !allow.length && !exclude.length) delete this.by[buddy]; else this.by[buddy] = sel;
    this.save();
    return this.get(buddy);
  }
  forget(buddy: string) { if (this.by[buddy]) { delete this.by[buddy]; this.save(); } }
  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.by), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* not remembered: the next start offers every tool again, which is the open direction but never grants more than the reaches allow */ }
  }
}
