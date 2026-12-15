// The context breakdown the workspace panel shows. Claude Code answers `get_context_usage` with its own categories and lists; this reads
// that answer defensively and keeps only numbers it really gave. A driver that reports less (Codex: used and window) gets a "meter"
// breakdown with no categories. Nothing is estimated (ADR 0004: no session files are read).
import type { ContextBreakdown, ContextCategory, ContextCategoryId, ContextItem } from "@belay/protocol";

type Json = Record<string, unknown>;
interface Who { id: string; engine: string; model?: string | null }

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const tok = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const str = (v: unknown, n: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const BY_NAME: Record<string, ContextCategoryId> = {
  "messages": "messages", "system tools": "systemTools", "mcp tools": "mcpTools", "system prompt": "systemPrompt", "skills": "skills",
  "memory files": "memoryFiles", "custom agents": "customAgents", "free space": "free", "autocompact buffer": "buffer",
};

const empty = (w: Who, source: ContextBreakdown["source"]): ContextBreakdown => ({
  id: w.id, engine: w.engine, model: w.model ?? null, windowTokens: null, usedTokens: null, percent: null,
  autoCompact: { enabled: null, atTokens: null }, source, categories: [], mcpTools: [], memoryFiles: [], customAgents: [], skills: [],
});

/** Nothing reported yet (no turn has run, or the agent does not say). */
export const noContext = (w: Who): ContextBreakdown => empty(w, "none");

const pct = (used: number | null, max: number | null): number | null => (used !== null && max !== null && max > 0 ? Math.min(100, Math.max(0, Math.round((used / max) * 1000) / 10)) : null);

/** Only the used and window figures the agent's meter gave. */
export function fromMeter(m: { used: number; max: number; autoCompactAt: number | null }, w: Who): ContextBreakdown {
  const b = empty(w, "meter");
  b.usedTokens = tok(m.used); b.windowTokens = tok(m.max) || null; b.percent = pct(b.usedTokens, b.windowTokens);
  b.autoCompact = { enabled: null, atTokens: m.autoCompactAt === null ? null : tok(m.autoCompactAt) };
  return b;
}

function items(list: unknown[], name: (o: Json) => string | null, detail: (o: Json) => string | null, max: number): ContextItem[] {
  const out: ContextItem[] = [];
  for (const o of list) {
    if (!isObj(o) || out.length >= max) continue;
    const n = name(o);
    if (n) out.push({ name: n.slice(0, 300), detail: detail(o), tokens: tok(o.tokens) });
  }
  return out;
}

/** Claude Code's `get_context_usage` answer (verified field names: the Agent SDK's getContextUsage; UNVERIFIED on every CLI version). */
export function parseClaudeContext(raw: unknown, w: Who): ContextBreakdown {
  const u = isObj(raw) ? raw : {};
  const b = empty(w, "agent");
  b.model = str(u.model, 200) ?? b.model;
  b.usedTokens = tok(u.totalTokens); b.windowTokens = tok(u.maxTokens) || null;
  b.percent = pct(b.usedTokens, b.windowTokens);
  b.autoCompact = { enabled: typeof u.isAutoCompactEnabled === "boolean" ? u.isAutoCompactEnabled : null, atTokens: tok(u.autoCompactThreshold) || null };
  for (const c of arr(u.categories)) {
    if (!isObj(c) || b.categories.length >= 24) continue;
    const name = str(c.name, 80);
    if (!name) continue;
    const id = BY_NAME[name.toLowerCase()];
    const cat: ContextCategory = id ? { id, label: null, tokens: tok(c.tokens) } : { id: "other", label: name, tokens: tok(c.tokens) };
    b.categories.push(cat);
  }
  b.mcpTools = items(arr(u.mcpTools), (o) => str(o.name, 300), (o) => str(o.serverName, 300), 400);
  b.memoryFiles = items(arr(u.memoryFiles), (o) => str(o.path, 300), (o) => str(o.type, 300), 100);
  b.customAgents = items(arr(u.agents), (o) => str(o.agentType, 300), (o) => str(o.source, 300), 100);
  const sk = isObj(u.skills) ? u.skills : {};
  b.skills = items(arr(sk.skillFrontmatter), (o) => str(o.name, 300), (o) => str(o.source, 300), 400);
  return b;
}
