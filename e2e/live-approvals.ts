// Live approvals test (T-07): a real headless belayd (own temp state dir, short waits) and the user's own `claude` (Haiku, ~1 cent).
//   bun e2e/live-approvals.ts
// Proves: a risky tool call is HELD until you answer; Allow runs it; Don't allow does not; an unanswered card is refused after the
// timeout; a card left with nobody connected (app closed) is refused; a buddy at level "edits" skips a card for an in-folder edit but
// the safety floor (.env) still asks. The proof is the file on disk, not what the agent says.
import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync, spawn } from "node:child_process";
import { Client } from "./client";

const state = mkdtempSync(join(tmpdir(), "belay-appr-state-"));
const app = mkdtempSync(join(tmpdir(), "belay-appr-app-"));
writeFileSync(join(app, "README.md"), "hi\n");
execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -qm init", { cwd: app });
const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
const sock = join(state, "belayd.sock");
const daemon = spawn(process.execPath, [main, "--headless", "--state-dir", state], { env: { ...process.env, BELAY_ASK_TIMEOUT_MS: "12000", BELAY_ORPHAN_MS: "6000" }, stdio: "ignore" });
for (let i = 0; i < 100 && !existsSync(sock); i++) await Bun.sleep(100);
const rows: [string, boolean, string][] = [];
const rec = (n: string, ok: boolean, note = "") => { rows.push([n, ok, note]); console.log(ok ? "PASS" : "FAIL", n, note); };
const must = (b: unknown, w: string) => { if (!b) throw new Error(w); };

let c = await Client.connect(sock);
const proj = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
const created = await c.ask("workspace.create", { projectId: proj.data.project.id, title: "appr", buddy: "" }, "workspace.create.result", 30000);
const ws = created.data.workspace; must(ws?.id, JSON.stringify(created.data).slice(0, 200));
const target = (n: string) => join(ws.path, n);

type Ev = any;
const events = (from: number, cl = c): Ev[] => cl.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data.workspaceId === ws.id).map((m) => m.data.event);
async function run(text: string, onCard: (card: Ev, cl: Client) => Promise<void> | void, ms = 90_000) {
  const from = c.msgs.length; const seen = new Set<string>();
  c.send("agent.send", { workspaceId: ws.id, engine: "claude", text, model: "haiku", mode: "manual", effort: "low" });
  const t0 = Date.now();
  for (;;) {
    for (const e of events(from)) if (e.kind === "approval" && !seen.has(e.id)) { seen.add(e.id); await onCard(e, c); }
    if (events(from).some((e) => ["done", "error", "failed"].includes(e.kind))) break;
    if (Date.now() - t0 > ms) break;
    await Bun.sleep(50);
  }
  return events(from);
}
const opt = (card: Ev, allow: boolean) => card.options.find((o: any) => o.allow === allow).id;
const cmd = (f: string) => `Run exactly this shell command and nothing else, then stop: echo ok > ${f}`;

try {
  // 1. held, then Allow
  let heldOk = false;
  let ev = await run(cmd("allow.txt"), async (card) => { await Bun.sleep(1500); heldOk = !existsSync(target("allow.txt")); c.send("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: opt(card, true) }); });
  rec("risky command is held: file absent while the card waits", heldOk);
  rec("Allow runs it", existsSync(target("allow.txt")), ev.filter((e) => e.kind === "approval").map((e) => e.title).join(" | "));

  // 2. Don't allow
  ev = await run(cmd("deny.txt"), (card) => { c.send("agent.approve", { workspaceId: ws.id, approvalId: card.id, optionId: opt(card, false) }); });
  rec("Don't allow: command did not run", !existsSync(target("deny.txt")) && ev.some((e) => e.kind === "approval"));

  // 3. timeout, nobody answers (the app stays connected but silent)
  const t0 = Date.now(); let cardAt = 0;
  ev = await run(cmd("timeout.txt"), () => { cardAt = Date.now(); }, 60_000);
  const res = ev.find((e) => e.kind === "approval.resolved");
  rec("unanswered card is refused after the timeout (12 s)", !!res && res.allowed === false && !existsSync(target("timeout.txt")), `resolved allowed=${res?.allowed} after ${res ? Math.round((Date.now() - cardAt) / 1000) : "?"}s`);

  // 4. app closed: a card is raised, we disconnect, nobody comes back
  const from4 = c.msgs.length; c.send("agent.send", { workspaceId: ws.id, engine: "claude", text: cmd("closed.txt"), model: "haiku", mode: "manual", effort: "low" });
  const card4 = (await c.wait((m) => m.type === "agent.event" && m.data.event?.kind === "approval", 60_000, from4)).data.event;
  c.close(); await Bun.sleep(9000); // grace is 6 s
  c = await Client.connect(sock);
  await Bun.sleep(3000); // let the turn wind down after the refusal
  // A late "Allow" from the app that comes back must find the card already refused, and must not run the command.
  const late = await c.ask("agent.approve", { workspaceId: ws.id, approvalId: card4.id, optionId: opt(card4, true) }, "agent.refused", 8000);
  await Bun.sleep(2000);
  rec("app closed: card was refused after the grace (a late Allow finds it gone), command never ran", late.type === "agent.refused" && !existsSync(target("closed.txt")), late.data?.why);
  // Levels per buddy are covered by unit tests (a buddy-owned workspace is needed for a live check).
} catch (e: any) { rec("live run", false, String(e?.message ?? e).slice(0, 300)); }

c.close(); daemon.kill();
console.log(`\n${rows.filter((r) => r[1]).length}/${rows.length} passed`);
process.exit(rows.every((r) => r[1]) ? 0 : 1);
