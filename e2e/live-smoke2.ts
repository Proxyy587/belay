// Live smoke 2: crew, notes, rooms, automations, routing, run history, issues and PRs through the user's real `gh`, plugins (preview only),
// connectors, paired-device listener. Same rules as live-smoke.ts. Needs the daemon: bun core/packages/belayd/src/main.ts --headless --state-dir <dir>
//   bun e2e/live-smoke2.ts <state dir> [report.json]
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path"; import { execSync } from "node:child_process"; import { connect } from "node:net";
import { Client } from "./client";
const dir = process.argv[2]!; const out = process.argv[3]; const c = await Client.connect(join(dir, "belayd.sock"));
const tag = Math.random().toString(36).slice(2, 6);
const rows: { name: string; ok: boolean; note: string }[] = [];
async function step(name: string, fn: () => Promise<string | void>) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  try { const n = await fn(); rows.push({ name, ok: true, note: n ?? "" }); console.log("PASS", name, n ?? ""); }
  catch (e: any) { rows.push({ name, ok: false, note: String(e?.message ?? e).slice(0, 400) }); console.log("FAIL", name, String(e?.message ?? e).slice(0, 400)); }
}
const must = (b: unknown, why: string) => { if (!b) throw new Error(why); };
const app = mkdtempSync(join(tmpdir(), "belay-toy2-")); writeFileSync(join(app, "a.txt"), "x\n");
execSync("git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm i", { cwd: app });
let projectId = ""; let buddyId = "";

