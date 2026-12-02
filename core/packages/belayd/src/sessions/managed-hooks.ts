// Adapted from Paradev (MIT), packages/agent-setup/src/managed-json-hooks.ts @ d58c017. See third_party/paradev/.
// Changes for Belay: pure functions over the file's TEXT (no file access here, so the installer can preview a change
// before anything is written), Belay's marker, formatting kept (indent, trailing newline), and a "nothing to change"
// answer that leaves the user's bytes alone. User entries are preserved verbatim.

/** Every command Belay writes ends with this shell comment; it is how Belay recognises its own entries. */
export const MARKER = "belay-managed-hook";

export interface HookHandler { type?: string; command?: string; [k: string]: unknown }
export interface HookDefinition { matcher?: string; hooks?: HookHandler[]; [k: string]: unknown }

export interface EventSpec { matcher?: string; async?: boolean; timeout?: number }
export interface HooksSpec {
  /** Event name to how Belay registers it. */
  events: Record<string, EventSpec>;
  /** The command for one event (must contain MARKER). */
  command(event: string): string;
}

export const isManagedCommand = (c: unknown): boolean => typeof c === "string" && c.includes(MARKER);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Strips Belay's handlers from one definition. Unchanged when it is the user's; a copy when mixed; null when nothing of the user's remains. */
export function cleanDefinition(def: HookDefinition): HookDefinition | null {
  if (!Array.isArray(def.hooks)) return def;
  const kept = def.hooks.filter((h) => !(isObj(h) && isManagedCommand(h.command)));
  if (kept.length === def.hooks.length) return def;
  return kept.length === 0 ? null : { ...def, hooks: kept };
}

function desired(spec: HooksSpec): Record<string, HookDefinition[]> {
  return Object.fromEntries(Object.entries(spec.events).map(([event, e]) => {
    const handler: HookHandler = { type: "command", command: spec.command(event) };
    if (e.async) handler.async = true;
    if (e.timeout !== undefined) handler.timeout = e.timeout;
    return [event, [{ ...(e.matcher !== undefined ? { matcher: e.matcher } : {}), hooks: [handler] }]];
  }));
}

function strip(events: Record<string, unknown>, keepManagedKeys: Set<string>) {
  for (const [name, value] of Object.entries(events)) {
    if (!Array.isArray(value)) continue;
    // Foreign junk (null, strings, ...) is kept as it is: a malformed entry never aborts the merge.
    const kept = value.flatMap((e) => (isObj(e) ? (cleanDefinition(e as HookDefinition) ? [cleanDefinition(e as HookDefinition)] : []) : [e]));
    if (kept.length === 0 && !keepManagedKeys.has(name)) delete events[name]; else events[name] = kept;
  }
}

export type Plan = { ok: true; before: string | null; after: string | null; changed: boolean } | { ok: false; why: string };

function parse(raw: string | null): { ok: true; root: Record<string, unknown> } | { ok: false; why: string } {
  if (raw === null || raw.trim() === "") return { ok: true, root: {} };
  try {
    const v = JSON.parse(raw);
    return isObj(v) ? { ok: true, root: v } : { ok: false, why: "it is not a JSON object" };
  } catch { return { ok: false, why: "it is not plain JSON (comments or a syntax error); Belay does not guess" }; }
}

/** The file's indent, so an edit does not reformat the user's file. */
function indentOf(raw: string | null): string | number {
  const m = raw?.match(/\n([ \t]+)\S/);
  return m ? (m[1]!.includes("\t") ? "\t" : m[1]!.length) : 2;
}
const dump = (root: unknown, raw: string | null) => JSON.stringify(root, null, indentOf(raw)) + (raw === null || raw.endsWith("\n") ? "\n" : "");
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The file after Belay's entries are installed (any older Belay entries replaced, yours kept). */
export function planInstall(raw: string | null, spec: HooksSpec): Plan {
  const p = parse(raw);
  if (!p.ok) return p;
  const original = JSON.parse(JSON.stringify(p.root));
  const root = p.root;
  const container = root.hooks;
  if (container !== undefined && !isObj(container)) return { ok: false, why: "its \"hooks\" is not an object" };
  const events: Record<string, unknown> = isObj(container) ? container : {};
  root.hooks = events;
  const want = desired(spec);
  strip(events, new Set(Object.keys(want)));
  for (const [name, defs] of Object.entries(want)) {
    const cur = events[name];
    if (cur !== undefined && !Array.isArray(cur)) return { ok: false, why: `its hooks.${name} is not a list` };
    events[name] = [...(Array.isArray(cur) ? cur : []), ...defs];
  }
  if (same(root, original)) return { ok: true, before: raw, after: raw, changed: false };
  return { ok: true, before: raw, after: dump(root, raw), changed: true };
}

/** The file after every Belay entry is removed and nothing else touched. A missing file stays missing. */
export function planRemove(raw: string | null, spec: HooksSpec): Plan {
  if (raw === null) return { ok: true, before: null, after: null, changed: false };
  const p = parse(raw);
  if (!p.ok) return p;
  const original = JSON.parse(JSON.stringify(p.root));
  const root = p.root;
  if (!isObj(root.hooks)) return { ok: true, before: raw, after: raw, changed: false };
  strip(root.hooks, new Set());
  if (Object.keys(root.hooks).length === 0) delete root.hooks;
  if (same(root, original)) return { ok: true, before: raw, after: raw, changed: false };
  return { ok: true, before: raw, after: dump(root, raw), changed: true };
}

export interface Inspection { installed: boolean; needsRepair: boolean; foreignEntries: number; blocked: string | null; anyManaged: boolean }

/** How the file stands: all of Belay's entries present and current, partly, or none. */
export function inspect(raw: string | null, spec: HooksSpec): Inspection {
  const p = parse(raw);
  if (!p.ok) return { installed: false, needsRepair: false, foreignEntries: 0, blocked: p.why, anyManaged: false };
  let foreign = 0, managed = 0;
  const events = isObj(p.root.hooks) ? p.root.hooks : {};
  for (const v of Object.values(events)) {
    if (!Array.isArray(v)) continue;
    for (const d of v) for (const h of isObj(d) && Array.isArray(d.hooks) ? d.hooks : []) {
      if (isObj(h) && isManagedCommand(h.command)) managed++; else foreign++;
    }
  }
  const plan = planInstall(raw, spec);
  const upToDate = plan.ok && !plan.changed;
  return { installed: upToDate, needsRepair: !upToDate && managed > 0, foreignEntries: foreign, blocked: plan.ok ? null : plan.why, anyManaged: managed > 0 };
}
