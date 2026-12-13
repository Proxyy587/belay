// T-03 live check: an API-key chat survives a belayd restart. No real model or money: a tiny local OpenAI-style server stands in,
// and only answers "what's my name" if the name is really in the messages it was sent. Uses its own temp state dir.
//   bun e2e/live-apikey.ts
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync, spawn } from "node:child_process";
import { Client } from "./client";

const KEY = "sk-e2e-SECRET-4242";
const seenAuth = new Set<string>();
const sse = (t: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\ndata: [DONE]\n\n`);
const fake = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
  seenAuth.add(req.headers.get("authorization") ?? "none");
  const u = new URL(req.url);
  if (u.pathname.endsWith("/models")) return Response.json({ data: [{ id: "fake-gpt-4o" }] });
  const body: any = await req.json();
  const users: string[] = body.messages.filter((m: any) => m.role === "user" && typeof m.content === "string").map((m: any) => m.content);
  const name = users.map((t) => /my name is (\w+)/i.exec(t)?.[1]).filter(Boolean).at(-1);
  const q = users.at(-1)!;
  return sse(/what.?s my name/i.test(q) ? (name ? `Your name is ${name}.` : "I do not know your name.") : `Nice to meet you${name ? `, ${name}` : ""}.`);
} });

const state = mkdtempSync(join(tmpdir(), "belay-apikey-"));
const sock = join(state, "belayd.sock");
let daemon: ReturnType<typeof spawn> | null = null;
async function start() {
  daemon = spawn("bun", [join(import.meta.dir, "../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdio: "ignore", env: { ...process.env, BELAY_SECRETS: "file" } }); // file store: never touches the real Keychain
  for (let i = 0; i < 200 && !existsSync(sock); i++) await Bun.sleep(50);
  return Client.connect(sock);
}
async function stop() { daemon?.kill("SIGTERM"); await Bun.sleep(600); }
async function turn(c: Client, ws: string, engine: string, text: string) {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws, engine, text, model: "fake-gpt-4o", mode: "manual" });
  await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "done", 30000, from);
  const evs = c.msgs.slice(from).filter((m) => m.type === "agent.event").map((m) => m.data.event);
  return { text: evs.filter((e: any) => e.kind === "text").map((e: any) => e.text).join(""), started: evs.find((e: any) => e.kind === "started"), done: evs.find((e: any) => e.kind === "done") };
}
const ok: boolean[] = [];
const check = (name: string, pass: boolean, extra = "") => { ok.push(pass); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };

let c = await start();
const app = mkdtempSync(join(tmpdir(), "belay-apikey-app-"));
writeFileSync(join(app, "a.txt"), "x");
execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -q -m init", { cwd: app });
const added = await c.ask("providers.add", { name: "Fake", kind: "custom", baseUrl: `http://127.0.0.1:${fake.port}/v1`, apiKey: KEY }, "providers.result");
const prov = added.data.providers?.at(-1);
console.log("provider:", prov?.id, prov?.models);
const p = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
const w = await c.ask("workspace.create", { projectId: p.data.project.id, title: "API chat", buddy: "" }, "workspace.create.result", 20000);
const ws = w.data.workspace.id;
const t1 = await turn(c, ws, prov.id, "My name is Ada.");
console.log("turn 1:", JSON.stringify(t1.text), "session", t1.started?.sessionId);
const t2 = await turn(c, ws, prov.id, "What's my name?");
console.log("turn 2:", JSON.stringify(t2.text));
check("same chat answers from its own history before restart", /Ada/.test(t2.text));
c.close(); await stop();

c = await start();
const t3 = await turn(c, ws, prov.id, "What's my name? Answer from what I told you in the first turn.");
console.log("turn 3 (after restart):", JSON.stringify(t3.text), "session", t3.started?.sessionId);
check("after a restart the model still has turn 1", /Ada/.test(t3.text));
check("session id is unchanged after restart", !!t1.started?.sessionId && t1.started.sessionId === t3.started?.sessionId, `${t1.started?.sessionId} vs ${t3.started?.sessionId}`);
check("server saw the key as a bearer token", seenAuth.has(`Bearer ${KEY}`));
c.close(); await stop();

// Where may the key live? Only the 0600 providers key file. Walk every file in the state dir.
const hits: string[] = [];
const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); let st; try { st = statSync(p); } catch { continue; } if (st.isDirectory()) walk(p); else if (st.isFile() && st.size < 50_000_000) { try { if (readFileSync(p).includes(KEY)) hits.push(`${p.slice(state.length)} (${(st.mode & 0o777).toString(8)})`); } catch { /* */ } } } };
walk(state);
console.log("files holding the key:", hits.length ? hits.join(", ") : "none");
check("the key is in one 0600 file only (the provider key store)", hits.length === 1 && hits[0]!.endsWith("(600)"));
const hist = join(state, "api-history");
check("history files exist and are 0600", existsSync(hist) && readdirSync(hist).length > 0 && readdirSync(hist).every((f) => (statSync(join(hist, f)).mode & 0o777) === 0o600), existsSync(hist) ? readdirSync(hist).join(",") : "no api-history folder");
fake.stop(true);
console.log(ok.every(Boolean) ? "ALL OK" : "SOMETHING FAILED");
process.exit(ok.every(Boolean) ? 0 : 1);
