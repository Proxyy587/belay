// The line between an agent's MCP shim and belayd: a 0600 Unix socket (ADR 0006, no TCP). Each agent session gets its own token, handed to
// the shim by environment variable, so a call is always known to come from one thread and nobody else can use the socket.
import { randomBytes } from "node:crypto";
import type { ToolCtx, ToolHost } from "./host";
import { drain, writeAll } from "./sockwrite";
import { listenAt, type Listener } from "../transport";

export type Req = { id: number; token: string; op: "list" } | { id: number; token: string; op: "call"; name: string; args: unknown };

export class ToolServer {
  private tokens = new Map<string, () => ToolCtx>();
  private server: Listener | null = null;

  constructor(private path: string, private host: ToolHost) {}

  /** A token for one agent session. The ctx is rebuilt on each call so it sees the session's current mode. */
  issue(ctx: () => ToolCtx): string {
    const t = randomBytes(24).toString("hex");
    this.tokens.set(t, ctx);
    return t;
  }
  revoke(token: string) { this.tokens.delete(token); }

  /** For an engine that runs inside belayd (a model reached by address): the same tools, the same token rules, no socket. */
  list(token: string) { const c = this.tokens.get(token); return c ? this.host.list(c().thread) : []; }
  async invoke(token: string, name: string, args: unknown): Promise<{ text: string; isError: boolean; image?: { mime: string; data: string }; images?: { mime: string; data: string }[] }> {
    const ctx = this.tokens.get(token);
    if (!ctx) return { text: "This session is over.", isError: true };
    const { result, error } = await this.host.call(name, args, ctx());
    return { text: result.text, isError: error, image: result.image, images: result.images };
  }

  start() {
    const reply = (s: import("bun").Socket<{ buf: string }>, o: object) => writeAll(s, JSON.stringify(o) + "\n");
    this.server = listenAt<{ buf: string }>(this.path, {
        open(s) { s.data = { buf: "" }; },
        drain(s) { drain(s); },
        data: (s, chunk) => {
          s.data.buf += chunk.toString();
          if (s.data.buf.length > 4_000_000) return s.end();
          let nl: number;
          while ((nl = s.data.buf.indexOf("\n")) >= 0) {
            const line = s.data.buf.slice(0, nl);
            s.data.buf = s.data.buf.slice(nl + 1);
            if (line.trim()) void this.handle(line).then((o) => reply(s, o));
          }
        },
      });
  }

  private async handle(line: string): Promise<object> {
    let r: Req;
    try { r = JSON.parse(line); } catch { return { id: 0, error: "bad request" }; }
    const ctx = this.tokens.get(r.token);
    if (!ctx) return { id: r.id, error: "This session is over." };
    if (r.op === "list") return { id: r.id, tools: this.host.list(ctx().thread) };
    if (r.op === "call" && typeof r.name === "string") {
      const { result, error } = await this.host.call(r.name, r.args, ctx());
      return { id: r.id, error: false, isError: error, ...result };
    }
    return { id: r.id, error: "unknown request" };
  }

  stop() { this.server?.stop(true); }
}