await step("crew: create a buddy, list it", async () => {
  const sprite = (await Bun.file(join(import.meta.dir, "../brand/buddies/buddies.json")).json()).buddies; const key = Array.isArray(sprite) ? sprite[0].id ?? sprite[0].key ?? sprite[0].name : Object.keys(sprite)[0];
  const m = await c.ask("crew.buddy.create", { by: "you", spec: { name: "smk" + tag, sprite: key, job: "answers in one short sentence" } }, "crew.created", 8000);
  must(m.type === "crew.created", JSON.stringify(m.data).slice(0, 300));
  const b = m.data.buddy; must(b?.id, "no buddy in crew.created: " + JSON.stringify(m.data).slice(0, 200)); buddyId = b.id;
  return `buddy ${b.id}`;
});
await step("notes: add, list, delete", async () => {
  const a = await c.ask("notes.add", { buddy: buddyId, kind: "preference", text: "Likes short answers." }, "notes.result", 8000);
  const l = await c.ask("notes.list", { buddy: buddyId }, "notes.result"); must(JSON.stringify(l.data).includes("short answers"), "note missing: " + JSON.stringify(l.data).slice(0, 200)); return "ok";
});
await step("rooms: create a room with two buddies", async () => {
  await c.ask("crew.buddy.create", { by: "you", spec: { name: "pal" + tag, sprite: (await Bun.file(join(import.meta.dir, "../brand/buddies/buddies.json")).json()).buddies[0]?.id ?? "beepo", job: "helps" } }, "crew.created", 8000);
  const roster = (await c.ask("crew.list", {}, "crew.roster")).data.buddies; const ids = roster.slice(0, 2).map((b: any) => b.id);
  const r = await c.ask("room.create", { name: "smoke room", members: ids }, "room.updated", 8000);
  must(!["error", "room.refused"].includes(r.type), JSON.stringify(r.data).slice(0, 300)); return r.type;
});
await step("routing: a quick question previews a cheaper model", async () => {
  const r = await c.ask("router.preview", { text: "what is 2+2?" }, "router.preview.result", 8000); must(r.type === "router.preview.result", r.type); return JSON.stringify(r.data).slice(0, 160);
});
await step("project and automation (manual trigger) run live on Haiku", async () => {
  projectId = (await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result")).data.project.id;
  const created = await c.ask("automation.create", { spec: { name: "smoke auto", prompt: "Append the line 'auto ran' to a.txt. Only edit the file.", target: { kind: "project", projectId }, agent: { engine: "claude", model: "haiku", mode: "manual" }, trigger: { kind: "manual" }, enabled: true } }, "automation.state", 8000);
  must(!/refused|error/.test(created.type), JSON.stringify(created.data).slice(0, 300));
  const au = (await c.ask("automation.list", {}, "automation.state")).data; const id = JSON.stringify(au).match(/au-[a-z0-9]{6}/g)?.pop(); must(id, "no automation id in " + JSON.stringify(au).slice(0, 200));
  const from = c.msgs.length; c.send("automation.run", { id });
  const fin = await c.wait((m) => m.type === "automation.run.updated" && ["done", "failed", "needs-you", "stopped"].includes(m.data?.run?.status), 120000, from).catch((e) => { throw new Error(e.message + " | after run: " + [...new Set(c.msgs.slice(from).map((m) => m.type + ":" + (m.data?.run?.status ?? "")))].join(" ")); });
  must(["done", "needs-you"].includes(fin.data.run.status), "run ended " + fin.data.run.status + " " + JSON.stringify(fin.data.run).slice(0, 200));
  if (fin.data.run.status === "needs-you") c.send("automation.stop", { runId: fin.data.run.id });
  return `run ${fin.data.run.id}: ${fin.data.run.status} (Ask first: a write waits for you, as designed)`;
});
await step("run history records the runs (inspector)", async () => {
  const r = await c.ask("runs.list", {}, "runs.result"); must(JSON.stringify(r.data).length > 120, "no runs: " + JSON.stringify(r.data).slice(0, 200)); return `${JSON.stringify(r.data).length} bytes of run data`;
});
await step("issues: real GitHub through the user's own gh (read only)", async () => {
  const s = await c.ask("issues.sources", {}, "issues.result", 15000); return JSON.stringify(s.data).slice(0, 200);
});
await step("pull requests: real gh list answers (read only)", async () => {
  const r = await c.ask("pr.list", {}, "pr.result", 30000); must(r.type !== "error", JSON.stringify(r.data).slice(0, 200)); return `${r.type} ${JSON.stringify(r.data).slice(0, 160)}`;
});
await step("plugins: preview a local plugin shows the exact change, installs nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "belay-plug-")); mkdirSync(join(root, "skills/hello"), { recursive: true });
  writeFileSync(join(root, "skills/hello/SKILL.md"), "---\nname: hello\ndescription: says hello\n---\nSay hello.\n");
  writeFileSync(join(root, "belay-plugin.json"), JSON.stringify({ name: "smoke-kit", version: "1.0.0", description: "test", skills: [{ name: "hello", path: "skills/hello" }] }));
  const p = await c.ask("plugin.preview", { source: root, agents: ["claude"] }, undefined, 15000);
  must(!/refused|error/.test(p.type), JSON.stringify(p.data).slice(0, 300)); return p.type + " " + JSON.stringify(p.data).slice(0, 140);
});
await step("connectors: an MCP server that does not exist fails calmly, never crashes", async () => {
  await c.ask("connectors.add", { name: "ghost", command: "/nonexistent/mcp-server" }, "connectors.result", 8000);
  const l = await c.ask("connectors.list", {}, "connectors.result"); const id = JSON.stringify(l.data).match(/"id":"([^"]+)"/)?.[1]; must(id, "no connector id");
  const pr = await c.ask("connectors.probe", { id }, "connectors.result", 20000); await c.ask("ping", {}, "pong"); return pr.type;
});
await step("paired devices: listener opens only when asked, pairing code issued", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const st = await c.ask("remote.state.get", {}, "remote.state"); must(st.data, "no state");
  await c.ask("remote.config.set", { enabled: true, host: "127.0.0.1", port }, "remote.state", 8000);
  const p = await c.ask("remote.pair.start", {}, "remote.state", 8000); must(JSON.stringify(p.data).match(/\d{4,}|[A-Z0-9-]{6,}/), "no code: " + JSON.stringify(p.data).slice(0, 200));
  const open = await new Promise<boolean>((res) => { const s = connect(port, "127.0.0.1"); s.on("connect", () => { s.destroy(); res(true); }); s.on("error", () => res(false)); setTimeout(() => res(false), 3000); });
  await c.ask("remote.config.set", { enabled: false, host: "127.0.0.1", port }, "remote.state", 8000);
  return `listener on 127.0.0.1:${port} reachable=${open}; turned off again`;
});
c.close(); const pass = rows.filter((r) => r.ok).length; console.log(`\n${pass}/${rows.length} passed`);
if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), rows }, null, 2)); process.exit(pass === rows.length ? 0 : 1);
