// T-13 live check: the real `claude` run with an EMPTY config folder is signed out; Belay must hand the same message to the backup (real opencode).
// Uses a throwaway folder only; never touches your real Claude or Belay state.   bun e2e/live-failover.ts
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentManager } from "../core/packages/belayd/src/agents/manager";
import { FailoverPolicy, Limits } from "../core/packages/belayd/src/agents/failover";

const claude = Bun.which("claude"), opencode = Bun.which("opencode");
if (!claude || !opencode) { console.log("needs claude and opencode on PATH"); process.exit(2); }
const root = mkdtempSync(join(tmpdir(), "belay-fo-"));
const empty = join(root, "empty-claude"); mkdirSync(empty);
const cwd = join(root, "ws"); mkdirSync(cwd);
const events: any[] = [];
const policy = new FailoverPolicy(join(root, "failover.json"));
policy.set({ backups: { claude: ["opencode"] }, pauseAtLimit: true });
const limits = new Limits();
const st = (id: string, path: string) => ({ id, name: id, installed: true, path, version: "?", auth: "signed-in", method: "x", plan: null, verified: true }) as any;
const m = new AgentManager({
  workspacePath: () => cwd, engine: async (id) => st(id, id === "claude" ? claude : opencode),
  push: (_w, e) => { events.push(e); }, env: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CONFIG_DIR: empty }, home: process.env.HOME!,
  stateFile: join(root, "sessions.json"), failover: { policy, limits, heldFile: join(root, "held.json") },
});
const r = await m.send({ workspaceId: "ws-live", engine: "claude", text: "Reply with the single word: pong", failover: true });
console.log("send:", JSON.stringify(r));
const t0 = Date.now();
while (Date.now() - t0 < 90_000 && !events.some((e) => e.kind === "started" && e.engine === "opencode") ) await Bun.sleep(200);
while (Date.now() - t0 < 90_000 && events.filter((e) => e.kind === "done").length < 2) await Bun.sleep(200);
for (const e of events) if (["resumed", "done", "started"].includes(e.kind)) console.log(JSON.stringify(e).slice(0, 300));
console.log("agent text:", events.filter((e) => e.kind === "text").map((e) => e.text).join("").slice(0, 200));
m.closeAll();
const ok = events.some((e) => e.kind === "resumed" && /signed out/.test(e.message)) && events.some((e) => e.kind === "started" && e.engine === "opencode");
console.log(ok ? "PASS: signed-out Claude handed the message to opencode" : "FAIL");
process.exit(ok ? 0 : 1);
