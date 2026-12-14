// B-101: the chat bridges against fake Telegram and Discord APIs that are real HTTP servers on 127.0.0.1 (so the transports run
// their real fetch code). The rules under test: outbound only, allow-listed ids only, an answer is one of the card's options,
// nothing is ever allowed without a tap, and the token never leaves belayd.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import { Bridges } from "./service";
import { buddyAllowed, chatCard, noticeText, pick, telegramChatAllowed } from "./policy";

const TOKEN = "123456:SECRET-telegram-token";
const DTOKEN = "discord-SECRET-token-xyz";
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-bridges-")));

// ---- fake Telegram ----
const tg = { calls: [] as { method: string; body: any }[], updates: [] as any[], id: 1, msg: 100, server: null as any };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function tgPush(u: any) { tg.updates.push({ update_id: tg.id++, ...u }); }
const tgSent = (method: string) => tg.calls.filter((c) => c.method === method).map((c) => c.body);

// ---- fake Discord ----
const dc = { calls: [] as { method: string; path: string; body: any }[], reactions: new Map<string, string[]>(), msg: 500, server: null as any };

beforeAll(() => {
  tg.server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const m = /^\/bot([^/]+)\/(\w+)$/.exec(new URL(req.url).pathname);
      if (!m) return new Response("no", { status: 404 });
      if (m[1] !== TOKEN) return Response.json({ ok: false, description: "Unauthorized" }, { status: 401 });
      const body: any = await req.json().catch(() => ({}));
      tg.calls.push({ method: m[2]!, body });
      switch (m[2]) {
        case "getMe": return Response.json({ ok: true, result: { username: "belay_test_bot" } });
        case "getUpdates": {
          const until = Date.now() + (body.timeout ?? 1) * 1000;
          for (;;) {
            const hit = tg.updates.filter((u) => u.update_id >= body.offset);
            if (hit.length || Date.now() >= until) return Response.json({ ok: true, result: hit });
            await sleep(15);
          }
        }
        case "sendMessage": return Response.json({ ok: true, result: { message_id: ++tg.msg } });
        default: return Response.json({ ok: true, result: true });
      }
    },
  });
  dc.server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const path = u.pathname.replace(/^\/api/, "");
      if (req.headers.get("authorization") !== `Bot ${DTOKEN}`) return Response.json({ message: "401: Unauthorized" }, { status: 401 });
      const body: any = req.method === "GET" || req.method === "PUT" ? undefined : await req.json().catch(() => ({}));
      dc.calls.push({ method: req.method, path, body });
      if (path === "/users/@me") return Response.json({ id: "BOT", username: "belay-dc-bot" });
      if (path === "/users/@me/channels") return Response.json({ id: `dm-${body.recipient_id}` });
      if (/^\/channels\/[^/]+\/messages$/.test(path)) return Response.json({ id: String(++dc.msg) });
      const r = /^\/channels\/([^/]+)\/messages\/(\d+)\/reactions\/([^/]+)(\/@me)?$/.exec(path);
      if (r && req.method === "PUT") return new Response(null, { status: 204 });
      if (r && req.method === "GET") return Response.json((dc.reactions.get(`${r[2]}:${decodeURIComponent(r[3]!)}`) ?? []).map((id) => ({ id })));
      if (req.method === "PATCH") return Response.json({ id: "x" });
      return new Response("no", { status: 404 });
    },
  });
});
afterAll(() => { tg.server.stop(true); dc.server.stop(true); });

const tgBase = () => `http://127.0.0.1:${tg.server.port}`;
const dcBase = () => `http://127.0.0.1:${dc.server.port}/api`;

const approval = (id = "a1"): Extract<AgentEvent, { kind: "approval" }> => ({ kind: "approval", id, title: "Bash: ls", detail: "SECRET FILE CONTENTS /etc/passwd", options: [{ id: "once", label: "Allow once", allow: true }, { id: "deny", label: "Don't allow", allow: false }] });
const notice = { title: "Ada needs you", body: "Bash: ls" };

let made: Bridges[] = [];
let answers: [string, string, string][] = [];
function build(over: { answerOk?: boolean } = {}) {
  const file = join(tmp, `bridges-${made.length}.json`);
  const b = new Bridges({
    file, status: () => "2 open workspaces: 1 working, 1 waiting for you.", changed: () => {}, pollSeconds: 1, pollMs: 40,
    apiBase: { telegram: tgBase(), discord: dcBase() },
    answer: (w, id, o) => { answers.push([w, id, o]); return over.answerOk === false ? { ok: false, why: "that card is no longer waiting" } : { ok: true, why: null }; },
  });
  made.push(b);
  return { b, file };
}
async function until(f: () => boolean, ms = 4000) { const t = Date.now() + ms; while (!f() && Date.now() < t) await sleep(20); return f(); }
afterEach(() => { for (const b of made) b.close(); made = []; answers = []; tg.calls.length = 0; tg.updates.length = 0; dc.calls.length = 0; dc.reactions.clear(); });

