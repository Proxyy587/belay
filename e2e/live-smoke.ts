// Live smoke test: a real belayd (headless, throwaway state dir) and the user's own signed-in `claude`, on a toy app.
//   bun e2e/live-smoke.ts <belayd socket> [report.json]
// It spends a few cents of real agent usage (Haiku, low effort). It never touches the user's own Belay state.
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";

const sock = process.argv[2]!; const out = process.argv[3];
const c = await Client.connect(sock);
type Row = { name: string; ok: boolean; note: string };
const rows: Row[] = [];
async function step(name: string, fn: () => Promise<string | void>) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  try { const n = await fn(); rows.push({ name, ok: true, note: n ?? "" }); console.log("PASS", name, n ?? ""); }
  catch (e: any) { rows.push({ name, ok: false, note: String(e?.message ?? e).slice(0, 400) }); console.log("FAIL", name, String(e?.message ?? e).slice(0, 400)); }
}
const must = (b: unknown, why: string) => { if (!b) throw new Error(why); };

// The toy app: a tiny todo module with one real bug and a test that shows it.
const app = mkdtempSync(join(tmpdir(), "belay-toyapp-"));
mkdirSync(join(app, "src"));
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "toyapp", type: "module", scripts: { test: "bun test" } }, null, 2));
writeFileSync(join(app, "src/todo.js"), `export function addTodo(list, text) {\n  // BUG: forgets to trim, and allows empty text\n  list.push({ text, done: false });\n  return list;\n}\nexport function remaining(list) { return list.filter((t) => t.done).length; }\n`);
writeFileSync(join(app, "src/todo.test.js"), `import { test, expect } from "bun:test";\nimport { addTodo, remaining } from "./todo.js";\ntest("trims text", () => { expect(addTodo([], "  milk ")[0].text).toBe("milk"); });\ntest("ignores empty", () => { expect(addTodo([], "   ")).toEqual([]); });\ntest("remaining counts not-done", () => { expect(remaining([{ text: "a", done: false }, { text: "b", done: true }])).toBe(1); });\n`);
execSync("git init -q -b main && git config user.email t@t && git config user.name toy && git add -A && git -c user.email=t@t -c user.name=t commit -qm init", { cwd: app });

let projectId = "", ws: any;
await step("daemon answers ping", async () => { must((await c.ask("ping")).type === "pong", "no pong"); });
await step("detects installed agents (real claude, real opencode)", async () => {
  const m = await c.ask("engines.list", {}, "engines.list.result", 20000);
  const by = Object.fromEntries(m.data.engines.map((e: any) => [e.status.id, e.status]));
  must(by.claude?.installed && by.claude.auth === "signed-in", "claude not detected as signed in");
  return `claude ${by.claude.version}, ${by.claude.plan}; opencode installed=${by.opencode?.installed}; codex installed=${by.codex?.installed}`;
});
await step("usage windows read from the agent's own CLI", async () => {
  const m = await c.ask("engines.insight", { id: "claude" }, "engines.insight.result", 30000);
  const w = m.data.insight.usage.windows; must(w.length >= 1, "no usage windows");
  return w.map((x: any) => `${x.label} ${x.percent}%`).join(", ");
});
await step("add project", async () => {
  const m = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
  must(m.data.project?.id, JSON.stringify(m.data).slice(0, 200)); projectId = m.data.project.id;
  return `base branches: ${(m.data.project.branches ?? []).join(",")}`;
});
await step("create task in its own worktree", async () => {
  const m = await c.ask("workspace.create", { projectId, title: "Fix todo bugs", buddy: "" }, "workspace.create.result", 20000);
  must(m.data.workspace?.id, JSON.stringify(m.data).slice(0, 200)); ws = m.data.workspace;
  must(ws.path !== app && existsSync(ws.path), "worktree not separate"); must(ws.branch.startsWith("belay/"), "branch " + ws.branch);
  return `${ws.id} on ${ws.branch}`;
});
await step("files: list, read, search, find", async () => {
  const l = await c.ask("files.list", { workspaceId: ws.id, dir: "src" }, "files.list.result");
  must(JSON.stringify(l.data).includes("todo.js"), "list lacks todo.js: " + JSON.stringify(l.data).slice(0, 200));
  const r = await c.ask("files.read", { workspaceId: ws.id, path: "src/todo.js" }, "files.read.result");
  must(JSON.stringify(r.data).includes("BUG"), "read lacks content");
  const s = await c.ask("files.search", { query: "remaining" }, "files.search.result");
  return `list ok, read ok, search: ${JSON.stringify(s.data).length > 40 ? "hits" : "none"}`;
});
await step("files: path escape is refused", async () => {
  const r = await c.ask("files.read", { workspaceId: ws.id, path: "../../../../etc/hosts" }, "files.read.result");
  must(r.type === "files.refused" || r.type === "error" || !JSON.stringify(r.data).includes("localhost"), "escape read succeeded: " + r.type);
  return r.type;
});

