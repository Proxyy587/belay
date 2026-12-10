// The opt-in network listener (ADR 0039): a WebSocket server that does nothing for a client until it has paired or signed a fresh nonce.
// Off unless the user turned it on. It can list workspaces and answer cards a person could answer; it cannot create, send, run or read anything else.
import { RemoteClientMessage, type RemoteCard, type RemoteWorkspace } from "@belay/protocol";
import { Devices, newNonce } from "./devices";

export interface RemoteDeps {
  workspaces(): RemoteWorkspace[];
  cards(): RemoteCard[];
  /** A paired person's answer. Must name an option the card offered. */
  answer(workspaceId: string, id: string, optionId: string): { ok: boolean; why: string | null };
  /** Called when devices change (paired, revoked) so the app can redraw. */
  changed(): void;
}

interface Conn { nonce: string; device: string | null; tries: number }

export class RemoteListener {
  private server: ReturnType<typeof Bun.serve> | null = null;
  private socks = new Set<import("bun").ServerWebSocket<Conn>>();
  constructor(private devices: Devices, private d: RemoteDeps) {}

  get address(): string | null { return this.server ? `${this.server.hostname}:${this.server.port}` : null; }

  /** Throws when the address cannot be bound. */
  start(host: string, port: number) {
    this.stop();
    const self = this;
    this.server = Bun.serve<Conn>({
      hostname: host, port,
      fetch(req, srv) {
        // A browser page always sends Origin; a paired app does not. Refusing it keeps a web page from reaching us.
        if (req.headers.get("origin")) return new Response("forbidden", { status: 403 });
        if (new URL(req.url).pathname !== "/ws") return new Response("belayd", { status: 404 });
        return srv.upgrade(req, { data: { nonce: newNonce(), device: null, tries: 0 } }) ? undefined : new Response("expected a websocket", { status: 426 });
      },
      websocket: {
        maxPayloadLength: 64 * 1024,
        idleTimeout: 120,
        open(ws) { self.socks.add(ws); ws.send(JSON.stringify({ type: "remote.challenge", nonce: ws.data.nonce })); },
        close(ws) { self.socks.delete(ws); },
        message(ws, raw) { self.onMessage(ws, typeof raw === "string" ? raw : raw.toString()); },
      },
    });
  }

  stop() { for (const s of this.socks) s.close(); this.socks.clear(); this.server?.stop(true); this.server = null; }

  /** Close every connection of a device (it was revoked). */
  kick(deviceId: string) { for (const s of [...this.socks]) if (s.data.device === deviceId) s.close(); }

  private onMessage(ws: import("bun").ServerWebSocket<Conn>, text: string) {
    const out = (m: object) => ws.send(JSON.stringify(m));
    const no = (why: string, close = false) => { out({ type: "remote.refused", why }); if (close) ws.close(); };
    let msg;
    try { msg = RemoteClientMessage.parse(JSON.parse(text)); } catch { return no("bad message", !ws.data.device); }
    if (!ws.data.device) {
      if (++ws.data.tries > 5) return no("too many attempts", true);
      if (msg.type === "remote.pair") {
        const r = this.devices.enrol(msg.name, msg.publicKey, ws.data.nonce, msg.proof);
        if (!r.ok) return no(r.why, true);
        ws.data.device = r.device.id;
        out({ type: "remote.paired", deviceId: r.device.id });
        this.d.changed();
        return;
      }
      if (msg.type === "remote.auth") {
        const dev = this.devices.authenticate(msg.deviceId, ws.data.nonce, msg.signature);
        if (!dev) return no("not a paired device", true);
        ws.data.device = dev.id;
        out({ type: "remote.ready", deviceId: dev.id, name: dev.name });
        this.d.changed();
        return;
      }
      return no("pair or sign in first", true);
    }
    // A device revoked while connected is dropped at its next message.
    if (!this.devices.get(ws.data.device)) return no("this device was revoked", true);
    switch (msg.type) {
      case "remote.workspaces": return out({ type: "remote.workspaces.result", workspaces: this.d.workspaces() });
      case "remote.cards": return out({ type: "remote.cards.result", cards: this.d.cards() });
      case "remote.card.answer": { const r = this.d.answer(msg.workspaceId, msg.id, msg.optionId); return out({ type: "remote.card.result", id: msg.id, ok: r.ok, why: r.why }); }
      default: return no("already signed in");
    }
  }
}