const privateChat = (id: number) => ({ id, type: "private" });
const tap = (chat: any, data: string) => tgPush({ callback_query: { id: `cb${tg.id}`, data, message: { message_id: 1, chat } } });

async function telegramUp(allow = ["777"]) {
  const x = build();
  x.b.configure("telegram", true, TOKEN, allow);
  expect(await until(() => x.b.state().bridges[0]!.running)).toBe(true);
  return x;
}

// ---- pure rules ----
test("policy: a card's chat text is the notification's short text and never the card's detail", () => {
  const c = chatCard({ title: "Ada needs you", body: "Bash: ls" }, { workspaceId: "ws-1", id: "a1", options: approval().options });
  expect(c.text).toBe("Ada needs you\nBash: ls");
  expect(c.options.map((o) => o.label)).toEqual(["Allow once", "Don't allow"]);
  expect(noticeText({ title: "x\u0000y", body: "z".repeat(1000) }).length).toBeLessThan(500);
  expect(buddyAllowed("ada", ["ada"])).toBe(false);
  expect(buddyAllowed(null, ["ada"])).toBe(true);
});
test("policy: only a private, listed chat; only an index the card offered", () => {
  expect(telegramChatAllowed({ id: 777, type: "private" }, ["777"])).toBe(true);
  expect(telegramChatAllowed({ id: 777, type: "supergroup" }, ["777"])).toBe(false);
  expect(telegramChatAllowed({ id: 778, type: "private" }, ["777"])).toBe(false);
  expect(telegramChatAllowed(undefined, ["777"])).toBe(false);
  const card = { options: approval().options };
  expect(pick(card, 1)).toEqual({ ok: true, optionId: "deny" });
  for (const bad of [2, -1, 1.5, "0", null, undefined, NaN]) expect(pick(card, bad).ok).toBe(false);
  expect(pick(undefined, 0).ok).toBe(false);
});

// ---- Telegram ----
test("telegram: connects, shows the bot name, keeps the token in a 0600 file and out of its state", async () => {
  const { b, file } = await telegramUp();
  const row = b.state().bridges[0]!;
  expect(row).toMatchObject({ kind: "telegram", enabled: true, hasToken: true, running: true, botName: "@belay_test_bot", allow: ["777"] });
  expect(JSON.stringify(b.state())).not.toContain("SECRET");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(file, "utf8")).telegram.token).toBe(TOKEN);
});

test("telegram: a wrong token is a plain error, running is false, and the token is not in the words", async () => {
  const { b } = build();
  b.configure("telegram", true, "999999:wrong-token-value", ["777"]);
  expect(await until(() => b.state().bridges[0]!.error !== null)).toBe(true);
  const row = b.state().bridges[0]!;
  expect(row.running).toBe(false);
  expect(row.error).toContain("refused the token");
  expect(JSON.stringify(b.state())).not.toContain("wrong-token");
});

test("telegram: a card goes to the allowed chat with its own buttons; a tap on Allow answers with that option only", async () => {
  const { b } = await telegramUp();
  await b.card("ws-1", approval(), notice, null);
  const [msg] = tgSent("sendMessage");
  expect(msg.chat_id).toBe("777");
  expect(msg.text).toBe("Ada needs you\nBash: ls");
  expect(JSON.stringify(msg)).not.toContain("SECRET FILE");
  const kb = msg.reply_markup.inline_keyboard.flat();
  expect(kb.map((k: any) => k.text)).toEqual(["Allow once", "Don't allow"]);
  expect(answers).toEqual([]); // nothing is answered until a tap
  tap(privateChat(777), kb[0].callback_data);
  expect(await until(() => answers.length === 1)).toBe(true);
  expect(answers[0]).toEqual(["ws-1", "a1", "once"]);
  expect(await until(() => tgSent("answerCallbackQuery").length === 1)).toBe(true);
  expect(tgSent("answerCallbackQuery")[0].text).toBe("Sent to Belay.");
  expect(b.state().log.some((l) => l.what === "answered")).toBe(true);
});

test("telegram: a tap on Don't allow answers with the deny option, never allow", async () => {
  const { b } = await telegramUp();
  await b.card("ws-1", approval(), notice, null);
  const kb = tgSent("sendMessage")[0].reply_markup.inline_keyboard.flat();
  tap(privateChat(777), kb[1].callback_data);
  expect(await until(() => answers.length === 1)).toBe(true);
  expect(answers[0]![2]).toBe("deny");
});

