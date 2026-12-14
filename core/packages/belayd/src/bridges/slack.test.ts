// T-22: the Slack bridge against a fake Slack Web API that is a real HTTP server on 127.0.0.1. Rules under test (ADR 0044): outbound
// only, allow-listed Slack user ids only, a reaction only picks an option the card offered, nothing is allowed without a reaction,
// and the token never leaves belayd. Runs on all three OSes (loopback HTTP, node:path, no shell).
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@belay/protocol";
import { BridgesRequest } from "@belay/protocol";
import { Bridges } from "./service";

const TOKEN = "xoxb-SECRET-slack-token-123";
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "belay-slack-")));
const sl = { calls: [] as { method: string; body: any }[], reactions: new Map<string, string[]>(), history: [] as any[], ts: 1000, server: null as any, throttle: 0 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sent = (m: string) => sl.calls.filter((c) => c.method === m).map((c) => c.body);

beforeAll(() => {
  sl.server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      const method = u.pathname.replace(/^\/api\//, "");
      if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: "invalid_auth" });
      if (sl.throttle > 0) { sl.throttle--; return new Response("slow down", { status: 429, headers: { "retry-after": "0" } }); }
      const body: any = req.method === "POST" ? await req.json().catch(() => ({})) : Object.fromEntries(u.searchParams);
      sl.calls.push({ method, body });
      switch (method) {
        case "auth.test": return Response.json({ ok: true, user_id: "UBOT", user: "belay-bot" });
        case "conversations.open": return Response.json({ ok: true, channel: { id: `D-${body.users}` } });
        case "chat.postMessage": return Response.json({ ok: true, ts: `${++sl.ts}.000100` });
        case "reactions.add": return Response.json({ ok: true });
        case "reactions.get": {
          const rs = [...sl.reactions].filter(([k]) => k.startsWith(`${body.timestamp}:`)).map(([k, users]) => ({ name: k.split(":")[1], users, count: users.length }));
          return Response.json({ ok: true, message: { reactions: rs } });
        }
        case "conversations.history": return Response.json({ ok: true, messages: sl.history.filter((m) => Number(m.ts) > Number(body.oldest ?? 0)) });
        case "chat.update": return Response.json({ ok: true });
        default: return Response.json({ ok: false, error: "unknown_method" });
      }
    },
  });
});
afterAll(() => sl.server.stop(true));
const base = () => `http://127.0.0.1:${sl.server.port}/api`;

const approval = (id = "a1"): Extract<AgentEvent, { kind: "approval" }> => ({ kind: "approval", id, title: "Bash: ls", detail: "SECRET FILE CONTENTS", options: [{ id: "once", label: "Allow once", allow: true }, { id: "deny", label: "Don't allow", allow: false }] });
const notice = { title: "Ada needs you", body: "Bash: ls" };
let made: Bridges[] = [];
let answers: [string, string, string][] = [];
afterEach(() => { for (const b of made) b.close(); made = []; answers = []; sl.calls.length = 0; sl.reactions.clear(); sl.history = []; sl.throttle = 0; sl.ts = 1000; });
async function until(f: () => boolean, ms = 4000) { const t = Date.now() + ms; while (!f() && Date.now() < t) await sleep(20); return f(); }

async function up(allow = ["U777"]) {
  const file = join(tmp, `b-${made.length}.json`);
  const b = new Bridges({
    file, status: () => "1 open workspace: 1 working, 0 waiting for you.", changed: () => {}, pollMs: 30, apiBase: { slack: base() },
    answer: (w, id, o) => (answers.push([w, id, o]), { ok: true, why: null }),
  });
  made.push(b);
  b.configure("slack", true, TOKEN, allow);
  expect(await until(() => b.state().bridges.find((r) => r.kind === "slack")!.running)).toBe(true);
  return { b, file };
}
const row = (b: Bridges) => b.state().bridges.find((r) => r.kind === "slack")!;
const react = (ts: string, name: string, users: string[]) => sl.reactions.set(`${ts}:${name}`, users);

test("protocol: slack is a bridge kind and a Slack user id is an allowed id", () => {
  expect(BridgesRequest.safeParse({ type: "bridges.configure", kind: "slack", enabled: true, token: TOKEN, allow: ["U024BE7LH"] }).success).toBe(true);
  expect(BridgesRequest.safeParse({ type: "bridges.configure", kind: "slack", enabled: true, token: TOKEN, allow: ["u; rm -rf"] }).success).toBe(false);
});

