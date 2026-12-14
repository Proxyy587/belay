// The record of every routine run (T-08): start, end, result, the buddy's last message, cost if known. Kept on disk (0600), newest last,
// trimmed. A run that was still going when belayd stopped did not finish: it is closed as failed with that reason, never left "running".
import { randomBytes } from "node:crypto";
import type { RoutineRun } from "@belay/protocol";
import { readJson, writeJson } from "../persist/jsonfile";

export const MAX_ROUTINE_RUNS = 500;

export class RoutineRuns {
  private runs: RoutineRun[] = [];
  constructor(private file?: string, private now: () => Date = () => new Date()) {
    const saved = file ? readJson(file)?.value as { runs?: RoutineRun[] } | undefined : undefined;
    if (!saved || !Array.isArray(saved.runs)) return;
    this.runs = saved.runs.filter((r) => r && typeof r.id === "string" && typeof r.routineId === "string").slice(-MAX_ROUTINE_RUNS).map((r) =>
      r.result === "running" || r.result === "waiting" ? { ...r, result: "failed" as const, why: "Belay restarted before it finished", endedAt: r.endedAt ?? this.now().toISOString(), lineEnd: r.lineEnd ?? r.lineStart } : r);
    if (this.runs.some((r, i) => r !== saved.runs![i])) this.save();
  }
  private save() { if (this.file) writeJson(this.file, { runs: this.runs }); }

  add(r: Omit<RoutineRun, "id">): RoutineRun {
    const run: RoutineRun = { id: "rr-" + randomBytes(5).toString("hex"), ...r };
    this.runs.push(run);
    if (this.runs.length > MAX_ROUTINE_RUNS) this.runs.splice(0, this.runs.length - MAX_ROUTINE_RUNS);
    this.save();
    return run;
  }
  update(id: string, patch: Partial<RoutineRun>): RoutineRun | undefined {
    const r = this.runs.find((x) => x.id === id);
    if (!r) return undefined;
    Object.assign(r, patch);
    this.save();
    return r;
  }
  get(id: string): RoutineRun | undefined { return this.runs.find((r) => r.id === id); }
  /** Newest first. */
  list(routineId?: string, limit = 50): RoutineRun[] { return this.runs.filter((r) => !routineId || r.routineId === routineId).slice(-limit).reverse(); }
  /** The most recent run of a routine. */
  last(routineId: string): RoutineRun | undefined { return [...this.runs].reverse().find((r) => r.routineId === routineId); }
}
