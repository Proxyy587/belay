// The sums the Usage page shows (B-075), over the run inspector's own records (`runs.json`, runs/runs.ts). Every number is one an agent
// printed itself (Claude Code's result message, Codex's token counters); a number an agent did not give stays null and is counted as unreported.
// Belay never estimates a cost, and never reads an agent's own session files (ADR 0004).
import type { Run, UsageFigures, UsageReport } from "@belay/protocol";

export interface ModelUse { model: string | null; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number | null }
/** What a workspace is filed under in the report: its title and its project's name (a run record only keeps the thread's id). */
export type RunInfo = (thread: string) => { title: string; project: string };

/** The figures a run reported, per model. Empty when the agent reported nothing (the run still counts). */
function modelsOf(r: Run): ModelUse[] {
  const u = r.usage;
  if (!u) return [];
  if (u.models.length) return u.models.map((m) => ({ ...m }));
  return [{ model: r.model, inputTokens: u.inputTokens, outputTokens: u.outputTokens, cacheReadTokens: u.cacheReadTokens, cacheWriteTokens: u.cacheWriteTokens, costUsd: u.costUsd }];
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
export function aggregate(runs: Run[], days: number, now: Date = new Date(), info: RunInfo = (t) => ({ title: t, project: "" })): UsageReport {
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
    if (r.outcome === "running") continue;
    const ms = modelsOf(r);
    const uses: (ModelUse | null)[] = ms.length ? ms : [null];
    if (!ms.length) unreportedRuns++;
    const w = info(r.thread);
    const ws = spaces.get(r.thread) ?? { ...zero(), workspaceId: r.thread, title: w.title, project: w.project };
    ws.title = w.title; ws.project = w.project; spaces.set(r.thread, ws);
    const dy = perDay.get(dayKey(at))!;
    // A run with no reported figures is one unreported-cost run; with figures, each model's cost is its own entry.
    const bump = (f: UsageFigures) => { f.runs++; };
    bump(totals); bump(ws); bump(dy);
    for (const u of uses) {
      for (const f of [totals, ws, dy]) addUse(f, u, false);
      const key = `${r.engine ?? ""}\u0000${u?.model ?? r.model ?? ""}`;
      const m = models.get(key) ?? { ...zero(), engine: r.engine ?? "unknown", model: u?.model ?? r.model ?? null };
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
