// Live check for T-17: with --create it makes a buddy "pip" and a routine through the protocol; without, it only lists what belayd has.
//   bun e2e/live-persist.ts <belayd socket> [--create]      Use a throwaway --state-dir, never your real Belay state.
import { Client } from "./client";
const c = await Client.connect(process.argv[2]!);
if (process.argv.includes("--create")) {
  const b = await c.ask("crew.buddy.create", { by: "you", spec: { name: "pip", sprite: "sprout", job: "plans my day", provider: "claude" } }, "crew.roster");
  console.log("create buddy ->", b.type);
  const r = await c.ask("crew.routine.create", { buddy: "pip", goal: "plan my day", schedule: { kind: "daily", time: "08:30", days: [] } }, "crew.routines");
  console.log("create routine ->", r.type);
}
const roster = await c.ask("crew.list", {}, "crew.roster");
console.log("buddies:", roster.data.buddies.map((x: any) => `${x.id}${x.provider ? `(${x.provider})` : ""}`).join(", "));
const routines = await c.wait((m) => m.type === "crew.routines", 5000).catch(() => null);
console.log("routines:", routines ? JSON.stringify(routines.data.routines?.map((x: any) => `${x.buddy}: ${x.goal}`)) : "(none sent)");
c.close(); process.exit(0);
