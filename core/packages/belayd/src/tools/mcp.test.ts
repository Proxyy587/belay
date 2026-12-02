import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolHost, type ToolCtx } from "./host";
import { ToolServer } from "./socket";

describe("the MCP shim, as a real process", () => {
  const dir = mkdtempSync(join(tmpdir(), "belay-mcp-"));
  const host = new ToolHost();
  host.add({ name: "echo", reach: "git", description: "Echo", props: { text: { type: "string", description: "t" } }, required: ["text"], run: async (a, ctx) => ({ text: `${ctx.thread}:${a.text}`, image: { mime: "image/png", data: "AAAA" } }) });
  // A real tool list is large (all of Belay's tools): the reply is several kilobytes and must still get through.
  for (let i = 0; i < 40; i++) host.add({ name: `big_${i}`, reach: "git", description: "d".repeat(600), props: { a: { type: "string", description: "x".repeat(200) } }, run: async () => ({ text: "ok" }) });
  const server = new ToolServer(join(dir, "t.sock"), host);
  server.start();
  const ctx: ToolCtx = { thread: "ws-abcdef", engine: "claude", ask: async () => true, note: () => {} };
  const token = server.issue(() => ctx);
  afterAll(() => server.stop());

  async function session(tok: string, lines: object[]) {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "../main.ts"), "--mcp"], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...process.env, BELAY_TOOLS_SOCKET: join(dir, "t.sock"), BELAY_TOOL_TOKEN: tok } });
    for (const l of lines) p.stdin.write(JSON.stringify(l) + "\n");
    p.stdin.end();
    const out = await new Response(p.stdout).text();
    await p.exited;
    return out.trim().split("\n").map((l) => JSON.parse(l));
  }

  test("initialize, list and call go through to the right thread", async () => {
    const r = await session(token, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { text: "hi" } } },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "nope", arguments: {} } },
    ]);
    const by = (id: number) => r.find((m) => m.id === id);
    expect(by(1).result.serverInfo.name).toBe("belay");
    expect(by(2).result.tools[0].name).toBe("echo");
    expect(by(2).result.tools.length).toBe(41);
    expect(by(2).result.tools[0].inputSchema.required).toEqual(["text"]);
    expect(by(3).result.content[0].text).toBe("ws-abcdef:hi");
    expect(by(3).result.content[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/png" });
    expect(by(4).result.isError).toBe(true);
  });

  test("a wrong or revoked token gets nothing", async () => {
    const r = await session("not-a-token", [{ jsonrpc: "2.0", id: 1, method: "tools/list" }]);
    expect(r[0].error.message).toContain("over");
    server.revoke(token);
    const r2 = await session(token, [{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo", arguments: { text: "x" } } }]);
    expect(r2[0].result.isError).toBe(true);
  });
});
