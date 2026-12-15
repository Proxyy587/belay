// Telegram bridge: the user's own bot, long-polling `getUpdates` outward. Nothing listens. Only a private chat on the allow-list may
// answer, and a tap only resolves a card with an option that card offered (policy.pick); anything else is refused and logged.
import { telegramChatAllowed, type ChatCard } from "./policy";
import type { Transport, TransportDeps } from "./types";

export interface TelegramOptions { token: string; apiBase?: string; /** Seconds a poll may wait (Telegram holds it open). */ pollSeconds?: number }

const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); });
const word = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/bot\d+:[\w-]+/g, "bot<token>").slice(0, 200);

export class Telegram implements Transport {
  private stopped = true;
  private ac = new AbortController();
  private offset = 0;
  private n = 0;
  private tokens = new Map<number, string>();
  private sent = new Map<string, { chat: string; id: number; text: string }[]>();
  private base: string;

  constructor(private o: TelegramOptions, private d: TransportDeps) { this.base = `${o.apiBase ?? "https://api.telegram.org"}/bot${o.token}`; }

  private async api<T = any>(method: string, body: object = {}, signal?: AbortSignal): Promise<T> {
    let res: Response;
    try { res = await this.d.fetch(`${this.base}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal }); }
    catch (e) { throw new Error(`could not reach Telegram: ${word(e)}`); }
    let j: any = null;
    try { j = await res.json(); } catch { /* not JSON */ }
    if (!j?.ok) throw new Error(res.status === 401 ? "Telegram refused the token (401). Check it with @BotFather." : res.status === 409 ? "another program is already reading this bot's messages (409)" : `Telegram said ${res.status}${j?.description ? `: ${String(j.description).slice(0, 120)}` : ""}`);
    return j.result as T;
  }

  async start() {
    const me = await this.api<{ username?: string; first_name?: string }>("getMe");
    this.stopped = false;
    this.ac = new AbortController();
    void this.loop();
    return { botName: me.username ? `@${me.username}` : me.first_name ?? "bot" };
  }

  stop() { this.stopped = true; this.ac.abort(); }

  private async loop() {
    let wait = 1000;
    while (!this.stopped) {
      try {
        const updates = await this.api<any[]>("getUpdates", { offset: this.offset, timeout: this.o.pollSeconds ?? 25, allowed_updates: ["message", "callback_query"] }, this.ac.signal);
        wait = 1000;
        for (const u of updates) {
          this.offset = Math.max(this.offset, Number(u.update_id) + 1);
          try { await this.handle(u); } catch (e) { this.d.log("error", word(e)); }
        }
      } catch (e) {
        if (this.stopped) return;
        // A revoked token never gets better by waiting: stop, and let Settings say so.
        if (/refused the token/.test(word(e))) { this.stopped = true; this.d.fatal?.(word(e)); return; }
        this.d.log("error", word(e));
        await sleep(wait);
        wait = Math.min(wait * 2, 30_000);
      }
    }
  }

  private async handle(u: any) {
    const cq = u.callback_query;
    if (cq) {
      const m = cq.message;
      if (!telegramChatAllowed(m?.chat, this.d.allow)) {
        this.d.log("refused", `a button was tapped from a chat that is not allowed (${String(m?.chat?.type ?? "unknown")} ${String(m?.chat?.id ?? "?")})`);
        await this.api("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
        return;
      }
      const hit = /^(\d{1,9})\.(\d)$/.exec(String(cq.data ?? ""));
      const key = hit ? this.tokens.get(Number(hit[1])) : undefined;
      if (!hit || !key) {
        this.d.log("refused", "a button for a card that is no longer there");
        await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: "That card is not waiting any more." }).catch(() => {});
        return;
      }
      const r = this.d.choose(key, Number(hit[2]));
      await this.api("answerCallbackQuery", { callback_query_id: cq.id, text: r.ok ? "Sent to Belay." : (r.why ?? "Not done.") }).catch(() => {});
      return;
    }
    const msg = u.message;
    if (!msg) return;
    if (!telegramChatAllowed(msg.chat, this.d.allow)) {
      // Never answer a stranger. The chat id goes to the log so the owner can add it on purpose.
      this.d.log("refused", `a message from a chat that is not allowed (${String(msg.chat?.type ?? "unknown")} ${String(msg.chat?.id ?? "?")}); it was ignored`);
      return;
    }
    if (typeof msg.text === "string" && /^\/(status|start)\b/.test(msg.text)) await this.api("sendMessage", { chat_id: msg.chat.id, text: this.d.status() });
    // Any other text is ignored: a chat message is never turned into anything an agent receives.
  }

  async sendCard(card: ChatCard) {
    const n = ++this.n;
    this.tokens.set(n, card.key);
    if (this.tokens.size > 200) this.tokens.delete(this.tokens.keys().next().value!);
    const refs: { chat: string; id: number; text: string }[] = [];
    for (const chat of this.d.allow) {
      const keyboard = card.options.map((o, i) => [{ text: o.label, callback_data: `${n}.${i}` }]);
      const r = await this.api<{ message_id: number }>("sendMessage", { chat_id: chat, text: card.text, reply_markup: { inline_keyboard: keyboard } });
      refs.push({ chat, id: r.message_id, text: card.text });
    }
    this.sent.set(card.key, refs);
    if (this.sent.size > 200) this.sent.delete(this.sent.keys().next().value!);
  }

  async sendText(text: string) { for (const chat of this.d.allow) await this.api("sendMessage", { chat_id: chat, text }); }

  async resolved(key: string, note: string) {
    const refs = this.sent.get(key);
    this.sent.delete(key);
    for (const r of refs ?? []) await this.api("editMessageText", { chat_id: r.chat, message_id: r.id, text: `${r.text}\n\n${note}` }).catch(() => {});
  }
}
