// Live schedule check (T-08): a real belayd on a throwaway state dir, the user's own signed-in `claude`, real clock.
//   bun e2e/live-schedule.ts            (about 4 minutes, spends about 2 cents: Haiku, no tools)
// Part A: a one-off schedule 20 s ahead fires on time, the run finishes, the run log has it, a desktop notice (notify.show) is pushed.
// Part B: a one-off 10 s ahead, then the daemon is killed (the "Mac sleeps"), and brought back after 2.5 minutes: exactly one
//   catch-up run starts on wake, finishes, and no second one follows. Never touches the owner's Belay state.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";

const here = import.meta.dir;
const state = mkdtempSync(join(tmpdir(), "belay-sched-state-"));
const sock = join(state, "belayd.sock");
let daemon: ReturnType<typeof Bun.spawn> | null = null;
const start = async () => {
  daemon = Bun.spawn(["bun", join(here, "../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100; i++) { try { return await Client.connect(sock); } catch { await Bun.sleep(100); } }
  throw new Error("belayd did not start");
};
const stop = () => { try { daemon?.kill("SIGTERM"); } catch { /* */ } daemon = null; };
const rows: { name: string; ok: boolean; note: string }[] = [];
const must = (b: unknown, why: string) => { if (!b) throw new Error(why); };
async function step(name: string, fn: () => Promise<string | void>) {
  try { const n = await fn(); rows.push({ name, ok: true, note: n ?? "" }); console.log("PASS", name, n ?? ""); }
  catch (e: any) { rows.push({ name, ok: false, note: String(e?.message ?? e) }); console.log("FAIL", name, String(e?.message ?? e).slice(0, 400)); }
}
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const spec = (projectId: string, name: string, token: string, at: string) => ({
  name, prompt: `Reply with just the word ${token}. Do not use any tools.`,
  target: { kind: "project", projectId }, agent: { engine: "claude", model: "haiku" },
  trigger: { kind: "schedule", schedule: { kind: "once", at }, catchUp: "once" },
});

try {
  const app = mkdtempSync(join(tmpdir(), "belay-sched-app-"));
  writeFileSync(join(app, "a.txt"), "x");
  execSync("git init -q -b main && git add -A && git -c user.email=t@t -c user.name=t commit -q -m init", { cwd: app });
  let c = await start();
  const p = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
  const projectId = p.data.project.id;
  let a1 = "";

  await step("A: a one-off schedule fires on time and the run finishes", async () => {
    const from = c.msgs.length; const t0 = Date.now();
    c.send("automation.create", { spec: spec(projectId, "Live A", "SCHED-A-OK", iso(20_000)) });
    const st = await c.wait((m) => m.type === "automation.state" && m.data.automations.length > 0, 5000, from);
    a1 = st.data.automations[0].id;
    must(st.data.automations[0].next, "row has no next time");
    const done = await c.wait((m) => m.type === "automation.run.updated" && m.data.run.automationId === a1 && m.data.run.status === "done", 120_000, from);
    const r = done.data.run;
    must(r.source === "schedule", `source was ${r.source}`);
    must(String(r.outcome).includes("SCHED-A-OK"), `outcome was ${JSON.stringify(r.outcome)}`);
    const started = Date.parse(r.startedAt) - t0;
    must(started >= 15_000 && started < 50_000, `started ${started} ms after create`);
    return `started ${Math.round(started / 1000)} s after create, outcome ${JSON.stringify(r.outcome)}`;
  });
  await step("A: the desktop notice (notify.show) was pushed for the finished run", async () => {
    const m = await c.wait((x) => x.type === "notify.show" && x.data.notice.routineId === a1 && x.data.notice.kind === "finished", 10_000);
    return `title ${JSON.stringify(m.data.notice.title)}`;
  });
  await step("A: the run log lists it, with its workspace, and the one-off switched itself off", async () => {
    const r = await c.ask("automation.runs", { id: a1 }, "automation.runs.result");
    const run = r.data.runs[0];
    must(r.data.runs.length === 1 && run.status === "done" && run.workspaceId, JSON.stringify(r.data.runs.map((x: any) => x.status)));
    const l = await c.ask("automation.list", {}, "automation.state");
    must(!l.data.automations[0].enabled, "one-off did not switch itself off");
  });

  // Part B: sleep.
  const from = c.msgs.length;
  c.send("automation.create", { spec: spec(projectId, "Live B", "SCHED-B-OK", iso(10_000)) });
  const st = await c.wait((m) => m.type === "automation.state" && m.data.automations.length > 1, 5000, from);
  const a2 = st.data.automations.find((x: any) => x.name === "Live B").id;
  c.close(); stop();
  const slept = Date.now();
  console.log("daemon stopped (Mac asleep); waiting 150 s, past the 120 s on-time grace...");
  await Bun.sleep(150_000);
  c = await start();
  await step("B: after the sleep, exactly one catch-up run starts and finishes", async () => {
    const done = await c.wait((m) => m.type === "automation.run.updated" && m.data.run.automationId === a2 && m.data.run.status === "done", 120_000);
    const r = done.data.run;
    must(r.source === "catch-up", `source was ${r.source}`);
    must(String(r.outcome).includes("SCHED-B-OK"), `outcome ${JSON.stringify(r.outcome)}`);
    return `cause ${JSON.stringify(r.cause)}, slept ${Math.round((Date.now() - slept) / 1000)} s`;
  });
  await step("B: no second run follows, and run A's history survived the restart", async () => {
    await Bun.sleep(35_000);
    const b = await c.ask("automation.runs", { id: a2 }, "automation.runs.result");
    must(b.data.runs.length === 1, `B has ${b.data.runs.length} runs: ${b.data.runs.map((x: any) => x.source + "/" + x.status)}`);
    const a = await c.ask("automation.runs", { id: a1 }, "automation.runs.result");
    must(a.data.runs.length === 1 && a.data.runs[0].status === "done", "A history lost");
  });
  c.close();
} catch (e: any) { rows.push({ name: "script", ok: false, note: String(e?.message ?? e) }); console.log("FAIL script", e?.message ?? e); }
finally { stop(); }
const bad = rows.filter((r) => !r.ok).length;
console.log(bad ? `\n${bad} FAILED` : `\nALL ${rows.length} PASSED`);
process.exit(bad ? 1 : 0);
