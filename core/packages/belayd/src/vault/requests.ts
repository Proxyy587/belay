// The cards behind `request_secret` and `request_signin` (B-095). A card waits for you; the tool waits for the card. A secret you type goes
// from the card straight into the vault: it is not part of any push, not returned to the tool, and not held here after it is stored.
// Only an action in the app resolves a card, never a timer, so the agent cannot approve its own request; a timeout only gives up (ADR 0011).
import type { z } from "zod";
import type { SecretReply } from "@belay/protocol";
import type { Vault } from "./vault";

type Msg = z.infer<typeof SecretReply>;
export type SecretCard = Extract<Msg, { type: "secret.request" }>;
export type SecretOutcome = { kind: "stored"; name: string } | { kind: "done" } | { kind: "cancelled" } | { kind: "timeout" };
export type CardSpec =
  | { kind: "secret"; name: string; why: string; site: string }
  | { kind: "signin"; url: string; why: string };

interface Waiting { card: SecretCard; resolve(o: SecretOutcome): void; timer: ReturnType<typeof setTimeout> }

export class SecretRequests {
  private n = 0;
  private waiting = new Map<string, Waiting>();
  constructor(private o: { push(m: Msg): void; vault: Vault; timeoutMs?: number }) {}

  ask(thread: string, spec: CardSpec): Promise<SecretOutcome> {
    const id = `sq-${++this.n}`;
    const card: SecretCard = {
      type: "secret.request", id, workspaceId: thread, kind: spec.kind,
      name: spec.kind === "secret" ? spec.name : null, why: spec.why.slice(0, 300),
      url: spec.kind === "signin" ? spec.url : null, site: spec.kind === "secret" ? spec.site || null : null,
      replaces: spec.kind === "secret" && this.o.vault.has(spec.name),
    };
    return new Promise<SecretOutcome>((resolve) => {
      const timer = setTimeout(() => this.finish(id, { kind: "timeout" }), this.o.timeoutMs ?? 600_000);
      timer.unref?.();
      this.waiting.set(id, { card, resolve, timer });
      this.o.push(card);
    });
  }

  private finish(id: string, outcome: SecretOutcome) {
    const w = this.waiting.get(id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(id);
    this.o.push({ type: "secret.resolved", id });
    w.resolve(outcome);
  }

  /** What you did in the app. A refusal leaves the card waiting so you can try again. */
  answer(a: { id: string; outcome: "stored" | "done" | "cancel"; value?: string }): { ok: true } | { ok: false; why: string } {
    const w = this.waiting.get(a.id);
    if (!w) return { ok: false, why: "That request is no longer waiting." };
    if (a.outcome === "cancel") { this.finish(a.id, { kind: "cancelled" }); return { ok: true }; }
    if (a.outcome === "done") {
      if (w.card.kind !== "signin") return { ok: false, why: "That card needs a value, not Done." };
      this.finish(a.id, { kind: "done" });
      return { ok: true };
    }
    if (w.card.kind !== "secret" || !w.card.name) return { ok: false, why: "That card is for signing in, not for a value." };
    if (!a.value) return { ok: false, why: "Type the value first." };
    const put = this.o.vault.put(w.card.name, w.card.site ?? "", "", a.value);
    if (!put.ok) return { ok: false, why: put.why };
    this.finish(a.id, { kind: "stored", name: w.card.name });
    return { ok: true };
  }

  /** The cards still waiting, for a window that just opened. */
  pending(): SecretCard[] { return [...this.waiting.values()].map((w) => w.card); }

  /** A chat stopped or went away: its cards give up. */
  cancelThread(thread: string) {
    for (const [id, w] of [...this.waiting]) if (w.card.workspaceId === thread) this.finish(id, { kind: "cancelled" });
  }

  close() { for (const id of [...this.waiting.keys()]) this.finish(id, { kind: "cancelled" }); }
}
