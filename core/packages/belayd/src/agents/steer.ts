// Steering a running agent: what happens to a message sent while a turn is still going. belayd decides, the app only draws it (ADR 0001).
//
//   queue      goes after the turn ends normally. At most QUEUE_LIMIT wait. After Stop or a failed turn nothing is sent behind your back:
//              the waiting messages are handed back (a `returned` event) and the app keeps them for you to send or remove.
//   interrupt  cancels the turn (the host refuses every waiting card, never allows one), waits for the agent to confirm that the turn ended,
//              then sends, first in line. If the agent never confirms within `timeoutMs`, the session is ended hard and the text is sent anyway,
//              so a chat is never stuck. A second interrupt while one is waiting is joined to it (one message, in order), never a second send.
//
// Invariants: an item leaves the state before it is sent (never twice); it is either sent, still waiting, or handed back (never dropped).
// State is in memory: after a restart the app still holds its own copy of what was `waiting`, and belayd sends none of it unasked.
import type { AgentId, Attachment, Effort, SteerItem } from "@belay/protocol";

export const QUEUE_LIMIT = 5;
const MAX_TEXT = 20_000;

/** What the manager's `send` takes. */
export interface SteerSend { workspaceId: string; engine: AgentId; text: string; model?: string; mode?: string; effort?: Effort; account?: string; attachments?: Attachment[]; auto?: boolean }
export interface SteerRequest extends Omit<SteerSend, "mode"> { mode: "queue" | "interrupt"; permission?: string }
export type SteerEventBody = { kind: "steer"; phase: "queued" | "interrupting" | "sent" | "returned"; waiting: SteerItem[]; returned: SteerItem[]; why: string | null };
export type SteerResult = { ok: true; how: "sent" | "queued" | "interrupting" } | { ok: false; why: string };

export interface SteerHost {
  /** A turn is running for this thread. */
  running(ws: string): boolean;
  /** Cancel the running turn and refuse every waiting card. Must not call back into Steering. */
  cancel(ws: string): void;
  /** End the session hard (the agent did not confirm the cancel). Resume ids are kept. */
  kill(ws: string): void;
  send(req: SteerSend): Promise<{ ok: true } | { ok: false; why: string }>;
  emit(ws: string, e: SteerEventBody): void;
}

interface Item { id: string; req: SteerSend }
interface State { queue: Item[]; interrupt: Item | null; timer: ReturnType<typeof setTimeout> | null; sending: boolean }

export class Steering {
  private st = new Map<string, State>();
  private n = 0;
  private timeoutMs: number;
  constructor(private host: SteerHost, opts: { timeoutMs?: number } = {}) { this.timeoutMs = opts.timeoutMs ?? 8000; }

  private state(ws: string): State {
    let s = this.st.get(ws);
    if (!s) this.st.set(ws, (s = { queue: [], interrupt: null, timer: null, sending: false }));
    return s;
  }
  private items(s: State): SteerItem[] { return [...(s.interrupt ? [s.interrupt] : []), ...s.queue].map((i) => ({ id: i.id, text: i.req.text })); }
  private emit(ws: string, phase: SteerEventBody["phase"], returned: Item[] = [], why: string | null = null) {
    const s = this.state(ws);
    this.host.emit(ws, { kind: "steer", phase, waiting: this.items(s), returned: returned.map((i) => ({ id: i.id, text: i.req.text })), why });
  }
  private clearTimer(s: State) { if (s.timer) { clearTimeout(s.timer); s.timer = null; } }
  private busy(ws: string): boolean { const s = this.st.get(ws); return this.host.running(ws) || !!s?.sending || !!s?.interrupt; }