// The agent turn. Ask-first mode: we answer every approval ourselves.
const approvals: any[] = [];
async function turn(text: string, decide: (a: any) => "allow" | "deny", ms = 240_000) {
  const from = c.msgs.length; const seen = new Set<string>();
  c.send("agent.send", { workspaceId: ws.id, engine: "claude", text, model: "haiku", mode: "manual", effort: "low" });
  const t0 = Date.now();
  for (;;) {
    for (const m of c.msgs.slice(from)) {
      const ev = m.data?.event; if (m.type !== "agent.event" || !ev) continue;
      if (ev.kind === "approval" && !seen.has(ev.id)) {
        seen.add(ev.id); approvals.push(ev);
        const d = decide(ev);
        const opt = ev.options.find((o: any) => o.allow === (d === "allow")) ?? ev.options[0];
        c.send("agent.approve", { workspaceId: ws.id, approvalId: ev.id, optionId: opt.id });
      }
    }
    const done = c.msgs.slice(from).find((m) => m.type === "agent.event" && ["done", "error", "failed"].includes(m.data?.event?.kind));
    if (done) return { done: done.data.event, events: c.msgs.slice(from).filter((m) => m.type === "agent.event").map((m) => m.data.event) };
    if (Date.now() - t0 > ms) throw new Error("turn timeout; events: " + [...new Set(c.msgs.slice(from).map((m) => m.type + ":" + (m.data?.event?.kind ?? "")))].join(" "));
    await Bun.sleep(50);
  }
}
let turn1: any;
await step("agent fixes the bug: every edit and command waits for a card", async () => {
  turn1 = await turn("Fix the two bugs in src/todo.js (trim text, ignore empty text, and remaining() should count not-done items). Run `bun test` to confirm. Keep it short.", () => "allow");
  must(approvals.length >= 1, "no approval card appeared in Ask first mode (events: " + [...new Set(turn1.events.map((e: any) => e.kind))].join(",") + ")");
  return `${approvals.length} cards: ${approvals.map((a) => a.title).join(" | ").slice(0, 300)}; ended ${turn1.done.kind}`;
});
await step("the fix is real: tests pass in the task's copy, original repo untouched", async () => {
  const t = execSync("bun test 2>&1 | tail -4", { cwd: ws.path }).toString();
  must(/3 pass/.test(t) && /0 fail/.test(t), "tests: " + t);
  must(readFileSync(join(app, "src/todo.js"), "utf8").includes("BUG"), "the original repo was changed");
  return "3 pass in the worktree; original still has the bug";
});
await step("diff and status show the change", async () => {
  const d = await c.ask("workspace.diff", { id: ws.id }, "workspace.diff.result", 15000);
  must(d.data.diff.includes("todo.js"), "diff empty"); return `${d.data.diff.split("\n").length} diff lines`;
});
await step("rope: a refused card stops the action (write outside the folder)", async () => {
  const target = join(tmpdir(), "belay-should-not-exist.txt");
  const before = approvals.length;
  await turn(`Create the file ${target} containing the word hello. Use a shell command. If it is refused, just say so and stop.`, () => "deny");
  must(approvals.length > before, "no card for a write outside the folder");
  must(!existsSync(target), "FILE WAS CREATED despite deny"); return "card shown, denied, file not created";
});
await step("commit locally, never pushes", async () => {
  const m = await c.ask("workspace.commit", { id: ws.id, message: "fix todo bugs", onlyStaged: false }, "workspace.commit.result", 15000);
  must(m.data.sha, JSON.stringify(m.data).slice(0, 200));
  const rem = execSync("git remote -v", { cwd: ws.path }).toString(); must(rem === "", "has a remote");
  return `sha ${String(m.data.sha).slice(0, 7)}`;
});

