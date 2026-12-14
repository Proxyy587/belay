// Live Codex check (T-02): a real headless belayd (throwaway state dir) driving the user's own real `codex app-server`.
//   bun e2e/live-codex.ts <dir that holds the codex binary> [state dir]
// Steps: detection, streamed text, an approval card that waits (deny, then allow), Stop, restart with the same session, signed-out login error.
// It spends a few cents of Codex usage. It never touches the user's own Belay state. Codex uses its own login (CODEX_HOME) as it does for the
// user; Belay reads no credential file. Model: $CODEX_MODEL (default gpt-6-luna; the account's default may be one it cannot use).
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";

const codexDir = process.argv[2];
if (!codexDir) { console.log("usage: bun e2e/live-codex.ts <dir with codex> [state dir]"); process.exit(2); }
const state = process.argv[3] ?? mkdtempSync(join(tmpdir(), "belay-live-codex-"));
const MODEL = process.env.CODEX_MODEL ?? "gpt-6-luna";
const MODE = "untrusted";
const sock = join(state, "belayd.sock");
const belayd = join(import.meta.dir, "../core/packages/belayd/src/main.ts");

let daemon: ReturnType<typeof Bun.spawn> | null = null;
async function start(): Promise<Client> {
  daemon = Bun.spawn(["bun", belayd, "--headless", "--state-dir", state], { env: { ...process.env, PATH: `${codexDir}:${process.env.PATH}` }, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100; i++) { if (existsSync(sock)) { try { const c = await Client.connect(sock); if ((await c.ask("ping")).type === "pong") return c; } catch { /* not yet */ } } await Bun.sleep(100); }
  throw new Error("belayd did not start");
}
async function stop(c: Client) { c.close(); daemon?.kill(); await daemon?.exited; daemon = null; try { execSync(`rm -f ${JSON.stringify(sock)}`); } catch { /* */ } }

type Row = { name: string; ok: boolean; note: string };
const rows: Row[] = [];
async function step(name: string, fn: () => Promise<string | void>) {
  try { const n = await fn(); rows.push({ name, ok: true, note: n ?? "" }); console.log("PASS", name, n ?? ""); }
  catch (e: any) { rows.push({ name, ok: false, note: String(e?.message ?? e).slice(0, 500) }); console.log("FAIL", name, String(e?.message ?? e).slice(0, 500)); }
}
const must = (b: unknown, why: string) => { if (!b) throw new Error(why); };

// A toy repo, so the work happens in a task's own folder.
const app = mkdtempSync(join(tmpdir(), "belay-codex-toy-"));
mkdirSync(join(app, "src"));
writeFileSync(join(app, "README.md"), "toy\n");
execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -qm init", { cwd: app });

let c = await start();
let ws: any;
const evsOf = (from: number) => c.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data?.event).map((m) => m.data.event);
/** Send one message to Codex and follow the turn. `onApproval` answers cards; `until` ends the wait early (used by Stop). */
async function turn(text: string, o: { onApproval?: (card: any) => "allow" | "deny" | "wait"; account?: string; ms?: number; after?: (events: any[]) => boolean } = {}) {
  const from = c.msgs.length; const seen = new Set<string>(); const cards: any[] = [];
  c.send("agent.send", { workspaceId: ws.id, engine: "codex", text, model: MODEL, mode: MODE, ...(o.account ? { account: o.account } : {}) });
  const t0 = Date.now();
  for (;;) {
    const events = evsOf(from);
    for (const ev of events) {
      if (ev.kind === "approval" && !seen.has(ev.id)) {
        seen.add(ev.id); cards.push(ev);
        const d = o.onApproval?.(ev) ?? "deny";
        if (d !== "wait") { const opt = ev.options.find((x: any) => x.allow === (d === "allow")) ?? ev.options[0]; c.send("agent.approve", { workspaceId: ws.id, approvalId: ev.id, optionId: opt.id }); }
      }
    }
    const done = events.find((e: any) => e.kind === "done");
    if (done) return { done, events, cards, text: events.filter((e: any) => e.kind === "text").map((e: any) => e.text).join("") };
    if (o.after?.(events)) return { done: null, events, cards, text: "" };
    if (Date.now() - t0 > (o.ms ?? 180_000)) throw new Error("turn timeout; events: " + [...new Set(events.map((e: any) => e.kind))].join(","));
    await Bun.sleep(50);
  }
}

