// Live keep-awake check (T-19F). A real headless belayd in its own temp state dir; the Mac app connects to it with --core-socket.
//   bun e2e/live-awake.ts serve          starts belayd, prints the socket path and workspace id, stays up
//   bun e2e/live-awake.ts work <sock> <ws>   sends one long turn (a real `claude` on Haiku, a few cents)
// Then: pmset -g assertions | grep -i belay   (listed while it works, gone when it ends or you press Stop all).
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "./client";

const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
if (process.argv[2] === "serve") {
  const state = mkdtempSync(join(tmpdir(), "belay-awake-state-"));
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "belay-awake-folder-")));
  writeFileSync(join(folder, "notes.txt"), "hello\n");
  execSync("git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm i", { cwd: folder });
  Bun.spawn(["bun", main, "--headless", "--state-dir", state], { stdout: "ignore", stderr: "ignore" });
  const sock = join(state, "belayd.sock");
  for (let i = 0; i < 100 && !(await Bun.file(sock).exists()); i++) await Bun.sleep(100);
  await Bun.sleep(300);
  const c = await Client.connect(sock);
  await c.ask("crew.buddy.create", { by: "you", spec: { name: "Pip", sprite: "pip", job: "writes", provider: "claude", model: "haiku", folder, autonomy: "edits", description: "Write what is asked." } }, "crew.roster");
  const proj = await c.ask("workspace.project.add", { path: folder }, "workspace.project.add.result");
  const ws = (await c.ask("workspace.create", { projectId: proj.data.project.id, title: "Awake check", buddy: "" }, "workspace.create.result", 20000)).data.workspace.id;
  console.log(JSON.stringify({ sock, ws, state }));
  await new Promise(() => {});
} else {
  const [, , , sock, ws] = process.argv;
  const c = await Client.connect(sock);
  c.send("agent.send", { workspaceId: ws, engine: "claude", model: "haiku", mode: "manual", effort: "low", text: "Write a 6000 word story about a lighthouse keeper, chapter by chapter. No tools. Do not stop early." });
  const done = await c.wait((m) => m.type === "agent.event" && m.data.event.kind === "done", 240000, 0);
  console.log("turn ended:", JSON.stringify(done?.data?.event ?? done).slice(0, 200));
  process.exit(0);
}