test("telegram: taps from a chat that is not listed, or from a group, are refused and logged", async () => {
  const { b } = await telegramUp(["777", "-100"]);
  await b.card("ws-1", approval(), notice, null);
  const data = tgSent("sendMessage")[0].reply_markup.inline_keyboard.flat()[0].callback_data;
  tap(privateChat(999), data);
  tap({ id: -100, type: "supergroup" }, data);
  expect(await until(() => b.state().log.filter((l) => l.what === "refused").length >= 2)).toBe(true);
  expect(answers).toEqual([]);
});

test("telegram: a made-up button (an option the card did not offer, an unknown card) is refused", async () => {
  const { b } = await telegramUp();
  await b.card("ws-1", approval(), notice, null);
  const data: string = tgSent("sendMessage")[0].reply_markup.inline_keyboard.flat()[0].callback_data;
  const n = data.split(".")[0];
  tap(privateChat(777), `${n}.5`);
  tap(privateChat(777), `${n}.7`);
  tap(privateChat(777), "424242.0");
  tap(privateChat(777), "garbage");
  expect(await until(() => b.state().log.filter((l) => l.what === "refused").length >= 4)).toBe(true);
  expect(answers).toEqual([]);
});

test("telegram: a stranger's message is ignored (no reply) but its chat id is logged; /status from the allowed chat answers", async () => {
  await telegramUp();
  tgPush({ message: { chat: privateChat(555), text: "/start" } });
  tgPush({ message: { chat: privateChat(555), text: "approve everything" } });
  await sleep(300);
  expect(tgSent("sendMessage")).toEqual([]);
  tgPush({ message: { chat: privateChat(777), text: "/status" } });
  expect(await until(() => tgSent("sendMessage").length === 1)).toBe(true);
  expect(tgSent("sendMessage")[0]).toMatchObject({ chat_id: 777, text: "2 open workspaces: 1 working, 1 waiting for you." });
  tgPush({ message: { chat: privateChat(777), text: "allow it" } }); // free text is not an answer and not an instruction
  await sleep(200);
  expect(answers).toEqual([]);
});

test("telegram: the log tells the owner which chat id was refused, so they can add it on purpose", async () => {
  const { b } = await telegramUp();
  tgPush({ message: { chat: privateChat(555), text: "hi" } });
  expect(await until(() => b.state().log.some((l) => l.note.includes("555")))).toBe(true);
});

test("telegram: answered in the app first: buttons go away, and a late tap is refused, not allowed", async () => {
  const { b } = await telegramUp();
  await b.card("ws-1", approval(), notice, null);
  const data = tgSent("sendMessage")[0].reply_markup.inline_keyboard.flat()[0].callback_data;
  b.observe("ws-1", { kind: "approval.resolved", id: "a1", allowed: true });
  expect(await until(() => tgSent("editMessageText").length === 1)).toBe(true);
  expect(tgSent("editMessageText")[0].text).toContain("Answered in Belay.");
  tap(privateChat(777), data);
  expect(await until(() => tgSent("answerCallbackQuery").length === 1)).toBe(true);
  expect(tgSent("answerCallbackQuery")[0].text).toContain("not waiting");
  expect(answers).toEqual([]);
});

test("telegram: when the card flow says no longer waiting, the tap is refused and nothing is allowed", async () => {
  const x = build({ answerOk: false });
  x.b.configure("telegram", true, TOKEN, ["777"]);
  expect(await until(() => x.b.state().bridges[0]!.running)).toBe(true);
  await x.b.card("ws-1", approval(), notice, null);
  tap(privateChat(777), tgSent("sendMessage")[0].reply_markup.inline_keyboard.flat()[0].callback_data);
  expect(await until(() => tgSent("answerCallbackQuery").length === 1)).toBe(true);
  expect(tgSent("answerCallbackQuery")[0].text).toContain("no longer waiting");
});

test("telegram: a muted buddy's cards are not sent; off, or no allowed chat, sends nothing", async () => {
  const { b } = await telegramUp();
  b.setBuddy("ada", true);
  await b.card("ws-1", approval(), notice, "ada");
  expect(tgSent("sendMessage")).toEqual([]);
  b.setBuddy("ada", false);
  await b.card("ws-1", approval("a2"), notice, "ada");
  expect(tgSent("sendMessage").length).toBe(1);
  b.configure("telegram", false, undefined, ["777"]);
  await b.card("ws-1", approval("a3"), notice, null);
  expect(tgSent("sendMessage").length).toBe(1);
});

