// The process that owns the shells (Paradev's pty-daemon, the one idea that makes its terminals feel solid): it is not a child of the app,
// so quitting Belay leaves the shells running, and the next `belayd` adopts them with their recent output. It is the same binary started
// as `belayd --ptyd`; it listens on a 0600 Unix socket (ADR 0006), keeps a bounded replay buffer per shell, and exits by itself once no shell
// is alive and nobody has been connected for a minute.
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import type { Socket } from "bun";
import { drain, writeAll } from "./sockwrite";

const MAX_BUFFER = 200_000;
const IDLE_EXIT_MS = 60_000;

interface Shell { tid: string; thread: string; name: string; cwd: string; buf: string; exit: number | null; startedAt: number; proc: ReturnType<typeof Bun.spawn> }
type Json = Record<string, any>;

export function runPtyd(socketPath: string, opts: { idleMs?: number } = {}) {
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
  if (existsSync(socketPath)) {
    if (!lstatSync(socketPath).isSocket()) throw new Error(`${socketPath} exists and is not a socket`);
    unlinkSync(socketPath);
  }
  const shells = new Map<string, Shell>();
  const clients = new Set<Socket<{ buf: string }>>();
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const dec = new TextDecoder();
  const emit = (o: Json) => { const line = JSON.stringify(o) + "\n"; for (const c of clients) writeAll(c, line); };

  const maybeIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (clients.size === 0 && ![...shells.values()].some((s) => s.exit === null)) idleTimer = setTimeout(() => { server.stop(true); try { unlinkSync(socketPath); } catch { /* gone */ } process.exit(0); }, opts.idleMs ?? IDLE_EXIT_MS);
  };

  function open(m: Json) {
    const tid = String(m.tid);
    if (shells.has(tid)) return { ok: false, why: "that terminal id is taken" };
    const sh: Shell = { tid, thread: String(m.thread ?? ""), name: String(m.name ?? tid).slice(0, 40), cwd: String(m.cwd ?? "/"), buf: "", exit: null, startedAt: Date.now(), proc: null as never };
    try {
      sh.proc = Bun.spawn(m.cmd as string[], {
        cwd: sh.cwd, env: m.env as Record<string, string>,
        terminal: { cols: Number(m.cols) || 120, rows: Number(m.rows) || 32, data(_t: unknown, d: Uint8Array) { const s = dec.decode(d, { stream: true }); sh.buf = (sh.buf + s).slice(-MAX_BUFFER); emit({ ev: "data", tid, data: s }); } },
      } as never);
    } catch (e) { return { ok: false, why: String(e).slice(0, 200) }; }
    shells.set(tid, sh);
    void sh.proc.exited.then((code) => { sh.exit = code; emit({ ev: "exit", tid, code }); maybeIdle(); });
    return { ok: true };
  }

  function handle(s: Socket<{ buf: string }>, line: string) {
    let m: Json;
    try { m = JSON.parse(line); } catch { return; }
    const re = m.id;
    const reply = (o: Json) => writeAll(s, JSON.stringify({ re, ...o }) + "\n");
    const sh = m.tid ? shells.get(String(m.tid)) : undefined;
    switch (m.op) {
      case "open": return reply(open(m));
      case "write": (sh?.proc as any)?.terminal?.write(String(m.data ?? "")); return;
      case "resize": try { (sh?.proc as any)?.terminal?.resize?.(Number(m.cols) || 120, Number(m.rows) || 32); } catch { /* not supported */ } return;
      case "kill": if (sh) { try { sh.proc.kill(); } catch { /* gone */ } try { (sh.proc as any).terminal?.close?.(); } catch { /* closed */ } shells.delete(sh.tid); maybeIdle(); } return reply({ ok: true });
      case "list": return reply({ ok: true, shells: [...shells.values()].map((x) => ({ tid: x.tid, thread: x.thread, name: x.name, cwd: x.cwd, exit: x.exit, startedAt: x.startedAt, buf: x.buf })) });
      case "ping": return reply({ ok: true, pid: process.pid });
    }
  }

  const server = Bun.listen<{ buf: string }>({
    unix: socketPath,
    socket: {
      open(s) { s.data = { buf: "" }; clients.add(s); if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } },
      close(s) { clients.delete(s); maybeIdle(); },
      drain(s) { drain(s); },
      data(s, chunk) {
        s.data.buf += chunk.toString();
        if (s.data.buf.length > 4_000_000) return s.end();
        let nl: number;
        while ((nl = s.data.buf.indexOf("\n")) >= 0) { const line = s.data.buf.slice(0, nl); s.data.buf = s.data.buf.slice(nl + 1); if (line.trim()) handle(s, line); }
      },
    },
  });
  chmodSync(socketPath, 0o600);
  maybeIdle();
  return { stop() { for (const x of shells.values()) try { x.proc.kill(); } catch { /* gone */ } server.stop(true); try { unlinkSync(socketPath); } catch { /* gone */ } } };
}
