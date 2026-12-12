// How the UI reaches belayd. Inside Tauri the Rust shell holds the socket and relays lines; in a plain browser
// (dev and the headless test) a small bridge (dev/bridge.ts) relays the same lines over a WebSocket.
import type { Wire } from "./model";

export interface Transport {
  send(type: string, data?: object): void;
  onMessage(cb: (m: Wire) => void): void;
  onStatus(cb: (connected: boolean) => void): void;
}

let n = 0;
const envelope = (type: string, data: object = {}) => JSON.stringify({ v: 1, id: `d${++n}`, type, data });
const parse = (line: string): Wire | null => { try { const m = JSON.parse(line); return m && m.v === 1 && typeof m.type === "string" ? m : null; } catch { return null; } };

export async function connect(): Promise<Transport> {
  if ("__TAURI_INTERNALS__" in window) return tauri();
  const port = new URLSearchParams(location.search).get("bridge") ?? "7979";
  return websocket(`ws://127.0.0.1:${port}`);
}

async function tauri(): Promise<Transport> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const msg: Array<(m: Wire) => void> = [], st: Array<(c: boolean) => void> = [];
  await listen<string>("belayd-line", (e) => { const m = parse(e.payload); if (m) msg.forEach((f) => f(m)); });
  await listen<boolean>("belayd-status", (e) => st.forEach((f) => f(e.payload)));
  const t: Transport = {
    send: (type, data) => { void invoke("belayd_send", { line: envelope(type, data) }); },
    onMessage: (f) => msg.push(f),
    onStatus: (f) => { st.push(f); void invoke<boolean>("belayd_connected").then(f); },
  };
  return t;
}

function websocket(url: string): Transport {
  const msg: Array<(m: Wire) => void> = [], st: Array<(c: boolean) => void> = [];
  const queue: string[] = [];
  let ws: WebSocket;
  const open = () => {
    ws = new WebSocket(url);
    ws.onopen = () => { st.forEach((f) => f(true)); for (const q of queue.splice(0)) ws.send(q); };
    ws.onmessage = (e) => { const m = parse(String(e.data)); if (m) msg.forEach((f) => f(m)); };
    ws.onclose = () => { st.forEach((f) => f(false)); setTimeout(open, 1000); };
  };
  open();
  return {
    send: (type, data) => { const l = envelope(type, data); if (ws.readyState === WebSocket.OPEN) ws.send(l); else queue.push(l); },
    onMessage: (f) => msg.push(f),
    onStatus: (f) => st.push(f),
  };
}
