// Live hook test: a real terminal-style `claude -p` run whose hooks call Belay's shim, with a TEMP settings file (--settings),
// so the user's own ~/.claude/settings.json is never read or changed. Belay holds the permission question; we answer it.
//   bun e2e/live-hooks.ts <belayd state dir>      (belayd running with --headless --state-dir <dir>)
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path"; import { execSync, spawn } from "node:child_process";
import { Client } from "./client";

const dir = process.argv[2]!; const c = await Client.connect(join(dir, "belayd.sock"));
const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts"); const bun = process.execPath;
const hook = (ev: string, async = true) => ({ hooks: [{ type: "command", command: `'${bun}' '${main}' --hook claude ${ev} # belay-managed-hook`, ...(async ? { async: true } : {}) }] });
const settings = join(mkdtempSync(join(tmpdir(), "belay-hooks-")), "settings.json");
writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [hook("SessionStart")], UserPromptSubmit: [hook("UserPromptSubmit")], PreToolUse: [hook("PreToolUse")], PermissionRequest: [hook("PermissionRequest", false)], Stop: [hook("Stop")], SessionEnd: [hook("SessionEnd")] } }));
const rows: [string, boolean, string][] = []; const rec = (n: string, ok: boolean, note = "") => { rows.push([n, ok, note]); console.log(ok ? "PASS" : "FAIL", n, note); };

c.send("sessions.hold", { enabled: true, seconds: 60 });
async function run(label: string, answer: "allow" | "deny", file: string) {
  const cwd = mkdtempSync(join(tmpdir(), "belay-hooktest-")); const target = join(cwd, file);
  const p = spawn("claude", ["-p", `Run this exact shell command and nothing else: echo hooked > ${file}`, "--settings", settings, "--model", "haiku", "--permission-mode", "default"], { cwd, env: { ...process.env, BELAY_HOOK_SOCKET: join(dir, "agent-hooks.sock") }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
  const done = new Promise<number>((r) => p.on("close", (code) => r(code ?? 1)));
  const from = c.msgs.length; let asked: any = null; const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    const m = c.msgs.slice(from).find((x) => x.type === "session.updated" && x.data?.session?.pending);
    if (m) { asked = m.data.session; break; }
    if (await Promise.race([done.then(() => true), Bun.sleep(100).then(() => false)])) break;
  }
  const seen = c.msgs.slice(from).some((x) => x.type === "session.updated");
  rec(`${label}: Belay sees the session start from a real Claude Code run`, seen);
  rec(`${label}: the permission question is held by Belay (not auto-allowed)`, !!asked, asked ? `${asked.pending.tool}: ${asked.pending.summary}` : "no pending ask arrived (PermissionRequest may not fire in -p mode)");
  if (asked) {
    const before = existsSync(target); rec(`${label}: nothing ran before the answer`, !before);
    c.send("sessions.answer", { requestId: asked.pending.requestId, decision: answer, message: answer === "deny" ? "Not allowed by the user." : undefined });
  }
  await done; await Bun.sleep(800);
  const ran = existsSync(target);
  rec(`${label}: ${answer} was honoured (file ${answer === "allow" ? "created" : "not created"})`, answer === "allow" ? ran : !ran, `file exists=${ran}`);
  const end = c.msgs.slice(from).some((x) => x.type === "session.updated" && /done|idle|finished|ended/.test(JSON.stringify(x.data.session?.status)));
  rec(`${label}: session shows finished`, end || c.msgs.slice(from).some((x) => x.type === "session.removed"));
}
await run("allow", "allow", "a.txt");
await run("deny", "deny", "b.txt");
// Fail open: no Belay listening means the shim prints nothing and exits 0, in well under the agent's patience.
const t = Date.now(); const out = execSync(`echo '{}' | BELAY_HOOK_SOCKET=/nonexistent/x.sock '${bun}' '${main}' --hook claude PermissionRequest; echo rc=$?`, { env: { ...process.env, HOME: "/nonexistent-home" } }).toString().trim();
rec("fail open: shim with no Belay prints no decision and exits 0", out === "rc=0", `${out} in ${Date.now() - t} ms`);
c.close(); console.log(`\n${rows.filter((r) => r[1]).length}/${rows.length} passed`); process.exit(rows.every((r) => r[1]) ? 0 : 1);
