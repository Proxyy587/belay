// Backup agents and limit tracking (T-13, T-14). Pure bookkeeping: which agent is limited and until when, which agent is the backup,
// and which messages are held until a limit resets. The manager decides when to use it. Own code.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FailoverConfig, LimitRow, ProviderMeterRow, Run } from "@belay/protocol";
import { parseLimitReset } from "./usage-limit";
import { aggregate } from "./usage";

/** When a limit message gives no time, look again after this long. */
export const UNKNOWN_RESET_MS = 30 * 60_000;
/** Wait a little past the stated reset, so the agent has really let go. */
export const RESET_GRACE_MS = 60_000;
const MAX_WAIT_MS = 8 * 86_400_000;

export const DEFAULT_CONFIG: FailoverConfig = { backups: {}, pauseAtLimit: true };

export function validateConfig(c: FailoverConfig): string | null {
  for (const [engine, list] of Object.entries(c.backups)) {
    if (list.includes(engine)) return `${engine} cannot be its own backup.`;
    if (new Set(list).size !== list.length) return `${engine} lists the same backup twice.`;
  }
  return null;
}

export class Limits {
  private m = new Map<string, { until: number; known: boolean }>();
  /** An agent said it hit its limit. Returns the time it expects to go on, or null when its words gave none. */
  mark(engine: string, text: string, now: Date = new Date()): Date | null {
    const at = parseLimitReset(text, now);
    const until = at ? Math.min(at.getTime() + RESET_GRACE_MS, now.getTime() + MAX_WAIT_MS) : now.getTime() + UNKNOWN_RESET_MS;
    this.m.set(engine, { until, known: !!at });
    return at ? new Date(until) : null;
  }
  clear(engine: string) { this.m.delete(engine); }
  isLimited(engine: string, now: Date = new Date()): boolean {
    const e = this.m.get(engine);
    if (!e) return false;
    if (e.until <= now.getTime()) { this.m.delete(engine); return false; }
    return true;
  }
  rows(now: Date = new Date()): LimitRow[] {
    return [...this.m.keys()].filter((k) => this.isLimited(k, now)).map((engine) => { const e = this.m.get(engine)!; return { engine, resetsAt: e.known ? new Date(e.until).toISOString() : null }; });
  }
}

export class FailoverPolicy {
  private cfg: FailoverConfig = { ...DEFAULT_CONFIG, backups: {} };
  constructor(private file?: string) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8"));
        const backups: Record<string, string[]> = {};
        if (raw && typeof raw.backups === "object") for (const [k, v] of Object.entries(raw.backups)) if (Array.isArray(v)) backups[k] = v.filter((x) => typeof x === "string" && x !== k).slice(0, 4);
        this.cfg = { backups, pauseAtLimit: raw?.pauseAtLimit !== false };
      } catch { /* defaults */ }
    }
  }
  get(): FailoverConfig { return this.cfg; }
  set(c: FailoverConfig): string | null {
    const why = validateConfig(c);
    if (why) return why;
    this.cfg = c;
    if (this.file) {
      try {
        mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
        writeFileSync(`${this.file}.tmp`, JSON.stringify(c), { mode: 0o600 });
        renameSync(`${this.file}.tmp`, this.file);
      } catch { /* the setting still holds this session */ }
    }
    return null;
  }
  /** The first backup of `engine` that was not tried yet and can answer now. Null when there is none. */
  pick(engine: string, tried: string[], usable: (e: string) => boolean): string | null {
    for (const b of this.cfg.backups[engine] ?? []) if (b !== engine && !tried.includes(b) && usable(b)) return b;
    return null;
  }
}

export interface Held { workspaceId: string; engine: string; text: string; model?: string; mode?: string; effort?: string; account?: string; resumeAt: number }

/** Per-agent figures for the meter, from the run records. Only what agents reported; limits and held messages from belayd's own state. */
export function providerMeter(runs: Run[], limits: Limits, held: Held[], now: Date = new Date()): ProviderMeterRow[] {
  const sum = (days: number) => {
    const by = new Map<string, { runs: number; inputTokens: number; outputTokens: number; costUsd: number | null }>();
    for (const r of aggregate(runs, days, now).byModel) {
      const f = by.get(r.engine) ?? { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null };
      f.runs += r.runs; f.inputTokens += r.inputTokens; f.outputTokens += r.outputTokens;
      if (r.costUsd !== null) f.costUsd = (f.costUsd ?? 0) + r.costUsd;
      by.set(r.engine, f);
    }
    return by;
  };
  const today = sum(1), week = sum(7), lim = new Map(limits.rows(now).map((l) => [l.engine, l.resetsAt]));
  const zero = { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null };
  const engines = new Set([...week.keys(), ...lim.keys(), ...held.map((h) => h.engine)].filter((e) => e !== "unknown"));
  return [...engines].map((engine) => ({
    engine, today: today.get(engine) ?? zero, week: week.get(engine) ?? zero,
    limited: lim.has(engine), resetsAt: lim.get(engine) ?? null, paused: held.filter((h) => h.engine === engine).length,
  })).sort((a, b) => b.week.runs - a.week.runs || a.engine.localeCompare(b.engine));
}
