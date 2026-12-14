// belayd's side of the PTY owner: finds the daemon (or starts it detached, so it outlives the app), and exposes the shells as `Pty`
// objects for `Terminals`. Messages sent before the connection is ready are queued in order, so callers never wait.
import type { Socket as NetSocket } from "node:net";
import { dialNode } from "../transport";
import { existsSync } from "node:fs";
import type { Pty, PtySpawn } from "./terminal";

type Json = Record<string, any>;
export interface ShellRow { tid: string; thread: string; name: string; cwd: string; exit: number | null; startedAt: number; buf: string }

export class PtyClient {
  private sock: NetSocket | null = null;
  private queue: string[] = [];
  private seq = 0;
  private waiting = new Map<number, (m: Json) => void>();
  private buf = "";
  private ready: Promise<void>;
  private data = new Map<string, (s: string) => void>();
  private exits = new Map<string, (code: number) => void>();

  constructor(private o: { socketPath: string; command: string[]; startDaemon?: boolean }) {
    this.ready = this.connectOrStart();
  }

  private tryConnect(): Promise<NetSocket | null> {
    return new Promise((resolve) => {
      if (!existsSync(this.o.socketPath)) return resolve(null);
      const s = dialNode(this.o.socketPath);
      s.once("connect", () => resolve(s));
      s.once("error", () => resolve(null));
    });
  }

  private async connectOrStart() {
    let s = await this.tryConnect();
    if (!s && this.o.startDaemon !== false) {
      // Detached and with no stdio: it must not die with this process or the app that started it.
      Bun.spawn([...this.o.command, "--ptyd", "--socket", this.o.socketPath], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true } as never).unref();
      for (let i = 0; i < 50 && !s; i++) { await new Promise((r) => setTimeout(r, 100)); s = await this.tryConnect(); }
    }
    if (!s) throw new Error("the terminal daemon did not start");
    this.sock = s;
    s.on("data", (d) => {
      this.buf += d.toString();
      let nl: number;
      while ((nl = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, nl); this.buf = this.buf.slice(nl + 1);
        let m: Json; try { m = JSON.parse(line); } catch { continue; }
        if (m.ev === "data") this.data.get(m.tid)?.(m.data);
        else if (m.ev === "exit") this.exits.get(m.tid)?.(m.code);
        else if (m.re !== undefined) { this.waiting.get(m.re)?.(m); this.waiting.delete(m.re); }
      }
    });
    s.on("close", () => { this.sock = null; });
    for (const q of this.queue.splice(0)) s.write(q);
  }

  private post(o: Json) {
    const line = JSON.stringify(o) + "\n";
    if (this.sock) this.sock.write(line); else this.queue.push(line);
  }
  private ask(o: Json): Promise<Json> {
    return new Promise((resolve) => { const id = ++this.seq; this.waiting.set(id, resolve); this.post({ id, ...o }); setTimeout(() => { if (this.waiting.delete(id)) resolve({ ok: false, why: "timed out" }); }, 15_000).unref?.(); });
  }

  /** Shells the daemon is already holding (from before this belayd started). */
  async list(): Promise<ShellRow[]> { await this.ready.catch(() => undefined); const r = await this.ask({ op: "list" }); return Array.isArray(r.shells) ? r.shells : []; }
  async ping(): Promise<boolean> { try { await this.ready; return (await this.ask({ op: "ping" })).ok === true; } catch { return false; } }

  /** A shell in the daemon as a `Pty`. `tid` is kept by the daemon, so it is the same after belayd restarts. */
  pty(tid: string, onData: (s: string) => void): Pty & { exitedWith(f: (c: number) => void): void } {
    this.data.set(tid, onData);
    let resolve!: (n: number) => void;
    const exited = new Promise<number>((r) => (resolve = r));
    this.exits.set(tid, (c) => { resolve(c); this.data.delete(tid); this.exits.delete(tid); });
    return { write: (s) => this.post({ op: "write", tid, data: s }), resize: (cols, rows) => this.post({ op: "resize", tid, cols, rows }), kill: () => { this.post({ op: "kill", tid }); this.data.delete(tid); this.exits.delete(tid); resolve(-1); }, exited, exitedWith: () => undefined };
  }

  /** Use as `Terminals`' spawner: opens the shell in the daemon. */
  spawner(): PtySpawn {
    return (cmd, o, onData) => {
      const tid = o.id ?? `t${Date.now().toString(36)}`;
      const p = this.pty(tid, onData);
      this.post({ op: "open", id: ++this.seq, tid, thread: o.thread ?? "", name: o.name ?? tid, cwd: o.cwd, env: o.env, cmd, cols: o.cols, rows: o.rows });
      return p;
    };
  }

  close() { try { this.sock?.destroy(); } catch { /* closed */ } this.sock = null; }
}
