// AGENT-F live check: a real `claude` builds the loop. It gets a tiny web app with a seeded visual bug (a banner fixed at 900px wide that makes the
// phone layout scroll sideways), and must start the dev server (dev_start), look at it (check_my_work), fix style.css, and look again.
//   bun e2e/live-build-app.ts        (starts its own headless belayd on a throwaway state dir with a headless Chromium-family browser; about 5 to 15 cents on `claude`)
// Needs Brave, Chrome, Chromium or Edge installed. It never touches the real Belay state.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { Client } from "./client";
import { Browser, findBrowser } from "../core/packages/belayd/src/tools/browser";
import { checkMyWork } from "../core/packages/belayd/src/loop/verify";

if (!findBrowser()) { console.log("SKIP no Chromium-family browser installed"); process.exit(0); }
const state = mkdtempSync(join(tmpdir(), "belay-build-state-"));
const app = mkdtempSync(join(tmpdir(), "belay-build-app-"));
writeFileSync(join(app, "server.ts"), `// Serves index.html and style.css from this folder. PORT=0 picks a free port; the address is printed.
const dir = import.meta.dir;
const s = Bun.serve({ port: Number(process.env.PORT ?? 0), async fetch(r) {
  const p = new URL(r.url).pathname;
  const f = Bun.file(dir + (p === "/" ? "/index.html" : p));
  return (await f.exists()) ? new Response(f) : new Response("not found", { status: 404 });
} });
console.log("Local: http://localhost:" + s.port);
`);
writeFileSync(join(app, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Todo</title><link rel="stylesheet" href="/style.css"></head>
<body><header class="banner">Todo list</header><main><ul><li>Buy milk</li><li>Write tests</li><li>Ship it</li></ul></main></body></html>`);
writeFileSync(join(app, "style.css"), `body { margin: 0; font-family: system-ui, sans-serif; }
.banner { width: 900px; background: #223; color: #fff; padding: 16px; }
main { padding: 16px; }
`);
execSync("git init -q -b main && git config user.email t@t && git config user.name t && git add -A && git commit -qm seed", { cwd: app });

const main = join(import.meta.dir, "../core/packages/belayd/src/main.ts");
const p = Bun.spawn(["bun", main, "--headless", "--state-dir", state], { stdout: "ignore", stderr: "ignore", env: { ...process.env, BELAY_HEADLESS_BROWSER: "1" } });
const sock = join(state, "belayd.sock");
for (let i = 0; i < 100; i++) { if (await Bun.file(sock).exists()) break; await Bun.sleep(100); }
await Bun.sleep(300);
const c = await Client.connect(sock);
const must = (b: unknown, why: string) => { if (!b) { console.log("FAIL", why); p.kill(); process.exit(1); } };

const proj = await c.ask("workspace.project.add", { path: app }, "workspace.project.add.result");
const wsRow = (await c.ask("workspace.create", { projectId: proj.data.project.id, title: "Build loop", buddy: "" }, "workspace.create.result", 20000)).data.workspace;
const ws = wsRow.id, work = wsRow.path as string; // the agent works in the workspace's own worktree
const from = c.msgs.length;
c.send("agent.send", {
  workspaceId: ws, engine: "claude", model: "haiku", mode: "manual", effort: "low",
  text: "This folder is a tiny todo page served by `bun server.ts`. Use Belay's tools, not your own shell: start it with dev_start, look at it with check_my_work (it shows a desktop and a phone screenshot and a report), fix any layout problem it reports by editing style.css, then run check_my_work again. Finish with one line starting DONE once the phone layout has no problems.",
});
const t0 = Date.now(); const handled = new Set<string>();
for (;;) {
  for (const m of c.msgs.slice(from)) {
    if (m.type === "agent.event" && m.data.event.kind === "approval" && !handled.has(m.data.event.id)) {
      handled.add(m.data.event.id);
      console.log("  card:", String(m.data.event.title ?? "").slice(0, 90));
      c.send("agent.approve", { workspaceId: ws, approvalId: m.data.event.id, optionId: m.data.event.options.find((o: any) => o.allow)?.id ?? "allow" });
    }
  }
  if (c.msgs.slice(from).some((m) => m.type === "agent.event" && m.data.event.kind === "done")) break;
  if (Date.now() - t0 > 240_000) must(false, "turn timed out");
  await Bun.sleep(100);
}
const ev = c.msgs.slice(from).filter((m) => m.type === "agent.event").map((m) => m.data.event);
const tools = ev.filter((e) => e.kind === "tool").map((e) => String(e.title ?? ""));
console.log("tool rows:", tools.map((t) => t.slice(0, 40)).join(" | "));
const done = ev.find((e) => e.kind === "done");
must(done?.reason === "end", "turn ended with " + JSON.stringify(done));
must(tools.some((t) => /dev_start/.test(t)), "the agent never used dev_start");
must(tools.filter((t) => /check_my_work/.test(t)).length >= 2, "the agent did not check its work twice (before and after the fix)");
const css = readFileSync(join(work, "style.css"), "utf8");
console.log("style.css now:\n" + css);
must(!/width:\s*900px/.test(css), "the seeded bug (width: 900px) is still in style.css");
console.log("PASS the agent started the server, looked, found the bug and fixed it");

// Look at the result ourselves, with the same check the agent used.
c.close(); p.kill(); await p.exited;
const srv = Bun.spawn(["bun", join(work, "server.ts")], { stdout: "pipe", stderr: "ignore" });
const url = await (async () => { const dec = new TextDecoder(); let b = ""; for await (const ch of srv.stdout as any) { b += dec.decode(ch); const m = /http:\/\/localhost:\d+/.exec(b); if (m) return m[0]; } return ""; })();
const browser = new Browser({ profileDir: mkdtempSync(join(tmpdir(), "belay-build-br-")), headless: true });
const r = await checkMyWork(browser, { thread: "ws-final", url });
console.log(r.text);
browser.close(); srv.kill();
must(r.problems === 0, `a final check still finds ${r.problems} problem(s)`);
console.log("PASS final check clean");
process.exit(0);
