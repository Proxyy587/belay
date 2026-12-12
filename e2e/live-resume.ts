// Live resume check: tell a real claude a secret, restart belayd on the same state dir, ask again.
//   bun e2e/live-resume.ts <sock> 1 <file>   ... restart the daemon on the same --state-dir ...   bun e2e/live-resume.ts <sock> 2 <file>
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";
const [sock, phase, stateFile] = process.argv.slice(2) as [string, string, string];
const c = await Client.connect(sock);
async function turn(ws: string, text: string) {
  const from = c.msgs.length;
  c.send("agent.send", { workspaceId: ws, engine: "claude", text, model: "haiku", mode: "manual", effort: "low" });
  const d = await c.wait((m) => m.type === "agent.event" && m.data?.event?.kind === "done", 90000, from);
  const evs = c.msgs.slice(from).filter((m) => m.type === "agent.event").map((m) => m.data.event);
  return { done: d.data.event, text: evs.filter((e: any) => e.kind === "text").map((e: any) => e.text).join(""), started: evs.find((e: any) => e.kind === "started") };
}
if (phase === "1") {
  const app = mkdtempSync(join(tmpdir(), "belay-resume-"));
  writeFileSync(join(app, "a.txt"), "x");
  execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -q -m init", { cwd: app });
  const p = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
  const w = await c.ask("workspace.create", { projectId: p.data.project.id, title: "Resume check", buddy: "" }, "workspace.create.result", 20000);
  const ws = w.data.workspace.id;
  const r = await turn(ws, "Remember this secret word: PELICAN-7. Do not use any tools. Reply with just OK.");
  console.log("before restart:", JSON.stringify(r.text), r.done.reason, "session", r.started?.sessionId);
  writeFileSync(stateFile, JSON.stringify({ ws, session: r.started?.sessionId }));
} else {
  const { ws, session } = JSON.parse(readFileSync(stateFile, "utf8"));
  const r = await turn(ws, "What was the secret word I told you earlier? Reply with just the word. No tools.");
  console.log("after restart:", JSON.stringify(r.text), r.done.reason, "session", r.started?.sessionId, "(was", session + ")");
  console.log(r.text.includes("PELICAN-7") ? "RESUME OK: it remembered across a restart" : "RESUME FAILED");
}
c.close(); process.exit(0);
