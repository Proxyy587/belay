import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import type { PaneReply } from "@belay/protocol";
import { Browser, browserTools } from "./browser";
import { ToolHost, type ToolCtx } from "./host";
import { PaneBridge } from "./pane";

type Cmd = Extract<z.infer<typeof PaneReply>, { type: "pane.command" }>;
type Status = Extract<z.infer<typeof PaneReply>, { type: "pane.status" }>;

/** A scripted shell: answers each command the way the app's web view would, so the whole round trip runs without a window. */
function scripted(answer: (c: Cmd) => Parameters<PaneBridge["result"]>[0] | null, o: { controlWaitMs?: number; idleMs?: number } = {}) {
  const sent: Cmd[] = [];
  const statuses: Status[] = [];
  const bridge: PaneBridge = new PaneBridge({
    send: (c) => { sent.push(c); const r = answer(c); if (r) queueMicrotask(() => bridge.result(r)); return true; },
    status: (s) => statuses.push(s),
    canDrive: (t) => t.startsWith("ws-"),
    timeoutMs: 300, controlWaitMs: o.controlWaitMs ?? 80, idleMs: o.idleMs ?? 40,
  });
  return { bridge, sent, statuses };
}

const ctx = (thread = "ws-aaaaaa", answer = true): ToolCtx & { asked: string[] } => {
  const asked: string[] = [];
  return { thread, engine: "claude", asked, ask: async (q) => { asked.push(q.title); return answer; }, note: () => {} };
};
const fakeChromium = new Browser({ profileDir: "/nonexistent-belay-test", exe: null });

function rig(answer: Parameters<typeof scripted>[0]) {
  const s = scripted(answer);
  const host = new ToolHost();
  host.add(...browserTools({ browser: fakeChromium, pane: s.bridge }));
  return { ...s, host };
}

describe("the pane bridge", () => {
  test("each command reaches the app and its answer comes back", async () => {
    const { host, sent } = rig((c) => ({
      id: c.id, ok: true, url: "http://localhost:3000/", title: "Home",
      text: c.op === "read" ? "Hello page" : undefined,
      png: c.op === "screenshot" ? "aGk=" : undefined,
    }));
    const c = ctx();
    const open = await host.call("browser_open", { url: "localhost:3000", target: "pane" }, c);
    expect(open.error).toBe(false);
    expect(open.result.text).toContain("Home");
    expect(c.asked[0]).toContain("localhost:3000");
    const read = await host.call("browser_read", { target: "pane" }, c);
    expect(read.result.text).toContain("Untrusted page content");
    expect(read.result.text).toContain("Hello page");
    expect((await host.call("browser_click", { selector: "#go", target: "pane" }, c)).error).toBe(false);
    expect((await host.call("browser_type", { selector: "#q", text: "abc", submit: true, target: "pane" }, c)).error).toBe(false);
    const shot = await host.call("browser_screenshot", { target: "pane" }, c);
    expect(shot.result.image?.data).toBe("aGk=");
    expect(sent.map((s) => s.op)).toEqual(["navigate", "read", "click", "type", "screenshot"]);
    expect(sent[0]!.url).toBe("http://localhost:3000/");
    expect(sent[3]).toMatchObject({ selector: "#q", text: "abc", submit: true, workspaceId: "ws-aaaaaa" });
  });

  test("a site you refuse never reaches the pane", async () => {
    const { host, sent } = rig((c) => ({ id: c.id, ok: true }));
    const r = await host.call("browser_open", { url: "https://example.com", target: "pane" }, ctx("ws-aaaaaa", false));
    expect(r.error).toBe(true);
    expect(sent).toEqual([]);
  });

  test("only http and https ever go to the pane", async () => {
    const { host, sent } = rig((c) => ({ id: c.id, ok: true }));
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x"]) expect((await host.call("browser_open", { url: bad, target: "pane" }, ctx())).error).toBe(true);
    expect(sent).toEqual([]);
  });

  test("page text is marked untrusted and cut", async () => {
    const { host } = rig((c) => ({ id: c.id, ok: true, url: "http://localhost/", title: "t", text: "x".repeat(50_000) }));
    const r = await host.call("browser_read", { target: "pane" }, ctx());
    expect(r.result.text.startsWith("[Untrusted page content from http://localhost/")).toBe(true);
    expect(r.result.text.length).toBeLessThan(15_000);
  });

  test("typing into a password field is refused and points to the sign-in route", async () => {
    const { host } = rig((c) => (c.op === "type" ? { id: c.id, ok: false, refused: "password" } : { id: c.id, ok: true }));
    const r = await host.call("browser_type", { selector: "#pw", text: "hunter2hunter2", target: "pane" }, ctx());
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("password");
    expect(r.result.text).toContain("request_signin");
    expect(r.result.text).not.toContain("hunter2hunter2");
  });

  test("the app saying no, or never answering, is a calm error", async () => {
    const no = rig((c) => ({ id: c.id, ok: false, error: "Nothing on the page matches that." }));
    expect((await no.host.call("browser_click", { selector: "#x", target: "pane" }, ctx())).result.text).toBe("Nothing on the page matches that.");
    const silent = rig(() => null);
    const r = await silent.host.call("browser_read", { target: "pane" }, ctx());
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("did not answer");
  });

  test("no connected app, or a chat without a workspace, falls back to the Chromium window", async () => {
    const { host, sent } = rig((c) => ({ id: c.id, ok: true }));
    const r = await host.call("browser_read", {}, ctx("buddy-x"));
    expect(sent).toEqual([]);
    expect(r.result.text).toContain("browser_open");
    // Asking for the pane in a chat that has none is said plainly.
    const p = await host.call("browser_read", { target: "pane" }, ctx("buddy-x"));
    expect(p.error).toBe(true);
    expect(p.result.text).toContain("workspace");
  });

  test("a pane page is the default target in a workspace", async () => {
    const { host, sent } = rig((c) => ({ id: c.id, ok: true, url: "http://localhost/", title: "t", text: "hi" }));
    await host.call("browser_read", {}, ctx());
    expect(sent.map((s) => s.op)).toEqual(["read"]);
  });

  test("eval and console are not offered on the pane", async () => {
    const { host } = rig((c) => ({ id: c.id, ok: true }));
    const r = await host.call("browser_eval", { expression: "1", target: "pane" }, ctx());
    expect(r.error).toBe(true);
  });
});

