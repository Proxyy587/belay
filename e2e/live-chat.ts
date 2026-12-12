// T-06 live check: streaming, tool steps, Stop, and chats surviving a restart, against a real headless belayd and the user's own `claude` (about 2 cents).
//   bun e2e/live-chat.ts        (starts its own daemon on a temp state dir, twice; never touches the real Belay state)
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";

const state = mkdtempSync(join(tmpdir(), "belay-chat-state-"));
const app = mkdtempSync(join(tmpdir(), "belay-chat-app-"));
writeFileSync(join(app, "notes.txt"), "the magic number is 4242\n");
execSync("git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm i", { cwd: app });
const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
const startDaemon = async () => {
  const p = Bun.spawn(["bun", main, "--headless", "--state-dir", state], { stdout: "ignore", stderr: "ignore" });
  const sock = join(state, "belayd.sock");
  for (let i = 0; i < 100; i++) { if (await Bun.file(sock).exists()) break; await Bun.sleep(100); }
  await Bun.sleep(300);
  return { p, c: await Client.connect(sock) };
};
const must = (b: unknown, why: string) => { if (!b) { console.log("FAIL", why); process.exit(1); } };
const events = (c: Client, from: number) => c.msgs.slice(from).filter((m) => m.type === "agent.event").map((m) => ({ at: Date.now(), e: m.data.event }));

let { p, c } = await startDaemon();
const proj = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
const ws = (await c.ask("workspace.create", { projectId: proj.data.project.id, title: "Chat check", buddy: "" }, "workspace.create.result", 20000)).data.workspace.id;
const base = { workspaceId: ws, engine: "claude", model: "haiku", mode: "manual", effort: "low" };

// 1. Streaming + tool step: text arrives in several pieces before done, and a Read shows as a tool row.
{
  const from = c.msgs.length; const t0 = Date.now();
  c.send("agent.send", { ...base, text: "Read notes.txt, then tell me the magic number in a sentence of about 20 words." });
  for (;;) {
    const ap = c.msgs.slice(from).find((m) => m.type === "agent.event" && m.data.event.kind === "approval" && !(m.data.event.__h));
    if (ap && !(ap as any).__h) { (ap as any).__h = 1; c.send("agent.approve", { workspaceId: ws, approvalId: ap.data.event.id, optionId: ap.data.event.options.find((o: any) => o.allow)?.id ?? "allow" }); }
    if (c.msgs.slice(from).some((m) => m.type === "agent.event" && m.data.event.kind === "done")) break;
    if (Date.now() - t0 > 90000) must(false, "turn timed out");
    await Bun.sleep(50);
  }
  const ev = events(c, from); const texts = ev.filter((x) => x.e.kind === "text");
  const done = ev.find((x) => x.e.kind === "done")!;
  console.log(`streaming: ${texts.length} text pieces, reason ${done.e.reason}`);
  must(done.e.reason === "end", "turn did not end cleanly: " + JSON.stringify(done.e));
  must(texts.length >= 2, "text did not stream (one blob at the end)");
  must(ev.some((x) => x.e.kind === "tool" && /notes|read/i.test(x.e.title ?? "")), "no tool row seen");
  must(texts.map((x) => x.e.text).join("").includes("4242"), "answer lacks 4242");
  console.log("PASS streaming + tool step");
}

// 2. Stop: a long turn is cancelled, done says cancelled, and nothing streams afterwards.
{
  const from = c.msgs.length;
  c.send("agent.send", { ...base, text: "Write a 600 word story about a lighthouse. No tools." });
  await c.wait((m) => m.type === "agent.event" && m.data.event.kind === "text", 60000, from);
  const t = Date.now(); c.send("agent.stop", { workspaceId: ws });
  const d = await c.wait((m) => m.type === "agent.event" && m.data.event.kind === "done", 15000, from);
  const took = Date.now() - t; await Bun.sleep(1500);
  const ev = events(c, from).map((x) => x.e); const di = ev.findIndex((e) => e.kind === "done");
  console.log(`stop: done(${d.data.event.reason}) after ${took} ms`);
  must(d.data.event.reason === "cancelled", "reason was " + d.data.event.reason);
  must(!ev.slice(di + 1).some((e) => e.kind === "text"), "text kept coming after Stop");
  console.log("PASS stop");
}

// 3. Restart: history is rebuilt from disk by a new daemon, tool rows and cancelled answer included.
const before = (await c.ask("agent.history", { workspaceId: ws }, "agent.history.result")).data.lines;
c.close(); p.kill(); await p.exited; await Bun.sleep(500);
({ p, c } = await startDaemon());
const after = (await c.ask("agent.history", { workspaceId: ws }, "agent.history.result")).data.lines;
console.log(`restart: ${before.length} lines before, ${after.length} after; roles ${after.map((l: any) => l.role).join(",")}`);
must(after.length >= 4 && JSON.stringify(after) === JSON.stringify(before), "history differs after restart");
must(after.some((l: any) => l.steps.length > 0), "tool steps lost");
must(after.some((l: any) => String(l.text).includes("4242")), "answer lost");
console.log("PASS restart persistence");
c.close(); p.kill(); process.exit(0);
