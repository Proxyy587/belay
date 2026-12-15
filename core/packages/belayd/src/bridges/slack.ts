// Slack bridge: the user's own Slack app (bot token xoxb-...) over the Web API only, outbound (ADR 0044). A card is a direct message to
// each allow-listed member with numbered reactions (:one: to :eight:) added by the bot; belayd polls who reacted. No Socket Mode, no
// Events API URL, no port: nothing listens. Only an allow-listed member's reaction counts, and it only resolves a card with the
// option at that number. A plain "status" message from an allowed member is answered; any other text is ignored and never becomes
// anything an agent receives. UNVERIFIED against live Slack: only a fake server on 127.0.0.1 was run. Scopes needed:
// chat:write, im:write, im:history, reactions:read, reactions:write.
import type { ChatCard } from "./policy";
import type { Transport, TransportDeps } from "./types";

export interface SlackOptions { token: string; apiBase?: string; pollMs?: number }

const NAMES = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const word = (e: unknown, token = "") => { const s = String(e instanceof Error ? e.message : e).replace(/xox[a-z]-[\w-]+/gi, "<token>"); return (token ? s.split(token).join("<token>") : s).slice(0, 200); };

interface Posted { user: string; channel: string; ts: string; text: string; n: number }

export class Slack implements Transport {
  private stopped = true;
  private botId = "";
  private dms = new Map<string, string>();
  private open = new Map<string, Posted[]>();
  private seen = new Map<string, string>();
  private said = new Set<string>();
  private base: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;

  constructor(private o: SlackOptions, private d: TransportDeps) { this.base = o.apiBase ?? "https://slack.com/api"; }

  private async api<T = any>(method: string, args: Record<string, unknown> = {}, get = false): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        const q = get ? `?${new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]))}` : "";
        res = await this.d.fetch(`${this.base}/${method}${q}`, { method: get ? "GET" : "POST", headers: { authorization: `Bearer ${this.o.token}`, "content-type": "application/json; charset=utf-8", "user-agent": "Belay (local bridge, 1)" }, ...(get ? {} : { body: JSON.stringify(args) }) });
      } catch (e) { throw new Error(`could not reach Slack: ${word(e, this.o.token)}`); }
      if (res.status === 429 && attempt < 2) { await sleep(Math.min(5000, Math.ceil(Number(res.headers.get("retry-after") ?? 1) * 1000))); continue; }
      const j: any = await res.json().catch(() => null);
      if (!j?.ok) {
        const e = String(j?.error ?? res.status);
        throw new Error(/invalid_auth|not_authed|token_revoked|account_inactive/.test(e) ? "Slack refused the token. Check it under OAuth & Permissions." : /missing_scope/.test(e) ? `Slack app is missing a permission (${String(j?.needed ?? "scope").slice(0, 60)})` : `Slack said ${e.slice(0, 80)}`);
      }
      return j as T;
    }
  }

  async start() {
    const me = await this.api<{ user_id: string; user?: string }>("auth.test");
    this.botId = me.user_id;
    this.stopped = false;
    this.schedule();
    return { botName: me.user ?? "bot" };
  }

  stop() { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private schedule() {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.poll().catch((e) => {
      if (/refused the token/.test(word(e, this.o.token))) { this.stop(); this.d.fatal?.(word(e, this.o.token)); return; }
      this.d.log("error", word(e, this.o.token));
    }).finally(() => this.schedule()); }, this.o.pollMs ?? 3000);
    this.timer.unref?.();
  }

  private async dm(user: string): Promise<string> {
    const known = this.dms.get(user);
    if (known) return known;
    const c = await this.api<{ channel: { id: string } }>("conversations.open", { users: user });
    this.dms.set(user, c.channel.id);
    return c.channel.id;
  }

  private async poll() {
    if (this.busy) return;
    this.busy = true;
    try { await this.pollReactions(); await this.pollText(); } finally { this.busy = false; }
  }

  private async pollReactions() {
    for (const [key, posts] of [...this.open]) {
      for (const p of posts) {
        if (!this.open.has(key)) break;
        const r = await this.api<{ message?: { reactions?: { name: string; users?: string[] }[] } }>("reactions.get", { channel: p.channel, timestamp: p.ts }, true);
        for (const re of r.message?.reactions ?? []) {
          const i = NAMES.indexOf(re.name);
          if (i < 0 || i >= p.n) continue;
          const who = (re.users ?? []).filter((u) => u !== this.botId);
          if (!who.length) continue;
          if (!who.includes(p.user) || !this.d.allow.includes(p.user)) {
            if (!this.said.has(who[0]!)) { this.said.add(who[0]!); this.d.log("refused", `a reaction from a member that is not allowed (${who[0]}); it was ignored`); }
            continue;
          }
          const v = this.d.choose(key, i);
          if (!v.ok) this.d.log("refused", v.why ?? "not done");
          this.open.delete(key);
          return;
        }
      }
    }
  }

  /** "status" from an allowed member. Everything else typed in the DM is ignored (never an instruction, never an answer). */
  private async pollText() {
    for (const user of this.d.allow) {
      const channel = await this.dm(user);
      const oldest = this.seen.get(channel);
      if (!oldest) { this.seen.set(channel, `${Date.now() / 1000}`); continue; } // only what is said after the bridge connects
      const h = await this.api<{ messages?: { user?: string; bot_id?: string; text?: string; ts: string }[] }>("conversations.history", { channel, oldest, limit: 10 }, true);
      for (const m of [...(h.messages ?? [])].sort((a, b) => Number(a.ts) - Number(b.ts))) {
        this.seen.set(channel, m.ts);
        if (m.bot_id || m.user === this.botId) continue;
        if (m.user !== user) { if (m.user && !this.said.has(m.user)) { this.said.add(m.user); this.d.log("refused", `a message from a member that is not allowed (${m.user}); it was ignored`); } continue; }
        if (/^\/?(status|start)\b/i.test(m.text ?? "")) await this.api("chat.postMessage", { channel, text: this.d.status() });
      }
    }
  }

  async sendCard(card: ChatCard) {
    const posts: Posted[] = [];
    const text = `${card.text}\n\nReact to answer:\n${card.options.map((o, i) => `${i + 1}. ${o.label}`).join("\n")}`;
    for (const user of this.d.allow) {
      const channel = await this.dm(user);
      const m = await this.api<{ ts: string }>("chat.postMessage", { channel, text: text.slice(0, 3000) });
      posts.push({ user, channel, ts: m.ts, text, n: card.options.length });
      for (let i = 0; i < card.options.length; i++) await this.api("reactions.add", { channel, timestamp: m.ts, name: NAMES[i] });
    }
    this.open.set(card.key, posts);
    if (this.open.size > 50) this.open.delete(this.open.keys().next().value!);
  }

  async sendText(text: string) { for (const user of this.d.allow) await this.api("chat.postMessage", { channel: await this.dm(user), text: text.slice(0, 3000) }); }

  async resolved(key: string, note: string) {
    const posts = this.open.get(key);
    this.open.delete(key);
    for (const p of posts ?? []) await this.api("chat.update", { channel: p.channel, ts: p.ts, text: `${p.text.split("\n\nReact to answer:")[0]}\n\n${note}` }).catch(() => {});
  }
}
