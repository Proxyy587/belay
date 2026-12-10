// Model routing by kind of task. The kind is decided by plain rules you can read below (no model call, no network), in this order:
// private, code, research, reasoning, quick. The policy then names an agent and model for each kind. It only applies when switched on,
// only to a message sent without a model picked by hand, and never moves a chat that already has a conversation to a different agent
// (the new agent would not remember it).
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { RoutePolicy, TASK_KINDS, type RouteChoice, type RoutePreview, type TaskKind } from "@belay/protocol";

const PRIVATE = /\b(private|confidential|secret|offline|locally|local only|don'?t (send|upload|share)|do not (send|upload|share)|nda|password|passport|medical|salary)\b/i;
const CODE_WORDS = /\b(bug|fix|refactor|function|method|class|compile|build|lint|typecheck|test|tests|stack ?trace|exception|repo|commit|branch|merge|pull request|pr|endpoint|api|regex|sql|query|script|deploy|dockerfile|npm|bun|pip|cargo|swift|typescript|python|rust|css|html|react)\b/i;
const CODE_FILE = /\b[\w./-]+\.(ts|tsx|js|jsx|py|rs|go|swift|java|kt|rb|c|cpp|h|css|html|json|yaml|yml|toml|sh|sql|md)\b/i;
const RESEARCH = /\b(research|compare|comparison|look up|find out|sources?|latest|news|summari[sz]e|report|survey|competitors?|market|alternatives?|pros and cons|literature)\b/i;
const REASONING = /\b(plan|architect(ure)?|design|strategy|trade-?offs?|prove|derive|root cause|think through|step by step|analy[sz]e|optimi[sz]e|why does|why is|should we)\b/i;

export const KIND_LABEL: Record<TaskKind, string> = { code: "Code", research: "Research", quick: "Quick", reasoning: "Hard thinking", private: "Private" };

export const DEFAULT_POLICY: RoutePolicy = { enabled: false, rules: { code: null, research: null, quick: null, reasoning: null, private: null } };

/** Which kind of task a message is, and why. Pure and deterministic. */
export function classify(text: string): { kind: TaskKind; why: string } {
  const t = text.trim();
  if (PRIVATE.test(t)) return { kind: "private", why: `it mentions something private ("${PRIVATE.exec(t)![0].toLowerCase()}")` };
  if (t.includes("```")) return { kind: "code", why: "it has a code block" };
  if (CODE_FILE.test(t)) return { kind: "code", why: `it names a file (${CODE_FILE.exec(t)![0]})` };
  if (CODE_WORDS.test(t)) return { kind: "code", why: `it is about code ("${CODE_WORDS.exec(t)![0].toLowerCase()}")` };
  if (RESEARCH.test(t)) return { kind: "research", why: `it asks for research ("${RESEARCH.exec(t)![0].toLowerCase()}")` };
  if (REASONING.test(t) || t.length > 700) return { kind: "reasoning", why: t.length > 700 ? "it is a long brief" : `it asks for deep thinking ("${REASONING.exec(t)![0].toLowerCase()}")` };
  return { kind: "quick", why: "it is short and plain" };
}

export class Router {
  private policy: RoutePolicy = structuredClone(DEFAULT_POLICY);

  constructor(private file?: string) {
    if (file && existsSync(file)) {
      try {
        const p = RoutePolicy.safeParse(JSON.parse(readFileSync(file, "utf8")));
        if (p.success) this.policy = this.whole(p.data);
      } catch { /* an unreadable policy is the default one */ }
    }
  }

  get(): RoutePolicy { return structuredClone(this.policy); }

  /** The model for small chores (titles, commit text), or null: the thread's own. Independent of whether routing is on. */
  chore(): RouteChoice | null { return this.policy.chore ?? null; }

  set(p: RoutePolicy) {
    // A policy sent without `chore` (an older shell) leaves the stored chore model alone.
    this.policy = this.whole(p.chore === undefined ? { ...p, chore: this.policy.chore ?? null } : p);
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      writeFileSync(tmp, JSON.stringify(this.policy), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* the policy stays in memory */ }
  }

  /** Every kind present, so a stored file from an older version still works. */
  private whole(p: RoutePolicy): RoutePolicy {
    const rules = { ...DEFAULT_POLICY.rules } as RoutePolicy["rules"];
    for (const k of TASK_KINDS) rules[k] = p.rules[k] ?? null;
    return { enabled: p.enabled, rules, chore: p.chore ?? null };
  }

  /** What the policy says for a message. `usable` are the agents that can answer now; a choice that is not among them is ignored. */
  preview(text: string, usable?: (engine: string) => boolean): RoutePreview {
    const { kind, why } = classify(text);
    const c = this.policy.rules[kind] ?? null;
    return { kind, why, choice: c && (!usable || usable(c.engine)) ? c : null };
  }

  /**
   * The agent and model to send with. `sameChat` is true when the chat already has a conversation with `current`: then only the model may
   * change, and only when the rule names that same agent. Returns the routing note for the run, or null when nothing was changed.
   */
  apply(text: string, current: { engine: string; model?: string }, opts: { hasConversation: boolean; usable?: (engine: string) => boolean }): { engine: string; model?: string; note: string } | null {
    if (!this.policy.enabled || current.model) return null;
    const p = this.preview(text, opts.usable);
    const c: RouteChoice | null = p.choice;
    if (!c) return null;
    const label = KIND_LABEL[p.kind];
    if (c.engine === current.engine) return c.model ? { engine: c.engine, model: c.model, note: `${label}: ${c.model}` } : null;
    if (opts.hasConversation) return null;
    return { engine: c.engine, ...(c.model ? { model: c.model } : {}), note: `${label}: ${c.engine}${c.model ? " · " + c.model : ""}` };
  }
}
