// Signed-out check without logging out: run the real claude with an empty CLAUDE_CONFIG_DIR and expect done(error, errorKind login).
//   bun e2e/live-signedout.ts <empty dir> <cwd>
import { ClaudeAdapter } from "../core/packages/belayd/src/agents/claude";
import { realSpawn } from "../core/packages/belayd/src/agents/process";
const events: any[] = [];
const a = new ClaudeAdapter({ command: (Bun.which("claude") ?? "claude"), cwd: process.argv[3]!, env: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.argv[2] }, spawn: realSpawn, sink: (e) => void events.push(e), model: "haiku" });
const t = setTimeout(() => { console.log("TIMED OUT after 40s; events:", JSON.stringify(events).slice(0, 600)); process.exit(1); }, 40000);
await a.prompt("say hi", {});
clearTimeout(t);
console.log(JSON.stringify(events.at(-1)));
a.close(); process.exit(0);
