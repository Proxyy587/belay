// Event cursors (T-46). Every agent event of a workspace gets the next number (`seq`), and the newest ones are kept in a small ring, so an app
// that lost its connection in the middle of a streaming turn asks "everything after 417" and gets exactly the events it missed: no gap, no repeat.
// The idea (a per-thread sequence the client resumes from) is what other agent UIs do; this is Belay's own code.
//
// Rules the client follows (see protocol `agent.event`):
//  - `seq` <= the last one it applied: a duplicate, drop it.
//  - `seq` == last + 1: apply it.
//  - `seq` > last + 1: events were missed, ask `agent.replay` before applying anything.
//  - a different `epoch` (belayd restarted: numbers start again) or `reset: true` from replay: reload `agent.history` instead.
import { randomUUID } from "node:crypto";
import type { AgentEvent } from "@belay/protocol";

export interface Logged { seq: number; event: AgentEvent }
export interface Replay { epoch: string; latest: number; reset: boolean; events: Logged[] }

export class EventLog {
  /** Changes every time belayd starts, so numbers from an older run are never mistaken for these. */
  readonly epoch: string;
  private rows = new Map<string, { next: number; events: Logged[] }>();
  constructor(private cap = 2000, epoch?: string) { this.epoch = epoch ?? randomUUID().slice(0, 8); }

  /** Stores the event and returns the number it was given. */
  append(workspaceId: string, event: AgentEvent): number {
    let r = this.rows.get(workspaceId);
    if (!r) { r = { next: 1, events: [] }; this.rows.set(workspaceId, r); }
    const seq = r.next++;
    r.events.push({ seq, event });
    if (r.events.length > this.cap) r.events.splice(0, r.events.length - this.cap);
    return seq;
  }

  latest(workspaceId: string): number { return (this.rows.get(workspaceId)?.next ?? 1) - 1; }

  /** Everything after `afterSeq`. `reset` when an exact catch-up is impossible: another epoch, a number from the future, or events already dropped from the ring. */
  after(workspaceId: string, afterSeq: number, epoch?: string): Replay {
    const latest = this.latest(workspaceId);
    const r = this.rows.get(workspaceId);
    const first = r?.events[0]?.seq ?? latest + 1;
    if ((epoch !== undefined && epoch !== this.epoch) || afterSeq > latest || afterSeq < first - 1) return { epoch: this.epoch, latest, reset: true, events: [] };
    return { epoch: this.epoch, latest, reset: false, events: (r?.events ?? []).filter((e) => e.seq > afterSeq) };
  }

  /** A workspace that is gone needs no log. */
  forget(workspaceId: string) { this.rows.delete(workspaceId); }
}
