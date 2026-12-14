// Discord bridge: the user's own bot over Discord's REST API only, outbound. A card is a direct message to each allow-listed user
// with numbered reactions (1 to 8) added by the bot; belayd polls who reacted. Only an allow-listed user's reaction counts, and a
// reaction only resolves a card with the option at that number. (A gateway connection would give buttons, but needs a long-lived
// socket, heartbeats and resume; reactions need none of it. UNVERIFIED against live Discord: see ADR 0044.)
import type { ChatCard } from "./policy";
import type { Transport, TransportDeps } from "./types";

export interface DiscordOptions { token: string; apiBase?: string; pollMs?: number }

const KEYCAPS = ["1", "2", "3", "4", "5", "6", "7", "8"].map((d) => `${d}️⃣`);
const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const word = (e: unknown) => String(e instanceof Error ? e.message : e).slice(0, 200);

interface Posted { user: string; channel: string; message: string; text: string; n: number }

export class Discord implements Transport {
  private stopped = true;
  private botId = "";
  private dms = new Map<string, string>();
  private open = new Map<string, Posted[]>();
  private said = new Set<string>();
  private base: string;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private o: DiscordOptions, private d: TransportDeps) { this.base = o.apiBase ?? "https://discord.com/api/v10"; }

  private async api<T = any>(method: string, path: string, body?: object): Promise<T> {
    let res: Response;
    try {
      res = await this.d.fetch(`${this.base}${path}`, { method, headers: { authorization: `Bot ${this.o.token}`, "content-type": "application/json", "user-agent": "Belay (local bridge, 1)" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch (e) { throw new Error(`could not reach Discord: ${word(e)}`); }
    if (res.status === 429) { const j: any = await res.json().catch(() => ({})); await sleep(Math.min(5000, Math.ceil(Number(j?.retry_after ?? 1) * 1000))); throw new Error("Discord asked Belay to slow down; it will try again"); }
    if (res.status === 204) return undefined as T;
    const j: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(res.status === 401 ? "Discord refused the token (401). Check it in the developer portal." : res.status === 403 ? "Discord refused (403): the person must share a server with the bot and allow direct messages" : `Discord said ${res.status}${j?.message ? `: ${String(j.message).slice(0, 120)}` : ""}`);
    return j as T;
  }

  async start() {
    const me = await this.api<{ id: string; username?: string }>("GET", "/users/@me");
    this.botId = me.id;
    this.stopped = false;
    this.schedule();
    return { botName: me.username ?? "bot" };
  }

  stop() { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private schedule() {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.poll().finally(() => this.schedule()); }, this.o.pollMs ?? 3000);
    this.timer.unref?.();
  }

  private async dm(user: string): Promise<string> {
    const known = this.dms.get(user);
    if (known) return known;
    const c = await this.api<{ id: string }>("POST", "/users/@me/channels", { recipient_id: user });
    this.dms.set(user, c.id);
    return c.id;
  }

  private async poll() {
    for (const [key, posts] of [...this.open]) {
      for (const p of posts) {
        for (let i = 0; i < p.n; i++) {
          if (!this.open.has(key)) break;
          let users: { id: string }[];
          try { users = await this.api<{ id: string }[]>("GET", `/channels/${p.channel}/messages/${p.message}/reactions/${encodeURIComponent(KEYCAPS[i]!)}`); }
          catch (e) {
            if (/404|Unknown/.test(word(e))) break;
            if (/refused the token/.test(word(e))) { this.stop(); this.d.fatal?.(word(e)); return; }
            this.d.log("error", word(e)); return;
          }
          const who = users.filter((u) => u.id !== this.botId);
          if (!who.length) continue;
          const allowed = who.find((u) => p.user === u.id && this.d.allow.includes(u.id));
          if (!allowed) {
            if (!this.said.has(who[0]!.id)) { this.said.add(who[0]!.id); this.d.log("refused", `a reaction from a user that is not allowed (${who[0]!.id}); it was ignored`); }
            continue;
          }
          const r = this.d.choose(key, i);
          if (!r.ok) { this.d.log("refused", r.why ?? "not done"); this.open.delete(key); }
          return;
        }
      }
    }
  }

  async sendCard(card: ChatCard) {
    const posts: Posted[] = [];
    const lines = card.options.map((o, i) => `${KEYCAPS[i]} ${o.label}`).join("\n");
    const text = `${card.text}\n\nReact to answer:\n${lines}`;
    for (const user of this.d.allow) {
      const channel = await this.dm(user);
      const m = await this.api<{ id: string }>("POST", `/channels/${channel}/messages`, { content: text.slice(0, 1900) });
      posts.push({ user, channel, message: m.id, text, n: card.options.length });
      for (let i = 0; i < card.options.length; i++) await this.api("PUT", `/channels/${channel}/messages/${m.id}/reactions/${encodeURIComponent(KEYCAPS[i]!)}/@me`);
    }
    this.open.set(card.key, posts);
    if (this.open.size > 50) this.open.delete(this.open.keys().next().value!);
  }

  async sendText(text: string) { for (const user of this.d.allow) await this.api("POST", `/channels/${await this.dm(user)}/messages`, { content: text.slice(0, 1900) }); }

  async resolved(key: string, note: string) {
    const posts = this.open.get(key);
    this.open.delete(key);
    for (const p of posts ?? []) await this.api("PATCH", `/channels/${p.channel}/messages/${p.message}`, { content: `${p.text.split("\n\nReact to answer:")[0]}\n\n${note}` }).catch(() => {});
  }
}
