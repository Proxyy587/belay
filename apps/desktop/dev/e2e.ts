// Live check of the web UI against a real belayd, in a headless Chromium-family browser.
//   bun dev/e2e.ts [outDir]     (BROWSER=<path to a Chromium/Chrome/Brave binary>; CHAT=0 skips the real agent turn)
// Starts a throwaway belayd (temp state dir, never the owner's), the bridge, and a static server for the built UI. The chat step
// sends one short message to the user's own signed-in `claude` (about a cent).
import { mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import puppeteer from "puppeteer-core";
import { startBridge } from "./bridge";

const root = resolve(import.meta.dir, "..");
const out = process.argv[2] ?? join(root, "e2e-shots");
mkdirSync(out, { recursive: true });
const browserPath = process.env.BROWSER ?? ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(existsSync);
if (!browserPath) { console.error("no browser found; set BROWSER"); process.exit(2); }

const must = (b: unknown, why: string) => { if (!b) throw new Error(why); };
const state = mkdtempSync(join(tmpdir(), "belay-desk-"));
const sock = join(state, "belayd.sock");

const build = Bun.spawnSync(["bunx", "vite", "build", "--logLevel", "warn"], { cwd: root });
must(build.exitCode === 0, "vite build failed: " + build.stderr.toString());

const belayd = Bun.spawn(["bun", join(root, "../../core/packages/belayd/src/main.ts"), "--headless", "--state-dir", state], { stdout: "pipe", stderr: "pipe" });
for (let i = 0; i < 100 && !existsSync(sock); i++) await Bun.sleep(100);
must(existsSync(sock), "belayd did not start");

const bridge = startBridge(sock, 0);
const dist = join(root, "dist");
const web = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
  const p = new URL(req.url).pathname;
  const f = Bun.file(join(dist, p === "/" ? "index.html" : p));
  return (await f.exists()) ? new Response(f) : new Response("404", { status: 404 });
} });

const browser = await puppeteer.launch({ executablePath: browserPath, headless: true, args: ["--no-sandbox"] });
let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 640, deviceScaleFactor: 2 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${web.port}/?bridge=${bridge.port}`);

  await page.waitForSelector(".buddy");
  must((await page.$eval("#conn", (e) => e.textContent)) === "Connected to belayd", "not connected");
  const names = await page.$$eval(".buddy .name", (els) => els.map((e) => e.textContent));
  must(names.includes("beepo"), "roster missing beepo: " + names);
  console.log("PASS roster over protocol v1:", names.join(", "));
  await page.screenshot({ path: join(out, "1-buddies.png") });

  // A second buddy made through the protocol shows up in the list without a reload (belayd pushes crew.roster).
  const made = await new Promise<string>((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}`);
    ws.onopen = () => ws.send(JSON.stringify({ v: 1, id: "x1", type: "crew.buddy.create", data: { spec: { name: "pip", sprite: "pip", job: "keeps watch" } } }));
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type === "crew.roster" || m.type === "crew.created") { ws.close(); res(m.type); } };
  });
  await page.waitForFunction(() => [...document.querySelectorAll(".buddy .name")].some((e) => e.textContent === "pip"), { timeout: 5000 });
  console.log(`PASS live roster update (${made}) shows pip without reload`);

  await page.$eval('.buddy[data-id="pip"]', (e) => (e as HTMLElement).click());
  await page.waitForSelector("header h1");
  must((await page.$eval("header h1", (e) => e.textContent)) === "pip", "selecting pip did not open its chat");
  console.log("PASS selecting a buddy opens its chat");

  if (process.env.CHAT !== "0") {
    await page.$eval('.buddy[data-id="beepo"]', (e) => (e as HTMLElement).click());
    await page.type("#composer", "Reply with exactly the single word: pong");
    await page.keyboard.press("Enter");
    await page.waitForSelector(".msg.you .bubble");
    must((await page.$eval("#composer", (e) => (e as HTMLTextAreaElement).value)) === "", "composer was not cleared after send");
    await page.waitForFunction(() => document.querySelector(".msg.agent .bubble") !== null, { timeout: 90_000 });
    // Wait for the turn to finish (Send button enabled again).
    await page.waitForFunction(() => !(document.querySelector("form button") as HTMLButtonElement).disabled, { timeout: 90_000 });
    const reply = await page.$$eval(".msg.agent .bubble", (els) => els.map((e) => e.textContent).join(" "));
    const notice = await page.$eval("body", () => document.querySelector(".notice")?.textContent ?? "");
    await page.screenshot({ path: join(out, "2-chat.png") });
    must(!notice, "notice shown: " + notice);
    must(/pong/i.test(reply), "agent reply was: " + reply);
    console.log("PASS chat round trip with a real agent, reply:", JSON.stringify(reply));
    // History survives a reload (agent.history).
    await page.reload(); await page.waitForSelector(".buddy");
    await page.waitForFunction(() => document.querySelector(".msg.you .bubble") !== null, { timeout: 5000 });
    await page.screenshot({ path: join(out, "3-after-reload.png") });
    console.log("PASS conversation is back after a reload");
  }
  must(errors.length === 0, "page errors: " + errors.join(" | "));
} catch (e) {
  failed = true; console.log("FAIL", String((e as Error).message ?? e));
  try { await (await browser.pages())[1]?.screenshot({ path: join(out, "fail.png") }); } catch { /* none */ }
} finally {
  await browser.close(); bridge.stop(true); web.stop(true); belayd.kill();
}
process.exit(failed ? 1 : 0);
