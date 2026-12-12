// Dev and test only: relays belayd's Unix socket to a WebSocket on loopback, so the web UI can run in a plain browser.
// The real shell does this in Rust (src-tauri/src/lib.rs). It does not change belayd and is not shipped.
//   bun dev/bridge.ts <belayd socket> [port]
export function startBridge(socketPath: string, port = 7979) {
  type Ctx = { up?: { write(d: string): number; end(): void } };
  const server = Bun.serve<Ctx>({
    hostname: "127.0.0.1", port,
    fetch(req, srv) {
      // Only pages served from this machine may drive belayd through the bridge (a stray website must not).
      const origin = req.headers.get("origin");
      if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return new Response("forbidden", { status: 403 });
      return srv.upgrade(req, { data: {} }) ? undefined : new Response("belay bridge", { status: 426 });
    },
    websocket: {
      async open(ws) {
        let buf = "";
        try {
          const sock = await Bun.connect({ unix: socketPath, socket: {
            data(_s, d) { buf += d.toString(); let i; while ((i = buf.indexOf("\n")) >= 0) { ws.send(buf.slice(0, i)); buf = buf.slice(i + 1); } },
            close() { ws.close(); },
            error() { ws.close(); },
          } });
          ws.data.up = sock;
        } catch { ws.close(1011, "belayd is not reachable"); }
      },
      message(ws, m) { ws.data.up?.write(String(m).replace(/\n/g, " ") + "\n"); },
      close(ws) { try { ws.data.up?.end(); } catch { /* gone */ } },
    },
  });
  return server;
}

if (import.meta.main) {
  const sock = process.argv[2];
  if (!sock) { console.error("usage: bun dev/bridge.ts <belayd socket> [port]"); process.exit(2); }
  const s = startBridge(sock, Number(process.argv[3] ?? 7979));
  console.log(`bridge ws://127.0.0.1:${s.port} -> ${sock}`);
}