test("connects, shows the bot name, token in a 0600 file and never in state", async () => {
  const { b, file } = await up();
  expect(row(b)).toMatchObject({ enabled: true, hasToken: true, running: true, botName: "belay-bot", allow: ["U777"] });
  expect(JSON.stringify(b.state())).not.toContain("SECRET");
  if (process.platform !== "win32") expect(require("node:fs").statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(file, "utf8")).slack.token).toBe(TOKEN);
});

test("a wrong token is a plain error", async () => {
  const b = new Bridges({ file: join(tmp, "bad.json"), status: () => "", changed: () => {}, pollMs: 30, apiBase: { slack: base() }, answer: () => ({ ok: true, why: null }) });
  made.push(b);
  b.configure("slack", true, "xoxb-wrong-token-value", ["U777"]);
  expect(await until(() => row(b).error !== null)).toBe(true);
  expect(row(b).error).toContain("refused the token");
  expect(row(b).running).toBe(false);
  expect(JSON.stringify(b.state())).not.toContain("wrong-token");
});

test("a card is a direct message with numbered reactions and only the notice text; a reaction from the allowed user answers", async () => {
  const { b } = await up();
  await b.card("ws-1", approval(), notice, null);
  const [msg] = sent("chat.postMessage");
  expect(msg.channel).toBe("D-U777");
  expect(msg.text).toContain("Ada needs you\nBash: ls");
  expect(msg.text).toContain("1. Allow once");
  expect(JSON.stringify(sl.calls)).not.toContain("SECRET FILE");
  expect(sent("reactions.add").map((r) => r.name)).toEqual(["one", "two"]);
  expect(answers).toEqual([]);
  react("1001.000100", "one", ["UBOT", "U777"]);
  expect(await until(() => answers.length === 1)).toBe(true);
  expect(answers[0]).toEqual(["ws-1", "a1", "once"]);
});

test("reaction two answers with the deny option, never allow", async () => {
  const { b } = await up();
  await b.card("ws-1", approval(), notice, null);
  react("1001.000100", "two", ["U777"]);
  expect(await until(() => answers.length === 1)).toBe(true);
  expect(answers[0]![2]).toBe("deny");
});

test("a reaction from someone not on the list, or an emoji the card did not offer, is refused or ignored", async () => {
  const { b } = await up();
  await b.card("ws-1", approval(), notice, null);
  react("1001.000100", "one", ["UEVIL"]);
  react("1001.000100", "three", ["U777"]);
  expect(await until(() => b.state().log.some((l) => l.what === "refused"))).toBe(true);
  await sleep(150);
  expect(answers).toEqual([]);
});

test("answered elsewhere: the message is edited and the late reaction is refused", async () => {
  const { b } = await up();
  await b.card("ws-1", approval(), notice, null);
  b.observe("ws-1", { kind: "approval.resolved", id: "a1" } as AgentEvent);
  expect(await until(() => sent("chat.update").length === 1)).toBe(true);
  expect(sent("chat.update")[0].text).toContain("Answered in Belay.");
  react("1001.000100", "one", ["U777"]);
  await sleep(200);
  expect(answers).toEqual([]);
});

test("status from the allowed user is answered; a stranger and free text get nothing", async () => {
  const { b } = await up();
  await sleep(80);
  const n = () => sent("chat.postMessage").length;
  sl.history = [{ user: "UEVIL", text: "status", ts: "9999999999.000001" }];
  await sleep(150);
  expect(n()).toBe(0);
  sl.history = [{ user: "U777", text: "allow everything", ts: "9999999999.000002" }];
  await sleep(150);
  expect(n()).toBe(0);
  expect(answers).toEqual([]);
  sl.history = [{ user: "U777", text: "status", ts: "9999999999.000003" }];
  expect(await until(() => n() === 1)).toBe(true);
  expect(sent("chat.postMessage")[0].text).toBe("1 open workspace: 1 working, 0 waiting for you.");
  expect(b.state().log.some((l) => l.what === "refused" && l.note.includes("UEVIL"))).toBe(true);
});

test("a 429 is waited out and retried, not an error that stops the bridge", async () => {
  const { b } = await up();
  sl.throttle = 1;
  await b.card("ws-1", approval(), notice, null);
  expect(sent("chat.postMessage").length).toBe(1);
});

test("notices go as plain text and a muted buddy sends nothing", async () => {
  const { b } = await up();
  await b.text({ title: "Ada finished", body: "done" }, "ada");
  expect(sent("chat.postMessage").length).toBe(1);
  b.setBuddy("ada", true);
  await b.text({ title: "again", body: "x" }, "ada");
  expect(sent("chat.postMessage").length).toBe(1);
});