  async steer(req: SteerRequest): Promise<SteerResult> {
    const ws = req.workspaceId;
    const { mode, permission, ...rest } = req;
    const send: SteerSend = { ...rest, ...(permission ? { mode: permission } : {}) };
    const s = this.state(ws);
    if (!this.busy(ws) && s.queue.length === 0) return this.deliver(ws, { id: this.id(), req: send }, "sent");
    if (mode === "queue") {
      if (s.queue.length >= QUEUE_LIMIT) return { ok: false, why: `${QUEUE_LIMIT} messages are already waiting.` };
      s.queue.push({ id: this.id(), req: send });
      this.emit(ws, "queued");
      return { ok: true, how: "queued" };
    }
    // interrupt
    if (s.interrupt) {
      const a = s.interrupt.req;
      if (a.text.length + 2 + send.text.length > MAX_TEXT) return { ok: false, why: "Those two messages together are too long: wait for the first to go." };
      s.interrupt.req = { ...a, text: `${a.text}\n\n${send.text}`, attachments: [...(a.attachments ?? []), ...(send.attachments ?? [])].slice(0, 10) };
      this.emit(ws, "interrupting");
      return { ok: true, how: "interrupting" };
    }
    s.interrupt = { id: this.id(), req: send };
    if (this.host.running(ws)) {
      this.host.cancel(ws);
      this.arm(ws, s);
      this.emit(ws, "interrupting");
      return { ok: true, how: "interrupting" };
    }
    // Between turns (a send is in flight, or queued messages are about to go): the interrupt simply goes first once that turn is over.
    this.arm(ws, s);
    this.emit(ws, "interrupting");
    return { ok: true, how: "interrupting" };
  }

  private id() { return `st-${(++this.n).toString(36)}`; }

  private arm(ws: string, s: State) {
    this.clearTimer(s);
    s.timer = setTimeout(() => {
      s.timer = null;
      if (this.st.get(ws) !== s || !s.interrupt) return;
      // The agent never said the turn ended. End the session so the chat cannot stay stuck, then go on as if it had.
      try { this.host.kill(ws); } catch { /* it is going away anyway */ }
      void this.turnEnded(ws, "cancelled");
    }, this.timeoutMs);
  }

  /** Send one item. A refusal hands its text back; it is never lost. */
  private async deliver(ws: string, item: Item, ok: "sent" | "queued"): Promise<SteerResult> {
    const s = this.state(ws);
    s.sending = true;
    let r: { ok: true } | { ok: false; why: string };
    try { r = await this.host.send(item.req); } catch (e) { r = { ok: false, why: e instanceof Error ? e.message : "It could not be sent." }; }
    s.sending = false;
    if (!r.ok) { this.emit(ws, "returned", [item], r.why); return { ok: false, why: r.why }; }
    this.emit(ws, "sent");
    return { ok: true, how: ok };
  }

  /** The turn for this thread ended with `reason`. Called once per turn by the manager. */
  async turnEnded(ws: string, reason: "end" | "cancelled" | "error"): Promise<void> {
    const s = this.st.get(ws);
    if (!s || s.sending) return;
    if (s.interrupt) {
      this.clearTimer(s);
      const item = s.interrupt;
      s.interrupt = null;
      const r = await this.deliver(ws, item, "sent");
      // If it could not go, the chat state is unknown: queued messages are handed back too rather than sent behind it.
      if (!r.ok) this.release(ws, s, r.why);
      return;
    }
    if (s.queue.length === 0) return;
    if (reason === "end") { const next = s.queue.shift()!; await this.deliver(ws, next, "sent"); return; }
    this.release(ws, s, null);
  }

  private release(ws: string, s: State, why: string | null) {
    const back = [...(s.interrupt ? [s.interrupt] : []), ...s.queue];
    s.interrupt = null; s.queue = [];
    this.clearTimer(s);
    if (back.length) this.emit(ws, "returned", back, why);
  }

  /** You pressed Stop: whatever waits is handed back, nothing is sent. */
  stopped(ws: string) {
    const s = this.st.get(ws);
    if (s) this.release(ws, s, null);
  }

  /** Take one waiting message out. */
  drop(ws: string, id: string): boolean {
    const s = this.st.get(ws);
    if (!s) return false;
    const i = s.queue.findIndex((x) => x.id === id);
    if (i < 0) return false;
    s.queue.splice(i, 1);
    this.emit(ws, "queued");
    return true;
  }

  /** The thread's folder is going away, or belayd is quitting: hand everything back. */
  close(ws?: string) {
    for (const [w, s] of [...this.st]) {
      if (ws && w !== ws) continue;
      this.release(w, s, null);
    }
  }
}
