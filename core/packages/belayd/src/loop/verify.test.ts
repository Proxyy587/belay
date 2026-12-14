import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, findBrowser } from "../tools/browser";
import { ToolHost, type ToolCtx } from "../tools/host";
import { Terminals } from "../tools/terminal";
import { checkMyWork, pickConsole, type VerifyBrowser } from "./verify";
import { DevServers } from "./devserver";
import { loopTools } from "./tools";

describe("pickConsole", () => {
  test("errors first, each once, warnings after, capped", () => {
    const r = pickConsole(["log: hi", "warning: slow", "error: boom", "error: boom", "error: other"], 3);
    expect(r.shown).toEqual(["error: boom", "error: other", "warning: slow"]);
    expect(r.errors).toBe(2);
    expect(r.warnings).toBe(1);
  });
});

describe("checkMyWork with a scripted browser", () => {
  const tab = { console: [] as string[], net: [] as string[] };
  const calls: string[] = [];
  const fake = {
    tab: async () => tab,
    goto: async (_t: unknown, url: string) => { calls.push(`goto ${url}`); tab.console.push("error: Uncaught ReferenceError: x is not defined"); tab.net.push("404 GET http://localhost:3000/missing.png"); },
    eval: async (_t: unknown, ex: string) => (ex.includes("scrollWidth") ? { title: "Todo", issues: calls.some((c) => c === "size 390") ? ["page scrolls sideways (600px wide in a 390px window)"] : [] } : "Todo list"),
    screenshot: async () => "PNG",
    viewport: async (_t: unknown, z?: { width: number }) => { calls.push(z ? `size ${z.width}` : "reset"); },
    clearLogs: () => { tab.console.length = 0; tab.net.length = 0; },
  } as unknown as VerifyBrowser;

  test("reports each width, the console and the network, attaches one picture per width and resets the window", async () => {
    const r = await checkMyWork(fake, { thread: "ws-a", url: "http://localhost:3000/", settleMs: 0, devStatus: "dev1 up" });
    expect(r.images).toHaveLength(2);
    expect(r.text).toContain("desktop 1280px: no layout problems found");
    expect(r.text).toContain("mobile 390px: page scrolls sideways");
    expect(r.text).toContain("Failed requests (1)");
    expect(r.text).toContain("Dev server: dev1 up");
    expect(r.problems).toBeGreaterThanOrEqual(2);
    expect(calls.at(-1)).toBe("reset");
  });
});

const live = findBrowser() ? describe : describe.skip;
live("check_my_work in a real browser: a seeded visual bug is found, the fix is clean", () => {
  const browser = new Browser({ profileDir: mkdtempSync(join(tmpdir(), "belay-loop-")), headless: true });
  let buggy = true;
  const html = () => `<html><head><title>Shop</title><meta name=viewport content="width=device-width"></head><body style="margin:0"><h1>Shop</h1>
    <div style="${buggy ? "width:900px" : "max-width:100%"};background:#ccc">wide banner</div><img src="/missing.png" alt="x"><script>console.error("seeded bug")</script></body></html>`;
  const server = Bun.serve({ port: 0, fetch: (r) => (new URL(r.url).pathname === "/" ? new Response(html(), { headers: { "content-type": "text/html" } }) : new Response("nope", { status: 404 })) });
  afterAll(() => { browser.close(); server.stop(true); });
  const ctx: ToolCtx = { thread: "ws-loop01", engine: "claude", ask: async () => true, note: () => {} };
  const terminals = new Terminals({ env: {} });
  const devs = new DevServers({ terminals });
  const host = new ToolHost();
  host.add(...loopTools({ devs, terminals, browser, cwdOf: () => tmpdir() }));

  test("finds the sideways scroll on the phone width, the console error and the 404", async () => {
    const r = await host.call("check_my_work", { url: `http://localhost:${server.port}/` }, ctx);
    expect(r.error).toBe(false);
    expect(r.result.text).not.toMatch(/desktop 1280px: .*sideways/);
    expect(r.result.text).toMatch(/mobile 390px: .*sideways/);
    expect(r.result.text).toContain("seeded bug");
    expect(r.result.text).toContain("404");
    expect(r.result.image?.data.length).toBeGreaterThan(500);
    expect(r.result.images).toHaveLength(1);
  }, 40_000);

  test("after the fix the sideways scroll is gone", async () => {
    buggy = false;
    const r = await host.call("check_my_work", { url: `http://localhost:${server.port}/`, widths: "390" }, ctx);
    expect(r.result.text).not.toContain("sideways");
  }, 40_000);

  test("browser_outline, browser_network and browser_resize work on the same page", async () => {
    const h2 = new ToolHost();
    const { browserTools } = await import("../tools/browser");
    h2.add(...browserTools({ browser }));
    await h2.call("browser_open", { url: `http://localhost:${server.port}/`, target: "chrome" }, ctx);
    const o = await h2.call("browser_outline", { target: "chrome" }, ctx);
    expect(o.result.text).toContain('h1 "Shop"');
    expect(o.result.text).toContain("Untrusted");
    expect((await h2.call("browser_network", { target: "chrome" }, ctx)).result.text).toContain("404");
    expect((await h2.call("browser_resize", { width: 390 }, ctx)).result.text).toContain("390px");
    expect(await browser.eval(await browser.tab(ctx.thread), "innerWidth")).toBe(390);
    await h2.call("browser_resize", {}, ctx);
  }, 40_000);

  test("without a dev server or address, it says what to do", async () => {
    const r = await host.call("check_my_work", {}, { ...ctx, thread: "ws-none" });
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("dev_start");
  });
});
