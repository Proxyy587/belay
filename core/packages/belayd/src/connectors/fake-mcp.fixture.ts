// A tiny stdio MCP server for tests: answers initialize and tools/list, nothing else. `FAKE_MODE=silent` never answers; `FAKE_MODE=crash` exits.
// Its env var FAKE_SECRET is echoed nowhere, so a test can check the secret never leaks into probe results.
const mode = process.env.FAKE_MODE ?? "ok";
if (mode === "crash") process.exit(3);
const dec = new TextDecoder();
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += dec.decode(chunk, { stream: true });
  let nl: number;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim() || mode === "silent") continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-server", version: "0" } } }));
    else if (m.method === "tools/list") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [
      { name: "echo", description: "Echo   back\nwhat you send", inputSchema: { type: "object" } },
      { name: "sum", description: "Add two numbers", inputSchema: { type: "object" } },
    ] } }));
  }
}
