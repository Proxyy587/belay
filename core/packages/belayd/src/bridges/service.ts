// Chat bridges as one service (B-101, ADR 0044): settings on disk (0600, token never leaves belayd), one transport per service,
// the cards that were actually sent, and the single place a chat answer is checked before it reaches the card flow.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, BridgeKind, BridgeLogRow, BridgeRow, BridgesState, NotifyShow } from "@belay/protocol";
import { Discord } from "./discord";
import { buddyAllowed, chatCard, noticeText, pick } from "./policy";
import { Slack } from "./slack";
import { Telegram } from "./telegram";
import type { Fetch, LogWhat, Transport } from "./types";

type Approval = Extract<AgentEvent, { kind: "approval" }>;
interface Saved { enabled: boolean; token: string; allow: string[] }
interface Sent { workspaceId: string; id: string; options: Approval["options"]; at: number }

const CARD_TTL_MS = 10 * 60_000;
const KINDS: BridgeKind[] = ["telegram", "discord", "slack"];
const blank = (): Saved => ({ enabled: false, token: "", allow: [] });
/** Telegram and Discord ids are digits (Telegram groups may start with a minus); a Slack member id is U or W, then letters and digits. */
const ALLOW_ID = /^(-?\d{1,20}|[UW][A-Z0-9]{2,20})$/;

export interface BridgesDeps {
  file: string;
  /** Resolve a card through the one path every remote answer uses (RemoteService.answerCard): it re-checks the option. */
  answer(workspaceId: string, id: string, optionId: string): { ok: boolean; why: string | null };
  status(): string;
  changed(): void;
  fetch?: Fetch;
  apiBase?: Partial<Record<BridgeKind, string>>;
  pollSeconds?: number;
  pollMs?: number;
  /** How long one call to a chat service may take before it counts as unanswered (default 40 s; Telegram holds a poll open for 25). */
  timeoutMs?: number;
  now?: () => number;
}

/** A fetch that gives up after `ms` with a sentence, so a server that accepts the connection and never answers cannot hang a bridge. */
export function withTimeout(f: Fetch, ms: number): Fetch {
  return async (url, init) => {
    const ac = new AbortController();
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; ac.abort(); }, ms);
    const outer = init?.signal;
    const onOuter = () => ac.abort();
    if (outer) { if (outer.aborted) ac.abort(); else outer.addEventListener("abort", onOuter, { once: true }); }
    try { return await f(url, { ...init, signal: ac.signal }); }
    catch (e) { if (timedOut) throw new Error(`no answer within ${Math.max(1, Math.round(ms / 1000))} seconds (the service did not answer)`); throw e; }
    finally { clearTimeout(t); outer?.removeEventListener("abort", onOuter); }
  };
}

export class Bridges {
  private saved: Record<BridgeKind, Saved> = { telegram: blank(), discord: blank(), slack: blank() };
  private off: string[] = [];
  private live = new Map<BridgeKind, Transport>();
  private info = new Map<BridgeKind, { botName: string | null; error: string | null }>();
  private gen = new Map<BridgeKind, number>();
  private sent = new Map<string, Sent>();
  private notes = new Map<string, string>();
  private log: BridgeLogRow[] = [];
  private now: () => number;

  constructor(private d: BridgesDeps) {
    this.now = d.now ?? Date.now;
    if (existsSync(d.file)) {
      try {
        const j = JSON.parse(readFileSync(d.file, "utf8"));
        for (const k of KINDS) {
          const s = j?.[k];
          if (s && typeof s === "object") this.saved[k] = { enabled: s.enabled === true, token: typeof s.token === "string" ? s.token : "", allow: Array.isArray(s.allow) ? s.allow.filter((x: unknown): x is string => typeof x === "string" && ALLOW_ID.test(x)).slice(0, 10) : [] };
        }
        if (Array.isArray(j?.offBuddies)) this.off = j.offBuddies.filter((x: unknown): x is string => typeof x === "string").slice(0, 500);
      } catch { /* unreadable settings are empty settings */ }
    }
    for (const k of KINDS) if (this.saved[k].enabled && this.saved[k].token) void this.connect(k);
  }

