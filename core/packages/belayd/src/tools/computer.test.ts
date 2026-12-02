import { describe, expect, test } from "bun:test";
import { Computer, LEASE_MS, computerTools, type Exec } from "./computer";
import { ToolHost, type ToolCtx } from "./host";

const mk = () => {
  const cmds: string[][] = [];
  let t = 1000;
  const exec: Exec = async (c) => { cmds.push(c); return { code: 0, stdout: c[0]!.endsWith("osascript") && c.join(" ").includes("NSScreen") ? "2880x1800" : "", stderr: "" }; };
  const comp = new Computer({ exec, now: () => t });
  const host = new ToolHost({ computer: true });
  host.add(...computerTools({ computer: comp }));
  const asks: string[] = [];
  const ctx = (answer = true): ToolCtx => ({ thread: "ws-aaaaaa", engine: "claude", ask: async (q) => { asks.push(q.title); return answer; }, note: () => {} });
  return { cmds, comp, host, asks, ctx, tick: (ms: number) => { t += ms; } };
};

describe("computer lease", () => {
  test("no lease, no control: a refusal runs nothing", async () => {
    const m = mk();
    const r = await m.host.call("computer_click", { x: 5, y: 5 }, m.ctx(false));
    expect(r.error).toBe(true);
    expect(m.cmds).toHaveLength(0);
  });
  test("the first action asks once, later ones ride the lease, it expires and can be revoked", async () => {
    const m = mk();
    await m.host.call("computer_type", { text: "hi" }, m.ctx());
    await m.host.call("computer_key", { key: "return" }, m.ctx());
    expect(m.asks).toHaveLength(1);
    expect(m.comp.active("ws-aaaaaa")).toBe(true);
    m.tick(LEASE_MS + 1);
    expect(m.comp.active("ws-aaaaaa")).toBe(false);
    await m.host.call("computer_key", { key: "return" }, m.ctx());
    expect(m.asks).toHaveLength(2);
    m.comp.revoke("ws-aaaaaa");
    expect(m.comp.active("ws-aaaaaa")).toBe(false);
  });
  test("clicks are scaled from screenshot pixels to screen points", async () => {
    const m = mk();
    m.comp.start("ws-aaaaaa");
    // a retina screen 2880 wide is shown at 1568; the second capture sets the scale
    await (m.comp as any).screenshot("ws-aaaaaa").catch(() => {});
    await m.host.call("computer_click", { x: 100, y: 50 }, m.ctx());
    const js = m.cmds.at(-1)!.join(" ");
    const scale = 2880 / 1568;
    expect(js).toContain(`CGPointMake(${Math.round(100 * scale)}, ${Math.round(50 * scale)})`);
  });
  test("unknown keys and bad modifiers are refused", async () => {
    const m = mk();
    expect((await m.host.call("computer_key", { key: "banana" }, m.ctx())).error).toBe(true);
    expect((await m.host.call("computer_key", { key: "a", modifiers: "hyper" }, m.ctx())).error).toBe(true);
  });
});
