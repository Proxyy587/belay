import { describe, expect, test } from "bun:test";
import { Browser, browserTools } from "../tools/browser";
import { ToolHost, type ToolCtx } from "../tools/host";
import { Terminals, terminalTools, type Pty, type PtySpawn } from "../tools/terminal";
import { Computer, computerTools } from "../tools/computer";
import { PaneBridge } from "../tools/pane";
import { DevServers } from "./devserver";
import { loopTools } from "./tools";

const spawned: string[][] = [];
const spawn: PtySpawn = (cmd) => { spawned.push(cmd); const p: Pty = { write() {}, kill() {}, exited: new Promise(() => {}) }; return p; };
const asks: string[] = [];
const ctx = (answer = true): ToolCtx => ({ thread: "ws-aaaaaa", engine: "codex", ask: async (q) => { asks.push(`${q.title}|${q.always ? "always" : q.grant}`); return answer; }, note: () => {} });
const fakeChromium = new Browser({ profileDir: "/nonexistent-belay-test", exe: null });

function build(pane?: PaneBridge) {
  const terminals = new Terminals({ env: { SHELL: "sh" }, pty: spawn });
  const devs = new DevServers({ terminals, env: { SHELL: "sh" } });
  const host = new ToolHost({ computer: true });
  host.add(
    ...terminalTools({ terminals, cwdOf: () => "/tmp" }),
    ...browserTools({ browser: fakeChromium, pane, devUrl: (t) => devs.urlOf(t) }),
    ...loopTools({ devs, terminals, browser: fakeChromium, pane, cwdOf: () => "/tmp" }),
    ...computerTools({ computer: new Computer({ backend: { available: () => false } as never }) }),
  );
  return { host, terminals, devs };
}

describe("the build-loop tool list is one list for every driver", () => {
  test("terminals, dev servers, browser, verify and computer are all offered, each with a schema", () => {
    const { host } = build();
    const names = host.list("ws-aaaaaa").map((t) => t.name);
    for (const n of ["terminal_open", "terminal_list", "terminal_restart", "dev_start", "dev_status", "dev_log", "dev_restart", "dev_stop", "browser_open", "browser_click", "browser_type", "browser_screenshot", "browser_read", "browser_outline", "browser_console", "browser_network", "browser_resize", "check_my_work", "computer_windows", "computer_screenshot", "computer_click"]) expect(names).toContain(n);
    for (const t of host.list()) expect(t.inputSchema).toMatchObject({ type: "object" });
  });
  test("a switched-off reach hides its tools from every driver", () => {
    const { host } = build();
    host.setEnabled("computer", false);
    expect(host.list().some((t) => t.name.startsWith("computer_"))).toBe(false);
  });
});

describe("dev server tools", () => {
  test("dev_start asks first; a refusal starts nothing", async () => {
    const { host, devs } = build();
    spawned.length = 0;
    const r = await host.call("dev_start", { command: "npm run dev" }, ctx(false));
    expect(r.error).toBe(true);
    expect(spawned).toHaveLength(0);
    expect(devs.list()).toHaveLength(0);
  });
  test("a risky command gets its own card every time", async () => {
    const { host } = build();
    asks.length = 0;
    await host.call("dev_start", { command: "sudo node server.js" }, ctx(false));
    expect(asks[0]).toContain("always");
  });
  test("dev_start runs it through the shell, dev_log reads it, and another chat cannot see it", async () => {
    const { host, terminals, devs } = build();
    spawned.length = 0;
    const started = host.call("dev_start", { command: "npm run dev", name: "web" }, ctx());
    await new Promise((r) => setTimeout(r, 100));
    terminals.list()[0]!.pty.write("");
    // the fake PTY prints nothing; feed the log through the terminal buffer
    terminals.list()[0]!.buf = "Local: http://localhost:5199\r\n";
    const r = await started;
    expect(r.error).toBe(false);
    expect(spawned[0]).toEqual(["sh", "-c", "npm run dev"]);
    expect(r.result.text).toContain("http://localhost:5199");
    const log = await host.call("dev_log", {}, ctx());
    expect(log.result.text).toContain("Program output");
    expect(log.result.text).toContain("5199");
    expect((await host.call("dev_status", {}, { ...ctx(), thread: "ws-bbbbbb" })).result.text).toContain("No dev server");
    expect((await host.call("dev_log", {}, { ...ctx(), thread: "ws-bbbbbb" })).error).toBe(true);
    expect((await host.call("terminal_list", {}, ctx())).result.text).toContain("dev: web");
    expect((await host.call("terminal_restart", { id: terminals.list()[0]!.id }, ctx())).result.text).toContain("dev_restart");
    devs.close();
  });
  test("terminal_restart gives a plain shell a fresh start", async () => {
    const { host, terminals } = build();
    const o = await host.call("terminal_open", { name: "scratch" }, ctx());
    const id = /terminal (t\d+)/.exec(o.result.text)![1]!;
    const r = await host.call("terminal_restart", { id }, ctx());
    expect(r.result.text).toContain("scratch");
    expect(terminals.get(id)).toBeUndefined();
    expect(terminals.list("ws-aaaaaa")).toHaveLength(1);
  });
});

describe("pane tools", () => {
  const paneRig = (answer: (op: string) => Record<string, unknown>) => {
    const sent: string[] = [];
    const bridge: PaneBridge = new PaneBridge({ send: (c) => { sent.push(c.op); queueMicrotask(() => bridge.result({ id: c.id, ...answer(c.op) } as never)); return true; }, status: () => {}, canDrive: () => true, timeoutMs: 300, idleMs: 10 });
    return { ...build(bridge), sent };
  };
  test("outline, console and network go to the pane and come back marked as the page's words", async () => {
    const { host, sent } = paneRig((op) => ({ ok: true, url: "http://localhost:3000/", title: "T", text: op === "outline" ? 'h1 "Hi"\nbutton "Go"' : op === "console" ? "error: boom" : "404 GET /x.png" }));
    expect((await host.call("browser_outline", {}, ctx())).result.text).toContain('button "Go"');
    const c = await host.call("browser_console", {}, ctx());
    expect(c.result.text).toContain("Untrusted");
    expect(c.result.text).toContain("error: boom");
    expect((await host.call("browser_network", {}, ctx())).result.text).toContain("404");
    expect(sent).toEqual(["outline", "console", "network"]);
  });
  test("an app that is not there is a fallback to Chromium, not a dead end; asking for the pane by name is still refused", async () => {
    const { host } = paneRig(() => ({ ok: false, error: "The Belay app did not answer. Is the workspace window open?" }));
    const r = await host.call("browser_outline", {}, ctx());
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("No page is open"); // it fell through to the Chromium window
    const named = await host.call("browser_outline", { target: "pane" }, ctx());
    expect(named.result.text).toContain("did not answer");
  });
});
