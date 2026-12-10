// Belay's own record of what each agent turn used (`runs.json`), and the sums the Usage page shows (B-075). Every number is one an agent
// printed itself (Claude Code's result message, Codex's token counters); a number an agent did not give stays null and is counted as unreported.
// Belay never estimates a cost, and never reads an agent's own session files (ADR 0004).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { UsageFigures, UsageReport } from "@belay/protocol";

export interface ModelUse { model: string | null; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number | null }
/** One finished turn. `models` is empty when the agent reported nothing (it still counts as a run). */
export interface RunRecord {
  id: string; thread: string; title: string; project: string; engine: string;
  startedAt: string; endedAt: string; reason: "end" | "cancelled" | "error"; models: ModelUse[];
}

const KEEP_DAYS = 120;
const MAX_RUNS = 50_000;

export class RunLog {
  private runs: RunRecord[] = [];
  constructor(private file?: string, now: Date = new Date()) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8"));
        const cut = now.getTime() - KEEP_DAYS * 86_400_000;
        if (Array.isArray(raw)) this.runs = raw.filter((r: RunRecord) => r && typeof r.id === "string" && Date.parse(r.startedAt) >= cut).slice(-MAX_RUNS);
      } catch { /* an unreadable record is an empty one, never a crash */ }
    }
  }
  all(): RunRecord[] { return this.runs; }
  add(r: RunRecord) {
    this.runs.push(r);
    if (this.runs.length > MAX_RUNS) this.runs.splice(0, this.runs.length - MAX_RUNS);
    this.save();
  }
  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.runs), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* losing a usage record must never stop a conversation */ }
  }
}

const zero = (): UsageFigures => ({ runs: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null, costUnreported: 0 });
/** Add one model's use of one run into a row. A run with several models counts as a run in each model's row (and once in the totals). */
function addUse(f: UsageFigures, u: ModelUse | null, countRun: boolean) {
  if (countRun) f.runs++;
  if (!u) { f.costUnreported++; return; }
  f.inputTokens += u.inputTokens; f.outputTokens += u.outputTokens; f.cacheReadTokens += u.cacheReadTokens; f.cacheWriteTokens += u.cacheWriteTokens;
  if (u.costUsd === null) f.costUnreported++;
  else f.costUsd = (f.costUsd ?? 0) + u.costUsd;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Sum the runs of the last `days` days (local time, today included). Model, workspace and day rows each add up to the totals. */
export function aggregate(runs: RunRecord[], days: number, now: Date = new Date()): UsageReport {
  days = Math.max(1, Math.min(90, Math.floor(days)));
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
  const totals = zero();
  const models = new Map<string, UsageFigures & { engine: string; model: string | null }>();
  const spaces = new Map<string, UsageFigures & { workspaceId: string; title: string; project: string }>();
  const perDay = new Map<string, UsageFigures>();
  const order: string[] = [];
  for (let i = 0; i < days; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const k = dayKey(d); perDay.set(k, zero()); order.push(k); }
  let unreportedRuns = 0;
  for (const r of runs) {
    const at = new Date(r.startedAt);
    if (!(at >= start) || at > now) continue;
    const uses: (ModelUse | null)[] = r.models.length ? r.models : [null];
    if (!r.models.length) unreportedRuns++;
    const ws = spaces.get(r.thread) ?? { ...zero(), workspaceId: r.thread, title: r.title, project: r.project };
    ws.title = r.title; ws.project = r.project; spaces.set(r.thread, ws);
    const dy = perDay.get(dayKey(at))!;
    // A run with no reported figures is one unreported-cost run; with figures, each model's cost is its own entry.
    const bump = (f: UsageFigures) => { f.runs++; };
    bump(totals); bump(ws); bump(dy);
    for (const u of uses) {
      for (const f of [totals, ws, dy]) addUse(f, u, false);
      const key = `${r.engine}\u0000${u?.model ?? ""}`;
      const m = models.get(key) ?? { ...zero(), engine: r.engine, model: u?.model ?? null };
      models.set(key, m);
      addUse(m, u, true);
    }
  }
  const byCost = (a: UsageFigures, b: UsageFigures) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.outputTokens + b.inputTokens - (a.outputTokens + a.inputTokens);
  return {
    days, from: start.toISOString(), to: now.toISOString(), totals,
    byModel: [...models.values()].sort(byCost),
    byWorkspace: [...spaces.values()].sort(byCost).slice(0, 500),
    byDay: order.map((day) => ({ day, ...perDay.get(day)! })),
    note: totals.costUnreported || unreportedRuns
      ? `${totals.costUnreported} figure${totals.costUnreported === 1 ? "" : "s"} came without a cost${unreportedRuns ? `, and ${unreportedRuns} run${unreportedRuns === 1 ? "" : "s"} reported nothing at all` : ""}. Belay does not guess: they are left out of the cost.`
      : null,
  };
}
