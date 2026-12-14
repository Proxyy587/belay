// Two cheap guards for event triggers, kept in memory (a restart forgets them, which only costs one repeat run):
// dedupe by the sender's delivery id, and a sliding one-minute rate limit per automation. Both run after authentication, so a caller
// without the secret or a valid signature cannot fill them.
export interface GuardOptions { perMinute: number; dedupeMs: number }
export const DEFAULT_GUARD: GuardOptions = { perMinute: 30, dedupeMs: 60 * 60_000 };
const MAX_IDS = 500;

export class DeliveryGuard {
  private ids = new Map<string, number>();
  private hits = new Map<string, number[]>();
  constructor(private o: GuardOptions = DEFAULT_GUARD, private now: () => number = Date.now) {}

  /** True when this delivery id was already handled for this automation within the window. Records it otherwise. */
  seen(automation: string, delivery: string): boolean {
    const t = this.now(), k = `${automation}\0${delivery}`;
    const at = this.ids.get(k);
    if (at !== undefined && t - at < this.o.dedupeMs) return true;
    this.ids.delete(k);
    this.ids.set(k, t);
    while (this.ids.size > MAX_IDS) this.ids.delete(this.ids.keys().next().value!);
    return false;
  }

  /** 0 when the delivery may go on (and is counted); otherwise the seconds to wait. */
  take(automation: string): number {
    const t = this.now(), list = (this.hits.get(automation) ?? []).filter((x) => t - x < 60_000);
    if (list.length >= this.o.perMinute) { this.hits.set(automation, list); return Math.max(1, Math.ceil((list[0]! + 60_000 - t) / 1000)); }
    list.push(t);
    this.hits.set(automation, list);
    return 0;
  }
}
