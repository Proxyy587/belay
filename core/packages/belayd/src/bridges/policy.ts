// What may leave for a chat, and who may answer from one. Pure, so the rules are tested without a network (ADR 0044).
import type { NotifyShow, RemoteCard } from "@belay/protocol";

export const MAX_TITLE = 120;
export const MAX_BODY = 300;
export const MAX_LABEL = 40;

const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The words sent to a chat for a notice: exactly the notification's title and short body, nothing from the card's detail. */
export function noticeText(n: Pick<NotifyShow, "title" | "body">): string {
  const body = cut(clean(n.body), MAX_BODY);
  return body ? `${cut(clean(n.title), MAX_TITLE)}\n${body}` : cut(clean(n.title), MAX_TITLE);
}

export interface ChatCard { key: string; text: string; options: { label: string; allow: boolean }[] }

/** A waiting approval as a chat message plus its buttons, in the order the card offers them. The button numbers index `card.options`. */
export function chatCard(notice: Pick<NotifyShow, "title" | "body">, card: Pick<RemoteCard, "workspaceId" | "id" | "options">): ChatCard {
  return { key: `${card.workspaceId}:${card.id}`, text: noticeText(notice), options: card.options.slice(0, 8).map((o) => ({ label: cut(clean(o.label) || "Option", MAX_LABEL), allow: o.allow })) };
}

/** Per-buddy switch. A card with no buddy (a plain workspace) is never held back by it. */
export const buddyAllowed = (buddy: string | null | undefined, off: string[]) => !buddy || !off.includes(buddy);

/** Telegram: a private chat whose id is on the list. A group id, a channel, or any other chat is refused even when listed. */
export function telegramChatAllowed(chat: { id?: unknown; type?: unknown } | undefined, allow: string[]): boolean {
  return !!chat && chat.type === "private" && (typeof chat.id === "number" || typeof chat.id === "string") && allow.includes(String(chat.id));
}

/** The rule every transport shares. `index` is what the person picked on the keyboard; only an option the card offered resolves. */
export function pick(card: Pick<RemoteCard, "options"> | undefined, index: unknown): { ok: true; optionId: string } | { ok: false; why: string } {
  if (!card) return { ok: false, why: "that card is not waiting" };
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= Math.min(card.options.length, 8)) return { ok: false, why: "not one of the card's options" };
  return { ok: true, optionId: card.options[index]!.id };
}