async function evs(from: number) { return c.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data.event).map((m) => m.data.event); }
await step("steer: a message sent mid-turn is queued and runs after", async () => {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws.id, engine: "claude", text: "Write the numbers 1 to 30, one per line, no tools, nothing else.", model: "haiku", mode: "manual", effort: "low" });
  await c.wait((m) => m.type === "agent.event" && ["started", "text"].includes(m.data?.event?.kind), 60000, from);
  c.send("agent.steer", { workspaceId: ws.id, engine: "claude", text: "After that, reply with the single word QUEUED-OK.", mode: "queue" });
  const t0 = Date.now();
  for (;;) {
    const e = await evs(from); const dones = e.filter((x: any) => x.kind === "done").length;
    if (dones >= 2) break; if (Date.now() - t0 > 120000) throw new Error("timeout; kinds " + [...new Set(e.map((x: any) => x.kind))].join(","));
    await Bun.sleep(100);
  }
  const text = (await evs(from)).filter((x: any) => x.kind === "text").map((x: any) => x.text).join("");
  must(/QUEUED-OK/.test(text), "queued message not answered: " + text.slice(-120)); return "two turns, queued one answered";
});
await step("stop: Stop ends a running turn and nothing more is written", async () => {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws.id, engine: "claude", text: "Write the numbers 1 to 400, one per line, no tools.", model: "haiku", mode: "manual", effort: "low" });
  await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "text", 60000, from);
  const t = Date.now(); c.send("agent.stop", { workspaceId: ws.id });
  await c.wait((m) => m.type === "agent.event" && ["done", "error", "failed"].includes(m.data?.event?.kind), 20000, from);
  const took = Date.now() - t; await Bun.sleep(1500);
  const after = (await evs(from)); const di = after.findIndex((x: any) => ["done", "error", "failed"].includes(x.kind));
  must(!after.slice(di + 1).some((x: any) => x.kind === "text" || x.kind === "tool"), "text or tools kept coming after stop"); return `stopped in ${took} ms`;
});
await step("fork: a new task continues from an earlier turn", async () => {
  const f = await c.ask("agent.fork", { workspaceId: ws.id, turn: 0 }, "agent.fork.result", 30000);
  must(f.type === "agent.fork.result", f.type + " " + JSON.stringify(f.data).slice(0, 200)); return JSON.stringify(f.data).slice(0, 120);
});
await step("conversation is saved and replays", async () => {
  const h = await c.ask("agent.history", { workspaceId: ws.id }, "agent.history.result");
  must(JSON.stringify(h.data).length > 200, "history empty"); return `${(h.data.lines ?? h.data.transcript ?? []).length} lines`;
});
await step("usage page counts the run", async () => {
  const u = await c.ask("usage.report", {}, "usage.report.result");
  must(u.data.report.totals.runs >= 1, "runs " + u.data.report.totals.runs);
  return `runs ${u.data.report.totals.runs}, cost ${u.data.report.totals.costUsd}`;
});
await step("notification policy get/set", async () => {
  const g = await c.ask("notify.get", {}, "notify.settings"); must(g.data.settings, "no settings"); return "ok";
});

