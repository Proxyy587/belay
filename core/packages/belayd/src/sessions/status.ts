// Adapted from Paradev (MIT), packages/shared/src/agent-status.ts @ d58c017. See third_party/paradev/.
// Changes for Belay: an explicit `idle` level, a pure transition function, and "seen" as an input.
import type { SessionStatus } from "@belay/protocol";
import type { Lifecycle } from "./events";

/** Least urgent first. `failed` sits just below `permission`: a live question is actionable now, a failure is over. */
export const STATUS_ORDER: readonly SessionStatus[] = ["idle", "review", "working", "failed", "permission"];

export function highest(statuses: Iterable<SessionStatus | null | undefined>): SessionStatus | null {
  let best: SessionStatus | null = null;
  for (const s of statuses) if (s && (best === null || STATUS_ORDER.indexOf(s) > STATUS_ORDER.indexOf(best))) best = s;
  return best;
}

/** Statuses that count towards the Dock badge: the session needs you. */
export const NEEDS_YOU: ReadonlySet<SessionStatus> = new Set(["permission", "review", "failed"]);

/**
 * The status after one lifecycle event. `viewing` is true when you were looking at that session's terminal as its turn
 * ended: a finish you watched goes to `idle`, never `review` (seen-gated, as in Paradev).
 * `Detached` returns null: the session is gone.
 */
export function transition(prev: SessionStatus, ev: Lifecycle, viewing: boolean): SessionStatus | null {
  switch (ev) {
    case "Attached": return prev; // SessionStart fires on boot, when the agent is still idle
    case "Start": return "working";
    case "PermissionRequest": return "permission";
    case "Failed": return "failed";
    case "Stop": return viewing ? "idle" : "review";
    case "Detached": return null;
  }
}