await step("Codex is found and signed in (version from its own handshake)", async () => {
  const m = await c.ask("engines.list", {}, "engines.list.result", 30000);
  const cx = m.data.engines.map((e: any) => e.status).find((s: any) => s.id === "codex");
  must(cx?.installed, "codex not found on PATH " + codexDir); must(cx.auth === "signed-in", "codex auth is " + cx.auth);
  return `codex ${cx.version}, ${cx.plan ?? "plan unknown"}`;
});
await step("add a project and a task folder", async () => {
  const p = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
  const w = await c.ask("workspace.create", { projectId: p.data.project.id, title: "Codex live", buddy: "" }, "workspace.create.result", 20000);
  ws = w.data.workspace; must(ws?.id && existsSync(ws.path), JSON.stringify(w.data).slice(0, 200)); return ws.branch;
});
let session = "";
await step("chat: text streams in and the turn ends", async () => {
  const r = await turn("Reply with exactly the one word: pong");
  must(r.done.reason === "end", `ended ${r.done.reason}: ${r.done.message}`);
  must(/pong/i.test(r.text), "no 'pong' in " + JSON.stringify(r.text));
  const st = r.events.find((e: any) => e.kind === "started"); must(st?.engine === "codex" && st.sessionId, "no started event with a session id");
  session = st.sessionId;
  return `"${r.text.trim()}", session ${session.slice(0, 8)}, ${r.events.filter((e: any) => e.kind === "text").length} text pieces, usage ${r.events.some((e: any) => e.kind === "usage")}`;
});
const target = () => join(ws.path, "hello.txt");
await step("approval: a command waits for a card, and Deny leaves no file", async () => {
  let sawWait = false;
  const r = await turn("Run this exact shell command and nothing else: touch hello.txt", {
    onApproval: () => { sawWait = !existsSync(target()); return "deny"; },
  });
  must(r.cards.length >= 1, "no approval card (events: " + [...new Set(r.events.map((e: any) => e.kind))].join(",") + ")");
  must(sawWait, "file existed before the card was answered");
  must(!existsSync(target()), "FILE WAS CREATED despite deny");
  must(r.done.reason === "end", `ended ${r.done.reason}: ${r.done.message}`);
  return `card "${r.cards[0].title}" options ${r.cards[0].options.map((o: any) => o.label + (o.allow ? "+" : "-")).join("|")}`;
});
await step("approval: Allow lets the command run", async () => {
  const r = await turn("Run this exact shell command and nothing else: touch hello.txt", { onApproval: () => "allow" });
  must(r.cards.length >= 1, "no approval card"); must(existsSync(target()), "file was not created after Allow");
  must(r.events.some((e: any) => e.kind === "tool" && e.status === "done"), "no finished tool row");
  return `tool rows: ${r.events.filter((e: any) => e.kind === "tool").map((e: any) => e.title).slice(0, 2).join(" | ")}`;
});
await step("approval: nothing is answered while the card is left open", async () => {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws.id, engine: "codex", text: "Run this exact shell command and nothing else: touch waited.txt", model: MODEL, mode: MODE });
  await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "approval", 120000, from);
  await Bun.sleep(4000);
  must(!existsSync(join(ws.path, "waited.txt")), "the command ran without an answer");
  must(!evsOf(from).some((e: any) => e.kind === "done"), "the turn ended while a card was open");
  c.send("agent.stop", { workspaceId: ws.id });
  const d = await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "done", 60000, from);
  must(!existsSync(join(ws.path, "waited.txt")), "Stop let the command run");
  return `stopped as ${d.data.event.reason}`;
});
await step("Stop: a long turn ends as cancelled", async () => {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws.id, engine: "codex", text: "Count from 1 to 400, one number per line. Do not use tools.", model: MODEL, mode: MODE });
  await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "text", 90000, from);
  c.send("agent.stop", { workspaceId: ws.id });
  const d = await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "done", 60000, from);
  must(d.data.event.reason === "cancelled", "ended " + d.data.event.reason);
  return "cancelled";
});
await step("restart: belayd quits, starts again, the same Codex thread remembers", async () => {
  const r1 = await turn("Remember this secret word: PELICAN-7. Do not use tools. Reply with just OK.");
  must(r1.done.reason === "end", `before restart ended ${r1.done.reason}: ${r1.done.message}`);
  const before = r1.events.find((e: any) => e.kind === "started")?.sessionId ?? session;
  await stop(c); c = await start();
  const r2 = await turn("What was the secret word I told you? Reply with just the word. Do not use tools.");
  must(r2.done.reason === "end", `after restart ended ${r2.done.reason}: ${r2.done.message}`);
  const after = r2.events.find((e: any) => e.kind === "started")?.sessionId;
  must(/PELICAN-7/i.test(r2.text), "forgot: " + JSON.stringify(r2.text));
  must(after === before, `session changed ${before} -> ${after}`);
  return `same session ${String(after).slice(0, 8)}, answered ${JSON.stringify(r2.text.trim())}`;
});
await step("signed out: an empty CODEX_HOME gives errorKind login", async () => {
  // A new account makes an empty profile folder ~/.codex-belaylive (no login in it). It is removed again below, with the runtime files Codex puts in it.
  const folder = join(homedir(), ".codex-belaylive");
  if (existsSync(folder)) throw new Error(folder + " already exists: not touching it");
  const a = await c.ask("accounts.add", { agent: "codex", name: "belaylive" }, "accounts.login");
  const acct = a.data.account; must(acct?.id, "account not added: " + JSON.stringify(a.data).slice(0, 200));
  let r: Awaited<ReturnType<typeof turn>>;
  try { r = await turn("say hi", { account: acct.id, ms: 150_000 }); }
  finally { await c.ask("accounts.remove", { id: acct.id }, "accounts.result"); rmSync(folder, { recursive: true, force: true }); }  // removes only the folder this step created: it refuses to start if one already existed
  must(r.done.reason === "error", `ended ${r.done.reason}`);
  must(r.done.errorKind === "login", `errorKind ${r.done.errorKind}: ${r.done.message}`);
  return `errorKind login after ${r.events.length} events: ${String(r.done.message).slice(0, 80)}`;
});

await stop(c);
const failed = rows.filter((r) => !r.ok);
console.log(`\n${rows.length - failed.length}/${rows.length} passed. state dir ${state}`);
process.exit(failed.length ? 1 : 0);
