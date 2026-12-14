// The MCP server each agent talks to: a stdio shim, started by the agent as `belayd --mcp`. It speaks just enough MCP (initialize, tools/list,
// tools/call) and forwards the two real operations to belayd over its Unix socket. No SDK, no network, no state of its own.
import { dialNode } from "../transport";

type Json = Record<string, any>;
const VERSION = "2024-11-05";

export async function runMcp(socketPath: string, token: string, input: AsyncIterable<string | Uint8Array> = Bun.stdin.stream(), write: (s: string) => void = (s) => process.stdout.write(s)) {
  const sock = dialNode(socketPath);
  let seq = 0;
  const waiting = new Map<number, (m: Json) => void>();
  let buf = "";
  sock.on("data", (d) => {
    buf += d.toString();
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      try { const m = JSON.parse(line); waiting.get(m.id)?.(m); waiting.delete(m.id); } catch { /* ignore noise */ }
    }
  });
  const gone = new Promise<void>((r) => sock.on("close", () => r()));
  const ask = (o: Json) => new Promise<Json>((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, resolve);
    sock.write(JSON.stringify({ id, token, ...o }) + "\n", (e) => e && reject(e));
    gone.then(() => { if (waiting.delete(id)) reject(new Error("belayd went away")); });
  });
  const out = (o: Json) => write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");

  async function handle(m: Json) {
    if (m.id === undefined) return; // notifications need no answer
    try {
      switch (m.method) {
        case "initialize":
          return out({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? VERSION, capabilities: { tools: {} }, serverInfo: { name: "belay", version: "0.1.0" } } });
        case "ping": return out({ id: m.id, result: {} });
        case "tools/list": {
          const r = await ask({ op: "list" });
          if (r.error) return out({ id: m.id, error: { code: -32000, message: String(r.error) } });
          return out({ id: m.id, result: { tools: r.tools ?? [] } });
        }
        case "tools/call": {
          const r = await ask({ op: "call", name: m.params?.name, args: m.params?.arguments ?? {} });
          if (r.error) return out({ id: m.id, result: { isError: true, content: [{ type: "text", text: String(r.error) }] } });
          const content: Json[] = [{ type: "text", text: String(r.text ?? "") }];
          for (const im of [r.image, ...(r.images ?? [])]) if (im) content.push({ type: "image", data: im.data, mimeType: im.mime });
          return out({ id: m.id, result: { isError: r.isError === true, content } });
        }
        default: return out({ id: m.id, error: { code: -32601, message: `no method ${m.method}` } });
      }
    } catch (e) {
      out({ id: m.id, error: { code: -32000, message: e instanceof Error ? e.message : "failed" } });
    }
  }

  const dec = new TextDecoder();
  let acc = "";
  const tasks: Promise<void>[] = [];
  for await (const chunk of input) {
    acc += typeof chunk === "string" ? chunk : dec.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = acc.indexOf("\n")) >= 0) {
      const line = acc.slice(0, nl);
      acc = acc.slice(nl + 1);
      if (!line.trim()) continue;
      try { tasks.push(handle(JSON.parse(line))); } catch { /* not JSON */ }
    }
  }
  await Promise.allSettled(tasks);
  sock.end();
}
