// Live routines check (T-08): a real headless belayd (own temp state dir) and the user's own `claude` (Haiku, a few cents).
//   bun e2e/live-routines.ts [runs=3]
// A buddy at "Auto edits" gets the routine "every 2 minutes: write a tick line to time.txt in your folder". We wait for the runs, then show the
// run records (start, end, result, last message, cost) and the file. Never touches your real Belay state folder.
import { mkdtempSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { Client } from "./client";

const want = Number(process.argv[2] ?? 3);
const state = mkdtempSync(join(tmpdir(), "belay-rout-state-"));
const folder = realpathSync(mkdtempSync(join(tmpdir(), "belay-rout-folder-")));
const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
const sock = join(state, "belayd.sock");
const daemon = spawn(process.execPath, [main, "--headless", "--state-dir", state], { env: { ...process.env }, stdio: "ignore" });
for (let i = 0; i < 100 && !existsSync(sock); i++) await Bun.sleep(100);
const c = await Client.connect(sock);
let failed = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? "PASS" : "FAIL", what); if (!ok) failed++; };

await c.ask("crew.buddy.create", { by: "you", spec: { name: "Clocky", sprite: "pip", job: "keeps time", provider: "claude", model: "haiku", folder, autonomy: "edits",
  description: "Do exactly what the routine says, with the Write tool (never the shell), then reply with one short sentence." } }, "crew.roster");
const parsed = await c.ask("crew.routine.parse", { text: "every 2 minutes" }, "crew.routine.parsed");
check(parsed.data.ok && parsed.data.next.length === 3, `"every 2 minutes" understood, next 3: ${parsed.data.next?.map((t: string) => new Date(t).toLocaleTimeString()).join(", ")}`);
await c.ask("crew.routine.create", { buddy: "clocky", goal: `Use the Write tool to write one line, 'tick <today's date>', into the file ${join(folder, "time.txt")} (replace what is there). Do not use the shell.`, schedule: parsed.data.schedule, mode: "continue", overlap: "skip" }, "crew.routines");
console.log(`waiting for ${want} runs (about ${want * 2 + 1} minutes)...`);
const t0 = Date.now();
let runs: any[] = [];
while (Date.now() - t0 < (want * 2 + 5) * 60_000) {
  await Bun.sleep(5000);
  runs = (await c.ask("crew.routine.history", { id: "r1" }, "crew.routine.runs")).data.runs;
  if (runs.filter((r) => r.result !== "running" && r.result !== "waiting").length >= want) break;
}
runs.slice().reverse().forEach((r, i) => console.log(`run ${i + 1}: ${r.trigger} ${r.result} start=${r.startedAt} end=${r.endedAt} cost=${r.cost} msg=${JSON.stringify(r.message)} why=${r.why} lines=${r.lineStart}-${r.lineEnd}`));
check(runs.filter((r) => r.result === "done").length >= want, `${want} runs finished as done`);
check(existsSync(join(folder, "time.txt")), "time.txt written in the buddy's folder: " + (existsSync(join(folder, "time.txt")) ? readFileSync(join(folder, "time.txt"), "utf8").trim() : "missing"));
await c.ask("crew.list", {}, "crew.roster"); await Bun.sleep(300);
const act = c.msgs.filter((m: any) => m.type === "crew.routines").at(-1)?.data.activity;
check(act && typeof act.busy === "boolean", `activity reported: ${JSON.stringify(act)}`);
console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
c.close(); daemon.kill();
process.exit(failed ? 1 : 0);
