import type { BridgeLogRow } from "@belay/protocol";
import type { ChatCard } from "./policy";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type LogWhat = BridgeLogRow["what"];

export interface TransportDeps {
  /** Who may answer: Telegram private chat ids, Discord user ids. */
  allow: string[];
  fetch: Fetch;
  /** The person tapped option `index` on card `key`. The service decides; the transport only reports and shows the verdict. */
  choose(key: string, index: number): { ok: boolean; why: string | null };
  /** A short status line for /status in an allow-listed chat. */
  status(): string;
  log(what: LogWhat, note: string): void;
  /** The service refused this bot for good (a revoked token): stop retrying and show the sentence in Settings. */
  fatal?(why: string): void;
}

/** One outbound-only connection to a chat service. Nothing listens; every call is Belay asking out. */
export interface Transport {
  /** Check the token, then begin watching for answers. Throws with a plain sentence when the token or network is wrong. */
  start(): Promise<{ botName: string }>;
  stop(): void;
  sendCard(card: ChatCard): Promise<void>;
  sendText(text: string): Promise<void>;
  /** The card was answered elsewhere (in the app, or by another device): take its buttons away. */
  resolved(key: string, note: string): Promise<void>;
}