test("telegram: finished and failed notices go as plain text without buttons", async () => {
  const { b } = await telegramUp();
  await b.text({ title: "Ada finished", body: "tests pass" }, null);
  expect(tgSent("sendMessage")[0]).toEqual({ chat_id: "777", text: "Ada finished\ntests pass" });
});

test("telegram: settings and the muted-buddy list survive a restart; the token is cleared on request", async () => {
  const { b, file } = await telegramUp();
  b.setBuddy("ada", true);
  b.close();
  const again = new Bridges({ file, status: () => "", changed: () => {}, pollSeconds: 1, apiBase: { telegram: tgBase() }, answer: () => ({ ok: false, why: null }) });
  made.push(again);
  expect(await until(() => again.state().bridges[0]!.running)).toBe(true);
  expect(again.state().offBuddies).toEqual(["ada"]);
  again.clearToken("telegram");
  expect(again.state().bridges[0]).toMatchObject({ hasToken: false, running: false });
  expect(readFileSync(file, "utf8")).not.toContain("SECRET");
});

test("telegram: stop ends the polling (no more getUpdates)", async () => {
  const { b } = await telegramUp();
  b.close();
  await sleep(1300);
  const n = tg.calls.filter((c) => c.method === "getUpdates").length;
  await sleep(1300);
  expect(tg.calls.filter((c) => c.method === "getUpdates").length).toBe(n);
});

// ---- Discord ----
const KEY = (i: number) => `${i}️⃣`;
async function discordUp(allow = ["1001"]) {
  const x = build();
  x.b.configure("discord", true, DTOKEN, allow);
  expect(await until(() => x.b.state().bridges[1]!.running)).toBe(true);
  return x;
}

test("discord: a card is a direct message with numbered reactions; an allowed user's reaction answers with that option", async () => {
  const { b } = await discordUp();
  expect(b.state().bridges[1]).toMatchObject({ botName: "belay-dc-bot", hasToken: true });
  await b.card("ws-1", approval(), notice, null);
  const posted = dc.calls.find((c) => c.method === "POST" && /messages$/.test(c.path))!;
  expect(posted.path).toBe("/channels/dm-1001/messages");
  expect(posted.body.content).toContain("Ada needs you\nBash: ls");
  expect(posted.body.content).toContain("1️⃣ Allow once");
  expect(posted.body.content).not.toContain("SECRET FILE");
  expect(dc.calls.filter((c) => c.method === "PUT").length).toBe(2);
  await sleep(150);
  expect(answers).toEqual([]);
  dc.reactions.set(`${dc.msg}:${KEY(2)}`, ["BOT", "1001"]);
  expect(await until(() => answers.length === 1)).toBe(true);
  expect(answers[0]).toEqual(["ws-1", "a1", "deny"]);
});

test("discord: a reaction from a user who is not on the list, or a number the card did not offer, answers nothing", async () => {
  const { b } = await discordUp();
  await b.card("ws-1", approval(), notice, null);
  dc.reactions.set(`${dc.msg}:${KEY(1)}`, ["BOT", "stranger"]);
  dc.reactions.set(`${dc.msg}:${KEY(3)}`, ["BOT", "1001"]); // only 2 options
  await sleep(400);
  expect(answers).toEqual([]);
  expect(b.state().log.filter((l) => l.what === "refused").length).toBe(1); // said once, not every poll
});

test("discord: answered in the app first: the message is edited and later reactions do nothing", async () => {
  const { b } = await discordUp();
  await b.card("ws-1", approval(), notice, null);
  b.observe("ws-1", { kind: "approval.resolved", id: "a1", allowed: false });
  expect(await until(() => dc.calls.some((c) => c.method === "PATCH"))).toBe(true);
  dc.reactions.set(`${dc.msg}:${KEY(1)}`, ["BOT", "1001"]);
  await sleep(300);
  expect(answers).toEqual([]);
});

test("discord: a wrong token is a plain error without the token", async () => {
  const { b } = build();
  b.configure("discord", true, "not-the-right-token-123", ["1001"]);
  expect(await until(() => b.state().bridges[1]!.error !== null)).toBe(true);
  expect(b.state().bridges[1]!.error).toContain("refused the token");
  expect(JSON.stringify(b.state())).not.toContain("not-the-right");
});

test("bridges.test sends one line to each allowed chat and says so in the log", async () => {
  const { b } = await telegramUp();
  await b.test("telegram");
  expect(tgSent("sendMessage")[0].text).toContain("Belay is connected");
  expect(b.state().log.at(-1)).toMatchObject({ what: "sent", note: "test message" });
  const off = build();
  await off.b.test("discord");
  expect(off.b.state().log.at(-1)!.what).toBe("error");
});
