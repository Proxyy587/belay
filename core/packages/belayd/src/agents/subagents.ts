// The sub-agents an agent started, per thread (B-092). Built from `subagent` events, kept on disk so the panel is the same after a restart.
// Names, states, one short line, and for the detail pane its final report (capped), counts and file names. Never its tool output or transcript.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, SubagentRow } from "@belay/protocol";

export const MAX_SUBAGENTS = 60;
export const MAX_THREADS = 100;

export class Subagents {
  private threads = new Map<string, SubagentRow[]>();
  constructor(private file?: string) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, SubagentRow[]>;
        for (const [k, v] of Object.entries(raw)) {
          if (!Array.isArray(v)) continue;
          // One that was running when belayd stopped is not running now: say so rather than show a spinner forever.
          this.threads.set(k, v.slice(-MAX_SUBAGENTS).map((r) => (r.state === "running" || r.state === "waiting" ? { ...r, state: "stopped" as const } : r)));
        }
      } catch { /* unreadable: start empty */ }
    }
  }

  list(ws: string): SubagentRow[] { return (this.threads.get(ws) ?? []).map((r) => ({ ...r })); }

  /** Apply one event; true when the list changed. */
  event(ws: string, e: AgentEvent): boolean {
    if (e.kind === "subagent") {
      const list = this.threads.get(ws) ?? [];
      const hit = list.find((r) => r.id === e.id);
      if (hit) {
        // A finished sub-agent is not pulled back to running by a late line.
        if (!(hit.state === "running" || hit.state === "waiting") && e.state === "running") return false;
        if (e.name) hit.name = e.name;
        hit.state = e.state;
        if (e.last !== null) hit.last = e.last;
        keepFacts(hit, e);
      } else {
        const row: SubagentRow = { id: e.id, name: e.name, state: e.state, last: e.last };
        keepFacts(row, e);
        list.push(row);
        if (list.length > MAX_SUBAGENTS) list.splice(0, list.length - MAX_SUBAGENTS);
      }
      this.threads.delete(ws);
      this.threads.set(ws, list);
      for (const k of this.threads.keys()) { if (this.threads.size <= MAX_THREADS) break; this.threads.delete(k); }
      this.save();
      return true;
    }
    if (e.kind === "done") return this.endTurn(ws, e.reason);
    return false;
  }

  /** The turn ended: anything still going has ended with it. */
  endTurn(ws: string, reason: "end" | "cancelled" | "error"): boolean {
    let changed = false;
    for (const r of this.threads.get(ws) ?? []) {
      if (r.state === "running" || r.state === "waiting") { r.state = reason === "end" ? "done" : "stopped"; if (r.startedAt && !r.endedAt) r.endedAt = new Date().toISOString(); changed = true; }
    }
    if (changed) this.save();
    return changed;
  }

  clear(ws: string) { if (this.threads.delete(ws)) this.save(); }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.threads)), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch { /* the panel is a convenience */ }
  }
}

/** Copy the facts an event carries onto the row. A fact the event does not carry keeps its old value; a report is never cleared. */
function keepFacts(row: SubagentRow, e: Extract<AgentEvent, { kind: "subagent" }>) {
  if (e.report) row.report = e.report;
  if (e.toolCalls !== undefined) row.toolCalls = e.toolCalls;
  if (e.files?.length) row.files = e.files;
  if (e.tokens !== undefined && e.tokens !== null) row.tokens = e.tokens;
  if (e.startedAt && !row.startedAt) row.startedAt = e.startedAt;
  if (e.endedAt) row.endedAt = e.endedAt;
}

/** A short name for the sub-agent row: its type if the tool gave one, else the first words of its description. */
export function subagentName(input: Record<string, unknown>): string {
  const t = typeof input.subagent_type === "string" ? input.subagent_type.trim() : "";
  const d = typeof input.description === "string" ? input.description.replace(/\s+/g, " ").trim() : "";
  return (t || d || "sub-agent").slice(0, 120);
}
