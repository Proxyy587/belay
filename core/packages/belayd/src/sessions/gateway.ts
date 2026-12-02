// The hook gateway: belayd's second socket (0600, in the 0700 Belay folder), the one `belayd --hook` talks to (ADR 0006).
// It feeds the session store and, only when you turned "answer from Belay" on, holds a Claude Code PermissionRequest open
// so you can answer it from Belay. The hold NEVER decides on its own (ADR 0005): timeout, a closed connection, the agent
// moving on or belayd stopping all answer with nothing, so the agent asks in its own terminal. Only `answer()`, called
// for a shell request from you, can allow. Nothing in a payload can answer (ADR 0011).
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { HookWire, type Session } from "@belay/protocol";
import { SessionStore } from "./store";

type Conn = { buf: string; hold?: string };
interface Held { id: string; session: string; sock: import("bun").Socket<Conn>; timer: ReturnType<typeof setTimeout> }

export interface GatewayOptions {
  socketPath: string;
  store: SessionStore;
  /** Starts off: a held question blocks the agent's own prompt in a terminal until it is answered or the time runs out. */
  hold?: { enabled: boolean; seconds: number };
  now?: () => number;
}

/** What Claude Code reads from a PermissionRequest hook. `deny` carries only your words, attributed to you (ADR 0020). */
export function permissionReply(decision: "allow" | "deny", userText?: string): string {
  const d = decision === "allow"
    ? { behavior: "allow" }
    : { behavior: "deny", message: userText?.trim()
      ? `The user reviewed this request in Belay and said no. Their reply, verbatim: "${userText.trim().slice(0, 500)}"`
      : "The user reviewed this request in Belay and said no." };
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: d } }) + "\n";
}

export class HookGateway {
  readonly hold: { enabled: boolean; seconds: number };
  private held = new Map<string, Held>();
  private server: import("bun").TCPSocketListener<Conn> | import("bun").UnixSocketListener<Conn>;
  private now: () => number;

  constructor(private o: GatewayOptions) {
    this.hold = o.hold ?? { enabled: false, seconds: 60 };
    this.now = o.now ?? Date.now;
    const path = o.socketPath;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path)) {
      if (!lstatSync(path).isSocket()) throw new Error(`${path} exists and is not a socket`);
      unlinkSync(path);
    }
    const self = this;
    this.server = Bun.listen<Conn>({
      unix: path,
      socket: {
        open(s) { s.data = { buf: "" }; },
        close(s) { if (s.data?.hold) self.release(s.data.hold, "closed"); },
        data(s, chunk) {
          if (s.data.hold) return; // already held: the hook has said everything it will say
          s.data.buf += chunk.toString();
          if (s.data.buf.length > 1_000_000) return s.end();
          const nl = s.data.buf.indexOf("\n");
          if (nl < 0) return;
          const line = s.data.buf.slice(0, nl);
          s.data.buf = "";
          try { self.handle(s, line); } catch { self.reply(s, ""); }
        },
      },
    });
    chmodSync(path, 0o600);
  }

  private reply(s: import("bun").Socket<Conn>, body: string) {
    try { s.write(body); s.end(); } catch { /* the hook went away */ }
  }

  private handle(s: import("bun").Socket<Conn>, line: string) {
    let w: HookWire;
    try { w = HookWire.parse(JSON.parse(line)); } catch { return this.reply(s, ""); }
    const requestId = randomUUID().slice(0, 8);
    const { session, ask } = this.o.store.ingest({ agent: w.agent, event: w.event, env: w.env, payload: w.payload }, requestId);
    if (!session) return this.reply(s, "");
    // The agent moved on (a new prompt, a finish, an end): any question still held for it is no longer waiting on the hook.
    if (!ask && ["UserPromptSubmit", "Stop", "StopFailure", "SessionEnd"].includes(w.event)) {
      for (const h of [...this.held.values()]) if (h.session === session.id) this.release(h.id, "moved-on");
    }
    // Only Claude Code's PermissionRequest is held; Codex's hook timeout is short (Perch uses 5 s, UNVERIFIED), so it is status only.
    if (ask && w.agent === "claude" && w.event === "PermissionRequest" && this.hold.enabled) {
      const ms = this.hold.seconds * 1000;
      const timer = setTimeout(() => this.release(requestId, "timeout"), ms);
      this.held.set(requestId, { id: requestId, session: session.id, sock: s, timer });
      s.data.hold = requestId;
      this.o.store.setHold(session.id, requestId, this.now() + ms);
      return;
    }
    this.reply(s, "");
  }

  /** Let a held hook go with no decision. */
  private release(requestId: string, _why: "timeout" | "closed" | "moved-on" | "stopped") {
    const h = this.held.get(requestId);
    if (!h) return;
    this.held.delete(requestId);
    clearTimeout(h.timer);
    h.sock.data.hold = undefined;
    this.o.store.setHold(h.session, requestId, null);
    this.reply(h.sock, "");
  }

  get socketPath() { return this.o.socketPath; }

  isHeld(requestId: string): boolean { return this.held.has(requestId); }

  /** Your answer. Returns false when the question is no longer held (too late). */
  answer(requestId: string, decision: "allow" | "deny", message?: string): boolean {
    const h = this.held.get(requestId);
    if (!h) return false;
    this.held.delete(requestId);
    clearTimeout(h.timer);
    h.sock.data.hold = undefined;
    this.reply(h.sock, permissionReply(decision, message));
    this.o.store.answered(h.session, requestId);
    return true;
  }

  stop() {
    for (const id of [...this.held.keys()]) this.release(id, "stopped");
    this.server.stop(true);
    if (existsSync(this.o.socketPath)) unlinkSync(this.o.socketPath);
  }
}

export type { Session };