  private save() {
    try {
      mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, ...this.saved, offBuddies: this.off }), { mode: 0o600 });
      renameSync(tmp, this.d.file);
      chmodSync(this.d.file, 0o600);
    } catch { /* settings stay in memory */ }
  }

  private note(kind: BridgeKind, what: LogWhat, note: string) {
    const text = note.slice(0, 300), last = this.log[this.log.length - 1];
    // The same line again (a poll failing every few seconds) is one row, moved to now, so it never pushes real events out of the log.
    if (what === "error" && last && last.kind === kind && last.what === what && last.note === text) last.at = this.now();
    else { this.log.push({ at: this.now(), kind, what, note: text }); if (this.log.length > 50) this.log.shift(); }
    this.d.changed();
  }

  private make(kind: BridgeKind): Transport {
    const s = this.saved[kind];
    const mine = this.gen.get(kind) ?? 0;
    const deps = {
      allow: s.allow, fetch: withTimeout(this.d.fetch ?? ((u: string, i?: RequestInit) => fetch(u, i)), this.d.timeoutMs ?? 40_000),
      fatal: (why: string) => {
        if ((this.gen.get(kind) ?? 0) !== mine) return;
        this.live.get(kind)?.stop(); this.live.delete(kind);
        this.info.set(kind, { botName: null, error: why.slice(0, 280) });
        this.note(kind, "error", why);
      },
      choose: (key: string, index: number) => this.choose(kind, key, index),
      status: () => this.d.status(),
      log: (what: LogWhat, note: string) => this.note(kind, what, note),
    };
    if (kind === "telegram") return new Telegram({ token: s.token, apiBase: this.d.apiBase?.telegram, pollSeconds: this.d.pollSeconds }, deps);
    if (kind === "slack") return new Slack({ token: s.token, apiBase: this.d.apiBase?.slack, pollMs: this.d.pollMs }, deps);
    return new Discord({ token: s.token, apiBase: this.d.apiBase?.discord, pollMs: this.d.pollMs }, deps);
  }

  private async connect(kind: BridgeKind) {
    this.disconnect(kind);
    const mine = this.gen.get(kind)!;
    const t = this.make(kind);
    try {
      const { botName } = await t.start();
      // Turned off, replaced or closed while it was connecting: this connection is not wanted.
      if (this.gen.get(kind) !== mine) { t.stop(); return; }
      this.live.set(kind, t);
      this.info.set(kind, { botName, error: null });
    } catch (e) {
      t.stop();
      if (this.gen.get(kind) !== mine) return;
      this.info.set(kind, { botName: null, error: String(e instanceof Error ? e.message : e).slice(0, 280) });
    }
    this.d.changed();
  }

  private disconnect(kind: BridgeKind) { this.gen.set(kind, (this.gen.get(kind) ?? 0) + 1); this.live.get(kind)?.stop(); this.live.delete(kind); }

  /** The one place a chat answer is judged: the card must have been sent to chat, still be waiting, and the option must be one it offered. */
  private choose(kind: BridgeKind, key: string, index: number): { ok: boolean; why: string | null } {
    const c = this.sent.get(key);
    if (c && this.now() - c.at > CARD_TTL_MS) this.sent.delete(key);
    const live = this.sent.get(key);
    const p = pick(live, index);
    if (!p.ok) { this.note(kind, "refused", p.why); return { ok: false, why: p.why }; }
    const label = live!.options[index]!.label;
    this.notes.set(key, `Answered here: ${label}`); // before the answer: resolving may announce itself at once
    const r = this.d.answer(live!.workspaceId, live!.id, p.optionId);
    if (!r.ok) { this.notes.delete(key); this.note(kind, "refused", r.why ?? "not done"); this.sent.delete(key); return r; }
    this.note(kind, "answered", `${label} (${live!.workspaceId})`);
    return { ok: true, why: null };
  }

  state(): BridgesState {
    const row = (k: BridgeKind): BridgeRow => {
      const s = this.saved[k], i = this.info.get(k);
      return { kind: k, enabled: s.enabled, hasToken: s.token !== "", allow: s.allow, running: this.live.has(k), botName: i?.botName ?? null, error: i?.error ?? (s.enabled && !s.token ? "Add a bot token to turn this on." : null) };
    };
    return { type: "bridges.state", bridges: KINDS.map(row), offBuddies: this.off, log: this.log };
  }

  configure(kind: BridgeKind, enabled: boolean, token: string | undefined, allow: string[]) {
    const s = this.saved[kind];
    const bad = allow.filter((x) => !ALLOW_ID.test(x));
    if (bad.length) this.note(kind, "refused", `${bad.slice(0, 3).map((x) => x.slice(0, 30)).join(", ")} ${bad.length === 1 ? "is not an id" : "are not ids"}: ids are digits (Slack: U or W and letters), so ${bad.length === 1 ? "it was" : "they were"} left out`);
    s.enabled = enabled; s.allow = [...new Set(allow.filter((x) => ALLOW_ID.test(x)))].slice(0, 10);
    if (token !== undefined) s.token = token.trim();
    this.save();
    if (enabled && s.token) void this.connect(kind);
    else { this.disconnect(kind); this.info.delete(kind); this.d.changed(); }
  }

  clearToken(kind: BridgeKind) { this.saved[kind] = { ...blank(), allow: this.saved[kind].allow }; this.disconnect(kind); this.info.delete(kind); this.save(); this.d.changed(); }

  setBuddy(buddy: string, off: boolean) {
    this.off = off ? [...new Set([...this.off, buddy])] : this.off.filter((b) => b !== buddy);
    this.save();
    this.d.changed();
  }

  async test(kind: BridgeKind) {
    const t = this.live.get(kind);
    if (!t) { this.note(kind, "error", "not connected: turn it on, add a token and an allowed id first"); return; }
    if (!this.saved[kind].allow.length) { this.note(kind, "error", "add an allowed chat id first"); return; }
    try { await t.sendText("Belay is connected. Approval cards will show up here; tap a button to answer."); this.note(kind, "sent", "test message"); }
    catch (e) { this.note(kind, "error", String(e instanceof Error ? e.message : e)); }
  }

  private targets() { return KINDS.filter((k) => this.live.has(k) && this.saved[k].allow.length > 0); }

  /** An approval the notification policy let through. Sends the same short text the notification shows, plus the card's own buttons. */
  async card(workspaceId: string, ev: Approval, notice: Pick<NotifyShow, "title" | "body">, buddy: string | null) {
    if (!buddyAllowed(buddy, this.off) || ev.options.length === 0) return;
    const key = `${workspaceId}:${ev.id}`;
    const c = chatCard(notice, { workspaceId, id: ev.id, options: ev.options });
    const where = this.targets();
    if (!where.length) return;
    this.sent.set(key, { workspaceId, id: ev.id, options: ev.options, at: this.now() });
    if (this.sent.size > 200) this.sent.delete(this.sent.keys().next().value!);
    for (const k of where) {
      try { await this.live.get(k)!.sendCard(c); this.note(k, "sent", `card for ${workspaceId}`); }
      catch (e) { this.note(k, "error", String(e instanceof Error ? e.message : e)); }
    }
  }

  /** A finished or failed notice the policy let through: plain text, no buttons. */
  async text(notice: Pick<NotifyShow, "title" | "body">, buddy: string | null) {
    if (!buddyAllowed(buddy, this.off)) return;
    const t = noticeText(notice);
    for (const k of this.targets()) {
      try { await this.live.get(k)!.sendText(t); } catch (e) { this.note(k, "error", String(e instanceof Error ? e.message : e)); }
    }
  }

  /** Agent events: when a card sent to chat is answered anywhere, its buttons go away. */
  observe(workspaceId: string, ev: AgentEvent) {
    if (ev.kind !== "approval.resolved") return;
    const key = `${workspaceId}:${ev.id}`;
    if (!this.sent.has(key)) return;
    this.sent.delete(key);
    const note = this.notes.get(key) ?? "Answered in Belay.";
    this.notes.delete(key);
    for (const k of this.targets()) void this.live.get(k)!.resolved(key, note).catch(() => {});
  }

  close() { for (const k of KINDS) this.disconnect(k); }
}
