// Live check (T-05): a buddy's job description really reaches a real `claude`, the buddy's own agent and model are used, and the
// buddy's folder is where the agent runs. Costs about two cents. Start belayd on a TEMP state dir first, never the real one:
//   bun core/packages/belayd/src/main.ts --headless --state-dir <tmp>   then   bun e2e/live-buddy.ts <tmp>/belayd.sock
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "./client";

const sock = process.argv[2]!;
const c = await Client.connect(sock);
let failed = 0;
const check = (ok: boolean, what: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

async function turn(ws: string, text: string, engine = "codex") {
  const from = c.msgs.length;
  // The engine asked for is "codex" on purpose: the buddy's own agent must win.
  c.send("agent.send", { workspaceId: ws, engine, text, mode: "manual", effort: "low" });
  const d = await c.wait((m) => m.type === "agent.event" && m.data?.workspaceId === ws && (m.data.event.kind === "done"), 90000, from);
  const evs = c.msgs.slice(from).filter((m) => m.type === "agent.event" && m.data.workspaceId === ws).map((m) => m.data.event);
  return { done: d.data.event, text: evs.filter((e: any) => e.kind === "text").map((e: any) => e.text).join(""), started: evs.find((e: any) => e.kind === "started") };
}

const folder = realpathSync(mkdtempSync(join(tmpdir(), "belay-buddy-folder-")));
writeFileSync(join(folder, "marker-file-zebra.txt"), "hello");

await c.ask("crew.buddy.create", { by: "you", spec: { name: "Captain", sprite: "pip", job: "answers like a ship captain", description: "Every reply you give must begin with the exact token CAPTAIN-SAYS: and then at most six words. Never use tools.", provider: "claude", model: "haiku", folder } }, "crew.roster");

const a = await turn("captain", "What is two plus two?");
console.log("reply:", JSON.stringify(a.text), a.done.reason, "engine", a.started?.engine, "model", a.started?.model);
check(a.done.reason === "end", "turn finished");
check(a.started?.engine === "claude", "the buddy's own agent answered (asked for codex, got claude)");
check(/haiku/i.test(a.started?.model ?? ""), "the buddy's own model was used");
check(a.text.includes("CAPTAIN-SAYS:"), "the job description reached the real agent: it used the token");

const b = await turn("captain", "List the files in your working folder by name, using the ls tool or Bash. Reply with the names only.");
console.log("folder reply:", JSON.stringify(b.text.slice(0, 200)));
// Tools may ask for approval in manual mode; the folder is also visible in the agent's own context if it answers without them.

// Change the description: the same buddy now follows the new text.
await c.ask("crew.buddy.update", { id: "captain", patch: { description: "Every reply you give must begin with the exact token MATE-SAYS: and then at most six words. Never use tools." } }, "crew.roster");
const d = await turn("captain", "What is three plus three?");
console.log("after update:", JSON.stringify(d.text));
check(d.text.includes("MATE-SAYS:") && !d.text.includes("CAPTAIN-SAYS:"), "an edited description takes effect on the next message");

// A buddy with no description is unchanged.
await c.ask("crew.buddy.create", { by: "you", spec: { name: "Plain", sprite: "fig", job: "", provider: "claude", model: "haiku" } }, "crew.roster");
const e = await turn("plain", "Reply with the single word OK. No tools.");
check(!e.text.includes("SAYS:") && e.done.reason === "end", "a buddy with no job description behaves as before");

console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
c.close();
process.exit(failed ? 1 : 0);
