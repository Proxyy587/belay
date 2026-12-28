// T-05F check: the exact requests the New buddy sheet and the buddy profile send, against a real headless belayd on a temp state dir. No model is called (free).
//   bun e2e/live-buddy-form.ts
import { mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { Client } from "./client";

const state = mkdtempSync(join(tmpdir(), "belay-buddy-form-"));
const work = join(state, "work"); mkdirSync(work);
const sock = join(state, "belayd.sock");
let daemon: ChildProcess;
async function start() {
  daemon = spawn("bun", [join(import.meta.dir, "../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdio: "ignore", env: { ...process.env, BELAY_SECRETS: "file" } });
  for (let i = 0; i < 200 && !existsSync(sock); i++) await Bun.sleep(50);
  await Bun.sleep(300);
  return Client.connect(sock);
}
let failed = 0;
const check = (ok: boolean, what: string, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? "   " + extra : ""}`); if (!ok) failed++; };
let c = await start();
const roster = async () => (await c.ask("crew.list", {}, "crew.roster")).data.buddies as any[];
const buddy = async (id: string) => (await roster()).find((b) => b.id === id);

// The sheet, blank: BuddyForm.createSpec
await c.ask("crew.buddy.create", { by: "you", spec: { name: "Cap", sprite: "pip", job: "Leads the release", tiers: ["observe"], description: "Be the captain.", provider: "claude", model: "haiku", folder: work, autonomy: "edits" } }, "crew.roster");
let b = await buddy("cap");
check(b?.provider === "claude" && b?.model === "haiku" && b?.folder === work && b?.autonomy === "edits" && b?.description === "Be the captain.", "blank sheet: every field arrives, including the approval level");

// The sheet, from a role: buddy.template.use, then the follow-up the sheet applies
const before = new Set((await roster()).map((x) => x.id));
await c.ask("buddy.template.use", { id: "planner" }, "crew.roster");
const made = (await roster()).find((x) => !before.has(x.id));
check(made?.name === "Daily planner" && made?.autonomy === "ask", "role: the core makes 'Daily planner' with its own name and the careful level");
await c.ask("crew.buddy.update", { id: made.id, patch: { provider: "claude", model: "haiku", description: "Plan my day, short." } }, "crew.roster");
await c.ask("crew.buddy.autonomy", { id: made.id, autonomy: "edits" }, "crew.roster");
const m2 = await buddy(made.id);
check(m2.name === "Daily planner" && m2.provider === "claude" && m2.model === "haiku" && m2.autonomy === "edits" && m2.description === "Plan my day, short.", "role: the sheet's agent, model, level and edited description are applied, the name is untouched");

// The profile: one Save = one patch + one level request
await c.ask("crew.buddy.update", { id: "cap", patch: { name: "Captain", job: "Runs releases", description: "Be the cook.", provider: "opencode", model: "" } }, "crew.roster");
await c.ask("crew.buddy.autonomy", { id: "cap", autonomy: "routine" }, "crew.roster");
b = await buddy("cap");
check(b.id === "cap" && b.name === "Captain" && b.job === "Runs releases" && b.description === "Be the cook." && b.provider === "opencode" && !b.model && b.autonomy === "routine", "profile Save: name, role, description, agent (model cleared) and level all stored; id unchanged");

// Refusals reach the form instead of being lost
const badFolder = await c.ask("crew.buddy.update", { id: "cap", patch: { folder: join(state, "nope") } }, "crew.refused");
check(badFolder.type === "crew.refused" && /does not exist/.test(badFolder.data.why), "a folder that does not exist is refused in words", badFolder.data.why);
const taken = await c.ask("crew.buddy.update", { id: made.id, patch: { name: "Captain" } }, "crew.refused");
check(taken.type === "crew.refused" && /already a Crew buddy/.test(taken.data.why), "a name already taken is refused in words", taken.data.why);
check((await buddy("cap")).folder === work, "a refused save changed nothing");

// Restart: everything is still there
c.close(); daemon.kill("SIGTERM"); await Bun.sleep(700);
for (const f of ["belayd.sock"]) { try { (await import("node:fs")).unlinkSync(join(state, f)); } catch { /* gone */ } }
c = await start();
b = await buddy("cap");
check(b?.name === "Captain" && b?.provider === "opencode" && b?.autonomy === "routine" && b?.folder === work, "after a restart the buddy is as saved");

// Remove
await c.ask("crew.buddy.remove", { by: "you", id: "cap" }, "crew.roster");
check(!(await buddy("cap")), "remove: the buddy is gone");
check(!!(await buddy("beepo")), "beepo is still there");

console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
c.close(); daemon.kill("SIGTERM");
process.exit(failed ? 1 : 0);
