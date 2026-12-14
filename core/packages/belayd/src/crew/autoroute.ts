// The auto-router (T-24): a room message that names nobody goes to the best buddy. A cheap model decides when one is ready; keywords decide
// when none is (or it fails). Either way the choice is limited to buddies at or below the approval level you set, and comes with a one-line
// reason the shell can show. Pure: the model is passed in. Naming a buddy (@name) never reaches here.
import type { Autonomy } from "@belay/protocol";

export interface Cand { buddy: string; name: string; job: string; description: string; autonomy: Autonomy }
export type Choice = { buddy: string; reason: string; by: "model" | "keywords" | "lead" };
/** Asks a cheap model. null: no model is ready, or it did not give a usable answer. */
export type Ask = (text: string, cands: Cand[]) => Promise<{ buddy: string; reason: string } | null>;

const RANK: Record<Autonomy, number> = { ask: 0, edits: 1, full: 2 };
const STOP = new Set("the a an and or to of in on for with it is be this that please can you me my your do does at as by from into then than i we they them there here what how why when who which will would should could just some any all out up".split(" "));
/** Everyday words that tell a job apart; each maps to the stem it shares with job descriptions. */
const ALIAS: Record<string, string> = {
  bug: "fix", bugs: "fix", fixes: "fix", fixing: "fix", broken: "fix", error: "fix", errors: "fix", crash: "fix",
  code: "code", coding: "code", function: "code", refactor: "code", implement: "code", script: "code", program: "code",
  test: "test", tests: "test", testing: "test", qa: "test",
  research: "research", find: "research", search: "research", look: "research", source: "research", sources: "research", docs: "research", paper: "research", web: "research", summarise: "research", summarize: "research",
  review: "review", audit: "review", check: "review",
  write: "write", writes: "write", draft: "write", edit: "write", edits: "write", email: "write", blog: "write", post: "write",
  deploy: "deploy", ship: "deploy", release: "deploy", server: "deploy", servers: "deploy", build: "deploy", builds: "deploy",
  design: "design", ui: "design", layout: "design", css: "design",
  data: "data", sql: "data", database: "data", chart: "data", numbers: "data", spreadsheet: "data",
  plan: "plan", schedule: "plan", calendar: "plan", remind: "plan", organise: "plan", organize: "plan",
};

function stems(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => ALIAS[w] ?? w.replace(/(ing|es|s)$/, ""));
}
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 160);

export async function autoRoute(text: string, all: Cand[], level: Autonomy, ask?: Ask): Promise<Choice | null> {
  const cands = all.filter((c) => RANK[c.autonomy] <= RANK[level]);
  if (!cands.length) return null;
  if (ask) {
    try {
      const a = await ask(text, cands);
      if (a && cands.some((c) => c.buddy === a.buddy)) return { buddy: a.buddy, reason: oneLine(a.reason) || "it fits best", by: "model" };
    } catch { /* a failing model is no model */ }
  }
  const want = new Set(stems(text));
  let best: { c: Cand; hits: string[] } | null = null;
  for (const c of cands) {
    const have = new Set([...stems(c.job), ...stems(c.description), ...stems(c.name)]);
    const hits = [...want].filter((w) => have.has(w));
    if (hits.length && (!best || hits.length > best.hits.length)) best = { c, hits };
  }
  if (best) return { buddy: best.c.buddy, by: "keywords", reason: oneLine(`${best.c.name}: ${best.c.job || "its job"} (matched ${best.hits.slice(0, 3).join(", ")})`) };
  const lead = cands[0]!;
  return { buddy: lead.buddy, by: "lead", reason: oneLine(`No clear match, so the lead (${lead.name}) takes it`) };
}
