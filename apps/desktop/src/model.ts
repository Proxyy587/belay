// The shell's view state. Pure: belayd decides everything, this only folds protocol v1 messages into what the screen shows.
import type { Buddy } from "../../../core/packages/protocol/src/crew";

export type BuddyState = "idle" | "working" | "waiting" | "done" | "error" | "paused";
export interface Step { id: string; label: string; status: "running" | "done" | "failed" }
export interface Line { role: "you" | "agent"; text: string; steps: Step[] }
export interface Wire { v: number; id?: string; type: string; data?: any }

export interface State {
  connected: boolean;
  buddies: Buddy[];
  states: Record<string, BuddyState>;
  selected: string | null;
  threads: Record<string, Line[]>;
  /** Threads whose turn is running now. */
  busy: Record<string, boolean>;
  /** Plain words from belayd when a send was refused or a turn failed, per thread. */
  notice: Record<string, string | null>;
}

export const initial = (): State => ({ connected: false, buddies: [], states: {}, selected: null, threads: {}, busy: {}, notice: {} });

/** What the shell sends on the wire when you press Send in a buddy's chat. A buddy's thread key is its id. */
export const sendRequest = (buddy: string, text: string) => ({ type: "agent.send", data: { workspaceId: buddy, engine: "claude", text } });

export function say(s: State, buddy: string, text: string): State {
  const lines = [...(s.threads[buddy] ?? []), { role: "you" as const, text, steps: [] }];
  return { ...s, threads: { ...s.threads, [buddy]: lines }, busy: { ...s.busy, [buddy]: true }, notice: { ...s.notice, [buddy]: null } };
}

export function select(s: State, id: string): State { return { ...s, selected: id }; }

function mapLast(s: State, key: string, f: (lines: Line[]) => Line[]): State {
  return { ...s, threads: { ...s.threads, [key]: f(s.threads[key] ?? []) } };
}

/** The agent's open line: the last one, if it is the agent's and the turn is still running. */
function openAgent(s: State, key: string): Line | null {
  const l = (s.threads[key] ?? []).at(-1);
  return s.busy[key] && l && l.role === "agent" ? l : null;
}

export function apply(s: State, m: Wire): State {
  const d = m.data ?? {};
  switch (m.type) {
    case "crew.roster": {
      const buddies: Buddy[] = d.buddies ?? [];
      const selected = s.selected && buddies.some((b) => b.id === s.selected) ? s.selected : buddies[0]?.id ?? null;
      return { ...s, buddies, states: d.states ?? {}, selected };
    }
    case "agent.history.result": {
      const key: string = d.workspaceId;
      // A turn in flight is newer than the saved history: keep what is on screen.
      if (s.busy[key]) return s;
      const lines: Line[] = (d.lines ?? []).map((l: any) => ({ role: l.role, text: l.text, steps: (l.steps ?? []).map((t: any) => ({ id: t.id, label: t.label, status: t.status })) }));
      return { ...s, threads: { ...s.threads, [key]: lines } };
    }
    case "agent.refused":
      return { ...s, busy: { ...s.busy, [d.workspaceId]: false }, notice: { ...s.notice, [d.workspaceId]: d.why } };
    case "agent.event": {
      const key: string = d.workspaceId, e = d.event;
      if (!e) return s;
      if (e.kind === "text") {
        const open = openAgent(s, key);
        return open
          ? mapLast(s, key, (ls) => [...ls.slice(0, -1), { ...open, text: open.text + e.text }])
          : { ...mapLast(s, key, (ls) => [...ls, { role: "agent", text: e.text, steps: [] }]), busy: { ...s.busy, [key]: true } };
      }
      if (e.kind === "tool") {
        const open = openAgent(s, key);
        const base = open ?? { role: "agent" as const, text: "", steps: [] };
        const i = base.steps.findIndex((t) => t.id === e.id);
        const step: Step = { id: e.id, label: e.title, status: e.status };
        const steps = i >= 0 ? base.steps.map((t, j) => (j === i ? step : t)) : [...base.steps, step];
        const line = { ...base, steps };
        const next = open ? mapLast(s, key, (ls) => [...ls.slice(0, -1), line]) : mapLast(s, key, (ls) => [...ls, line]);
        return { ...next, busy: { ...next.busy, [key]: true } };
      }
      if (e.kind === "done") {
        return { ...s, busy: { ...s.busy, [key]: false }, notice: { ...s.notice, [key]: e.reason === "error" ? e.message ?? "The turn failed." : null } };
      }
      return s;
    }
    default:
      return s;
  }
}
