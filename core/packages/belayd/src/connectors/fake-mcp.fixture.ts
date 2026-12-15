// A tiny stdio MCP server for tests: answers initialize and tools/list, nothing else. `FAKE_MODE=silent` never answers; `FAKE_MODE=crash` exits.
// Its env var FAKE_SECRET is echoed nowhere, so a test can check the secret never leaks into probe results.
const mode = process.env.FAKE_MODE ?? "ok";
if (mode === "crash") process.exit(3);
// `FAKE_MODE=chatty` sends a server-initiated ping (with an id that collides with the client's) and a malformed line before answering.
// `FAKE_MODE=error` refuses initialize. `FAKE_MODE=junk` answers with a tools list that is not a list.
const dec = new TextDecoder();
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += dec.decode(chunk, { stream: true });
  let nl: number;
  while ((nl = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim() || mode === "silent") continue;
    const m = JSON.parse(line);
    if (mode === "error" && m.method === "initialize") { console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "bad credentials for token sk-live-123" } })); continue; }
    if (mode === "junk" && m.method === "tools/list") { console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: "nope" } })); continue; }
    if (mode === "chatty" && m.method === "initialize") { console.log("this is not json"); console.log(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })); }
    if (mode === "dieafterinit" && m.method === "tools/list") process.exit(0); // the connection closes between two calls
    if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake-server", version: "0" } } }));
    else if (m.method === "tools/list") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [
      { name: "echo", description: "Echo   back\nwhat you send", inputSchema: { type: "object" } },
      { name: "sum", description: "Add two numbers", inputSchema: { type: "object" } },
    ] } }));
  }
}