describe("take control", () => {
  test("the banner shows while the agent drives and clears after it goes quiet", async () => {
    const { host, statuses } = rig((c) => ({ id: c.id, ok: true, text: "x", url: "http://localhost/", title: "t" }));
    await host.call("browser_read", { target: "pane" }, ctx());
    expect(statuses[0]).toMatchObject({ workspaceId: "ws-aaaaaa", driving: true, control: "agent" });
    await new Promise((r) => setTimeout(r, 120));
    expect(statuses.at(-1)).toMatchObject({ driving: false, control: "agent" });
  });

  test("after Take control the agent's next action says the user has control and does not run", async () => {
    const { host, bridge, sent } = rig((c) => ({ id: c.id, ok: true, text: "x" }));
    bridge.setControl("ws-aaaaaa", "user");
    const r = await host.call("browser_click", { selector: "#a", target: "pane" }, ctx());
    expect(r.error).toBe(true);
    expect(r.result.text.toLowerCase()).toContain("user has control");
    expect(sent).toEqual([]);
  });

  test("the agent waits, and carries on the moment you hand control back", async () => {
    const s = scripted((c) => ({ id: c.id, ok: true, text: "after" }), { controlWaitMs: 1000 });
    const host = new ToolHost();
    host.add(...browserTools({ browser: fakeChromium, pane: s.bridge }));
    s.bridge.setControl("ws-aaaaaa", "user");
    const pending = host.call("browser_read", { target: "pane" }, ctx());
    await new Promise((r) => setTimeout(r, 50));
    expect(s.sent).toEqual([]);
    s.bridge.setControl("ws-aaaaaa", "agent");
    const r = await pending;
    expect(r.error).toBe(false);
    expect(r.result.text).toContain("after");
  });

  test("control is per workspace and announced", () => {
    const { bridge, statuses } = scripted(() => null);
    bridge.setControl("ws-aaaaaa", "user");
    expect(bridge.state("ws-aaaaaa").control).toBe("user");
    expect(bridge.state("ws-bbbbbb").control).toBe("agent");
    expect(statuses.at(-1)).toMatchObject({ workspaceId: "ws-aaaaaa", control: "user", driving: false });
  });
});
