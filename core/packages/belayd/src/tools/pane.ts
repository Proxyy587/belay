// The bridge to the in-app browser pane (B-094). The pane is a WKWebView inside the app, so belayd cannot touch it directly: it pushes a
// `pane.command`, the app runs it in the web view and answers with `pane.result`. This class owns the round trip and who holds the pane.
//
// Control: while an agent acts the pane shows "Agent is driving" and a Take control button. Take control flips the workspace to "user":
// the agent's next action does not run; it waits a little for you to hand control back and then says the user has control. Nothing the
// page says can change this: only the app's own buttons send `pane.control` (ADR 0011).
import type { z } from "zod";
import type { PaneReply, PaneRequest } from "@belay/protocol";
import { ToolError } from "./host";

export type PaneCommand = Extract<z.infer<typeof PaneReply>, { type: "pane.command" }>;
export type PaneStatus = Extract<z.infer<typeof PaneReply>, { type: "pane.status" }>;
export type PaneResult = Omit<Extract<z.infer<typeof PaneRequest>, { type: "pane.result" }>, "type">;
export type PaneAsk = Omit<PaneCommand, "type" | "id" | "workspaceId">;

interface Opts {
  /** Hand a command to the app. False when no app is connected. */
  send(c: PaneCommand): boolean;
  /** Tell the app who holds a pane (the banner). */
  status(s: PaneStatus): void;
  /** Whether this thread has a pane at all (a workspace does; a buddy chat does not). Default: always. */
  canDrive?(thread: string): boolean;
  timeoutMs?: number;
  controlWaitMs?: number;
  /** How long after the last action the banner stays. */
  idleMs?: number;
}

/** What the app says when there is no pane to drive. */
export const PANE_UNAVAILABLE = /not connected|did not answer|pane is not open|No page is open in the pane/i;

const LABELS: Record<string, string> = { navigate: "Opening a page", click: "Clicking", type: "Typing", read: "Reading the page", screenshot: "Taking a screenshot", back: "Going back", forward: "Going forward", reload: "Reloading", outline: "Reading the page structure", console: "Reading the console", network: "Reading the network" };

export class PaneBridge {
  private n = 0;
  private waiting = new Map<string, { ok(r: PaneResult): void; timer: ReturnType<typeof setTimeout> }>();
  private control = new Map<string, "agent" | "user">();
  private handback = new Map<string, Set<() => void>>();
  private idle = new Map<string, ReturnType<typeof setTimeout>>();
  private action = new Map<string, string>();

  constructor(private o: Opts) {}

  canDrive(thread: string): boolean { return this.o.canDrive ? this.o.canDrive(thread) : true; }

  state(thread: string): PaneStatus {
    const action = this.action.get(thread) ?? null;
    return { type: "pane.status", workspaceId: thread, driving: action !== null && this.control.get(thread) !== "user", control: this.control.get(thread) ?? "agent", action };
  }
  private announce(thread: string) { this.o.status(this.state(thread)); }

  /** You took the pane or handed it back. Handing back wakes any agent action that was waiting. */
  setControl(thread: string, mode: "agent" | "user") {
    if (mode === "user") this.control.set(thread, "user"); else this.control.delete(thread);
    if (mode === "user") { this.action.delete(thread); clearTimeout(this.idle.get(thread)); }
    this.announce(thread);
    if (mode === "agent") { const w = this.handback.get(thread); this.handback.delete(thread); w?.forEach((f) => f()); }
  }

  private async turn(thread: string) {
    if (this.control.get(thread) !== "user") return;
    const wait = this.o.controlWaitMs ?? 30_000;
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(t); resolve(); };
      const t = setTimeout(() => { this.handback.get(thread)?.delete(done); resolve(); }, wait);
      t.unref?.();
      let set = this.handback.get(thread);
      if (!set) this.handback.set(thread, (set = new Set()));
      set.add(done);
    });
    if (this.control.get(thread) === "user") throw new ToolError("The user has control of the browser pane right now. Wait, or ask them to hand it back with Hand back.");
  }

  async run(thread: string, ask: PaneAsk): Promise<PaneResult> {
    await this.turn(thread);
    this.action.set(thread, LABELS[ask.op] ?? "Working");
    clearTimeout(this.idle.get(thread));
    this.announce(thread);
    const id = `pn-${++this.n}`;
    try {
      const reply = new Promise<PaneResult>((ok) => {
        const timer = setTimeout(() => { this.waiting.delete(id); ok({ id, ok: false, error: "The Belay app did not answer. Is the workspace window open?" }); }, this.o.timeoutMs ?? 20_000);
        timer.unref?.();
        this.waiting.set(id, { ok, timer });
      });
      if (!this.o.send({ type: "pane.command", id, workspaceId: thread, ...ask })) {
        const w = this.waiting.get(id);
        if (w) { clearTimeout(w.timer); this.waiting.delete(id); }
        return { id, ok: false, error: "The Belay app is not connected, so there is no pane to drive." };
      }
      return await reply;
    } finally {
      const t = setTimeout(() => { this.action.delete(thread); this.idle.delete(thread); this.announce(thread); }, this.o.idleMs ?? 4000);
      t.unref?.();
      this.idle.set(thread, t);
    }
  }

  /** The app's answer. Unknown or late ids are ignored. */
  result(r: PaneResult) {
    const w = this.waiting.get(r.id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(r.id);
    w.ok(r);
  }

  close() { for (const t of this.idle.values()) clearTimeout(t); for (const w of this.waiting.values()) clearTimeout(w.timer); this.idle.clear(); this.waiting.clear(); }
}
