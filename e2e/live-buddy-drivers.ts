// T-05 live check: a buddy's job description reaches every driver I can run here, the same way, and a provider that is not Ready is refused with a kind.
// Drivers: Claude Code (real `claude`, haiku), an ACP agent (real `opencode`, if installed), an API-key model (a tiny local OpenAI-style server that reports
// the job token it was given). Codex is not installed on the dev Mac: it is covered by the recorded-frame contract test only.
// Real calls cost about a cent each. Uses its own temp state dir, never your real Belay state.
//   bun e2e/live-buddy-drivers.ts [claude] [opencode] [api]       (default: all three)
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { Client } from "./client";

const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ["claude", "opencode", "api"]);
const fake = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname.endsWith("/models")) return Response.json({ data: [{ id: "fake-model" }] });
  const body: any = await req.json();
  const system = body.messages.filter((m: any) => m.role === "system").map((m: any) => String(m.content)).join("\n");
  const token = /[A-Z0-9]+-SAYS/.exec(system)?.[0] ?? "NO-JOB-TOKEN";
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: `${token}: my job is in my system message.` } }] })}\n\ndata: [DONE]\n\n`);
} });

const state = mkdtempSync(join(tmpdir(), "belay-buddy-drivers-"));
const sock = join(state, "belayd.sock");
const daemon = spawn("bun", [join(import.meta.dir, "../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdio: "ignore", env: { ...process.env, BELAY_SECRETS: "file" } });
for (let i = 0; i < 200 && !existsSync(sock); i++) await Bun.sleep(50);
await Bun.sleep(300);
const c = await Client.connect(sock);
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? "   " + extra : ""}`); if (!ok) failed++; };

async function turn(thread: string, engine: string, text: string, model?: string) {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: thread, engine, text, ...(model ? { model } : {}), mode: "manual", effort: "low" });
  const end = await c.wait((m) => (m.type === "agent.event" && m.data?.workspaceId === thread && m.data.event.kind === "done") || (m.type === "agent.refused" && m.data.workspaceId === thread), 120_000, from);
  if (end.type === "agent.refused") return { refused: end.data as { why: string; errorKind?: string }, text: "", done: null as any };
  const evs = c.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data.workspaceId === thread).map((m) => m.data.event);
  return { refused: null, text: evs.filter((e: any) => e.kind === "text").map((e: any) => e.text).join(""), done: end.data.event };
}
const roster = async () => (await c.ask("crew.list", {}, "crew.roster")).data.buddies as any[];

async function oneDriver(label: string, id: string, provider: string, model: string | undefined, tokens: [string, string]) {
  console.log(`\n== ${label} ==`);
  await c.ask("crew.buddy.create", { by: "you", spec: { name: label, sprite: "pip", job: "has a test job", provider, ...(model ? { model } : {}), description: `Every reply you give must begin with the exact token ${tokens[0]}: and then at most ten words. Never use tools.` } }, "crew.roster");
  const a = await turn(id, "claude", "What is your job? Answer in one short line.", model);
  console.log("  reply:", JSON.stringify(a.text.slice(0, 120)), a.refused ? `REFUSED ${a.refused.why}` : a.done?.reason);
  check(!a.refused && a.done?.reason === "end", `${label}: the turn finished`, a.done?.message ?? "");
  check(a.text.includes(tokens[0]), `${label}: the job description reached the model on the first turn`);
  await c.ask("crew.buddy.update", { id, patch: { description: `Every reply you give must begin with the exact token ${tokens[1]}: and then at most ten words. Never use tools.` } }, "crew.roster");
  const b = await turn(id, "claude", "And now, what is your job? One short line.", model);
  console.log("  after edit:", JSON.stringify(b.text.slice(0, 120)));
  check(b.text.includes(tokens[1]) && !b.text.includes(tokens[0]), `${label}: the edited description is used on the next turn`);
  // Rename: the id and the chat stay, the name changes.
  const r = await c.ask("crew.buddy.update", { id, patch: { name: `${label} 2` } }, "crew.roster");
  check((r.data.buddies as any[]).find((x) => x.id === id)?.name === `${label} 2`, `${label}: renamed, id unchanged`);
}

if (want.has("claude")) await oneDriver("Cap claude", "cap-claude", "claude", "haiku", ["CLAUDE-SAYS", "CLAUDE2-SAYS"]);
if (want.has("opencode") && Bun.which("opencode")) await oneDriver("Cap opencode", "cap-opencode", "opencode", undefined, ["OPENCODE-SAYS", "OPENCODE2-SAYS"]);
else if (want.has("opencode")) console.log("\n== opencode: not installed here, skipped ==");
if (want.has("api")) {
  const added = await c.ask("providers.add", { name: "FakeApi", kind: "custom", baseUrl: `http://127.0.0.1:${fake.port}/v1`, apiKey: "sk-live-buddy-test" }, "providers.result");
  const prov = (added.data.providers as any[]).at(-1);
  await oneDriver("Cap api", "cap-api", prov.id, "fake-model", ["API-SAYS", "API2-SAYS"]);
}

// A provider that is not Ready: refused at once with a kind, not a hang.
console.log("\n== provider not Ready ==");
await c.ask("crew.buddy.create", { by: "you", spec: { name: "Cap codex", sprite: "fig", job: "j", provider: "codex", description: "Be the captain." } }, "crew.roster");
const t0 = Date.now();
const nr = await turn("cap-codex", "claude", "hello");
const codexInstalled = Bun.which("codex");
if (!codexInstalled) {
  console.log("  refused:", JSON.stringify(nr.refused));
  check(!!nr.refused && nr.refused.errorKind === "not-started" && Date.now() - t0 < 5000, "Codex missing: refused within 5 s with errorKind not-started");
} else console.log("  codex is installed here, so this case was skipped");

console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
c.close(); daemon.kill("SIGTERM"); fake.stop();
process.exit(failed ? 1 : 0);
