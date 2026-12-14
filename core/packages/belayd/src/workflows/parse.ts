// Reads a workflow file (JSON, or the small Markdown form in ADR 0048) into one validated definition. Pure: no files, no clock.
import { WorkflowDef, type WorkflowStep } from "@belay/protocol";

export type Parsed = { ok: true; def: WorkflowDef } | { ok: false; why: string };
const no = (why: string): Parsed => ({ ok: false, why });
const LEVELS = new Set(["ask", "edits", "full"]);

/** `## buddy beepo as research`, `## approval as ship`, `## if research contains PASS else skip 2`, `## parallel as fan`, and `### buddy ...` inside a parallel. */
export function parseMarkdown(text: string): Parsed {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let name = "";
  type Blk = { head: string; depth: number; body: string[] };
  const blocks: Blk[] = [];
  for (const line of lines) {
    const t = line.match(/^# +(.+?)\s*$/);
    const h = line.match(/^(#{2,3}) +(.+?)\s*$/);
    if (t && !name && !blocks.length) name = t[1]!;
    else if (h) blocks.push({ head: h[2]!, depth: h[1]!.length, body: [] });
    else if (blocks.length) blocks[blocks.length - 1]!.body.push(line);
  }
  if (!name) return no("the file needs a title line: # Name of the workflow");
  let auto = 0;
  const idOf = (rest: string): { rest: string; id: string } => {
    const m = rest.match(/^(.*?)(?:\s+|^)as\s+([a-z][a-z0-9-]{0,23})\s*$/);
    return m ? { rest: m[1]!, id: m[2]! } : { rest, id: `s${++auto}` };
  };
  const bodyText = (b: Blk) => b.body.join("\n").trim();
  const buddyOf = (b: Blk): WorkflowStep | string => {
    const m = idOf(b.head.replace(/^buddy\s+/, ""));
    const lns = bodyText(b).split("\n");
    let level: string | undefined; let optional = false;
    while (lns.length) {
      const f = lns[0]!.match(/^(level|optional):\s*(\S+)\s*$/i);
      if (!f) break;
      if (f[1]!.toLowerCase() === "level") { level = f[2]!.toLowerCase(); if (!LEVELS.has(level)) return `level must be ask, edits or full (got ${level})`; } else optional = f[2]!.toLowerCase() === "true";
      lns.shift();
    }
    return { id: m.id, type: "buddy", buddy: m.rest.trim(), prompt: lns.join("\n").trim(), ...(level ? { level: level as "ask" } : {}), optional } as WorkflowStep;
  };
  const steps: unknown[] = [];
  let parallel: { id: string; type: "parallel"; steps: unknown[] } | null = null;
  for (const b of blocks) {
    const word = b.head.split(/\s+/)[0]!.toLowerCase();
    if (b.depth === 3) {
      if (!parallel) return no(`"### ${b.head}" is only allowed inside a "## parallel" step`);
      if (word !== "buddy") return no("a parallel step holds only buddy steps");
      const s = buddyOf(b);
      if (typeof s === "string") return no(s);
      parallel.steps.push(s);
      continue;
    }
    parallel = null;
    if (word === "buddy") { const s = buddyOf(b); if (typeof s === "string") return no(s); steps.push(s); }
    else if (word === "approval") {
      const m = idOf(b.head.replace(/^approval\s*/, ""));
      const [first, ...rest] = bodyText(b).split("\n");
      const title = (m.rest.trim() || first || "").trim();
      const detail = (m.rest.trim() ? bodyText(b) : rest.join("\n").trim()) || undefined;
      steps.push({ id: m.id, type: "approval", title, ...(detail ? { detail } : {}) });
    } else if (word === "if") {
      const m = idOf(b.head.replace(/^if\s+/, ""));
      const c = m.rest.match(/^([a-z][a-z0-9-]{0,23})\s+(contains|equals|ok|failed)(?:\s+(.*?))?(?:\s+else\s+(stop|skip)(?:\s+(\d+))?)?\s*$/);
      if (!c) return no(`cannot read "## ${b.head}". Write: ## if <step> contains|equals <text> [else stop|skip N], or: ## if <step> ok|failed`);
      steps.push({ id: m.id, type: "condition", step: c[1], test: c[2], ...(c[3] ? { value: c[3] } : {}), ...(c[4] ? { otherwise: c[4] } : {}), ...(c[5] ? { skip: Number(c[5]) } : {}) });
    } else if (word === "parallel") {
      const m = idOf(b.head.replace(/^parallel\s*/, ""));
      parallel = { id: m.id, type: "parallel", steps: [] };
      steps.push(parallel);
    } else return no(`unknown step "## ${b.head}": use buddy, approval, if or parallel`);
  }
  return check({ name, steps });
}

export function parseJson(text: string): Parsed {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return no(`not valid JSON: ${(e as Error).message}`); }
  return check(raw);
}

/** The schema, then the rules a schema cannot say: unique ids, conditions and `{{refs}}` that point backwards. */
function check(raw: unknown): Parsed {
  const r = WorkflowDef.safeParse(raw);
  if (!r.success) { const i = r.error.issues[0]!; return no(`${i.path.join(".") || "workflow"}: ${i.message}`); }
  const seen = new Set<string>();
  const refs = (s: string) => [...s.matchAll(/\{\{([a-z][a-z0-9-]{0,23})\}\}/g)].map((m) => m[1]!);
  for (const s of r.data.steps) {
    const kids = s.type === "parallel" ? s.steps : [];
    // A parallel step's children start together, so none can use another's output; only earlier steps count.
    for (const k of kids) { for (const x of refs(k.prompt)) if (!seen.has(x)) return no(`step ${k.id} uses {{${x}}}, which is not an earlier step`); }
    if (s.type === "buddy") for (const x of refs(s.prompt)) if (!seen.has(x)) return no(`step ${s.id} uses {{${x}}}, which is not an earlier step`);
    if (s.type === "condition" && !seen.has(s.step)) return no(`step ${s.id} looks at "${s.step}", which is not an earlier step`);
    if (s.type === "condition" && (s.test === "contains" || s.test === "equals") && !s.value) return no(`step ${s.id}: "${s.test}" needs a value`);
    for (const id of [s.id, ...kids.map((k) => k.id)]) { if (seen.has(id)) return no(`two steps are called "${id}"`); seen.add(id); }
  }
  return { ok: true, def: r.data };
}

export function parseWorkflow(text: string, format: "json" | "markdown"): Parsed {
  return format === "json" ? parseJson(text) : parseMarkdown(text);
}