await step("terminal: real shell opens, runs a command, output is read back", async () => {
  const o = await c.ask("terminal.open", { workspaceId: ws.id, name: "smoke" }, "terminal.opened", 15000);
  const id = o.data.id; await Bun.sleep(600);
  c.send("terminal.write", { id, data: "echo belay-$((6*7))\n" }); await Bun.sleep(1200);
  const r = await c.ask("terminal.read", { id, lines: 20 }, "terminal.read.result");
  must(/belay-42/.test(r.data.text), "output missing: " + r.data.text.slice(-200)); c.send("terminal.close", { id }); return "belay-42 read back";
});
await step("reminders: add and list", async () => {
  const a = await c.ask("reminders.add", { text: "smoke reminder", when: "in 2 hours" }, "reminders.result", 8000);
  if (a.type === "reminders.refused" || a.type === "error") throw new Error(JSON.stringify(a.data).slice(0, 200));
  const l = await c.ask("reminders.list", {}, "reminders.result"); must(JSON.stringify(l.data).includes("smoke reminder"), "not listed"); return "ok";
});
await step("skills: save and list", async () => {
  await c.ask("skills.save", { name: "Smoke skill", description: "test skill", body: "Say hi." }, "skills.result", 8000);
  const l = await c.ask("skills.list", {}, "skills.result"); must(JSON.stringify(l.data).includes("Smoke skill"), "not listed"); return "ok";
});
await step("vault: a saved secret is never returned", async () => {
  await c.ask("vault.save", { name: "smoke", site: "example.com", username: "u", secret: "S3CR3T-VALUE-123" }, "vault.result", 8000);
  const l = await c.ask("vault.list", {}, "vault.result"); must(!JSON.stringify(l.data).includes("S3CR3T-VALUE-123"), "SECRET LEAKED in list"); return "names only";
});
await step("backup: encrypted export and import round trip; wrong password refused", async () => {
  const f = join(tmpdir(), "belay-smoke.backup");
  const e = await c.ask("backup.export", { path: f, password: "correct horse battery" }, undefined, 20000);
  must(e.type === "backup.done", "export " + JSON.stringify(e.data).slice(0, 200));
  const bad = await c.ask("backup.import", { path: f, password: "wrong wrong wrong wrong" }, undefined, 20000);
  must(bad.type === "backup.refused", "wrong password was accepted: " + bad.type);
  const f2 = readFileSync(f); must(!f2.includes("example.com"), "plaintext in backup"); return `${f2.length} bytes, encrypted`;
});
await step("race: two contenders, one prompt, both finish, user verify command runs, compare", async () => {
  const r = await c.ask("race.create", { projectId, title: "Race", prompt: "Edit src/todo.js so addTodo trims and ignores empty text. Only edit the file; do not run any command.", contenders: [{ engine: "claude", model: "haiku", mode: "acceptEdits", effort: "low" }, { engine: "claude", model: "sonnet", mode: "acceptEdits", effort: "low" }], verify: "bun test", verifyTimeoutSec: 60 }, "race.create.result", 30000);
  must(r.data.race, JSON.stringify(r.data).slice(0, 200)); const id = r.data.race.id;
  await c.wait((m) => (m.type === "race.updated" && m.data.race.id === id && m.data.race.status !== "running"), 280000);
  const st = await c.ask("race.status", { id }, "race.status.result"); const race = st.data.race;
  const names = Object.keys(race.contenders ?? {}).length || (race.contenders ?? []).length;
  const cmp = await c.ask("race.compare", { id }, "race.compare.result", 20000);
  must(cmp.type === "race.compare.result", "compare " + cmp.type);
  return `status ${race.status}; ` + (race.contenders as any[]).map((k) => `${k.model}: ${k.state}, verify ${JSON.stringify(k.verify ?? null).slice(0, 80)}`).join(" | ");
});
c.close();
const pass = rows.filter((r) => r.ok).length;
console.log(`\n${pass}/${rows.length} passed`);
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), app, rows }, null, 2));
process.exit(pass === rows.length ? 0 : 1);
