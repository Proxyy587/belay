// How belayd's local sockets are reached. On macOS and Linux a 0600 Unix socket (ADR 0006), unchanged. Windows has no usable Unix sockets
// for this, so there the same path holds a small 0600 *endpoint file* instead, and belayd listens on 127.0.0.1 (never any other address)
// on a random port. Every connection must open with `AUTH <token>`; the token is random per listener and lives only in that file, so only
// a process that can read your Belay folder can use it. Servers call `listenAt`, clients call `dialBun` / `dialNode`: both pick the right
// transport from what is at the path, so callers keep passing the same path everywhere.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { connect as nodeConnect, type Socket as NetSocket } from "node:net";
import { dirname } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Socket, SocketHandler } from "bun";

export type Mode = "unix" | "tcp";
export type Endpoint = { unix: string } | { host: string; port: number; token: string };

const LOOPBACK = "127.0.0.1";
const AUTH_MS = 5_000;
const AUTH_MAX = 512;

/** Unix sockets by default; TCP on Windows, or when BELAY_TRANSPORT=tcp (how this is tested on a Mac). */
export function transportMode(env: Record<string, string | undefined> = process.env, platform: string = process.platform): Mode {
  if (env.BELAY_TRANSPORT === "tcp") return "tcp";
  if (env.BELAY_TRANSPORT === "unix") return "unix";
  return platform === "win32" ? "tcp" : "unix";
}

/** Belay's per-user folder: Application Support on macOS, %APPDATA% on Windows, ~/.config on Linux. */
export function defaultStateRoot(home: string, env: Record<string, string | undefined> = process.env, platform: string = process.platform): string {
  const j = (...p: string[]) => p.join(platform === "win32" ? "\\" : "/");
  if (platform === "win32") return j(env.APPDATA || j(home, "AppData", "Roaming"), "Belay");
  if (platform === "darwin") return j(home, "Library", "Application Support", "Belay");
  return j(env.XDG_CONFIG_HOME || j(home, ".config"), "Belay");
}

function readEndpointFile(path: string): { host: string; port: number; token: string } | null {
  try {
    const j = JSON.parse(readFileSync(path, "utf8"));
    if (j?.belay === "tcp" && j.host === LOOPBACK && Number.isInteger(j.port) && typeof j.token === "string" && j.token) return { host: j.host, port: j.port, token: j.token };
  } catch { /* not an endpoint file */ }
  return null;
}

/** What is at this path: a Unix socket, an endpoint file, or nothing usable. */
export function endpointAt(path: string): Endpoint | null {
  let st;
  try { st = lstatSync(path); } catch { return null; }
  if (st.isSocket()) return { unix: path };
  if (st.isFile()) return readEndpointFile(path);
  return null;
}

/** Clear a stale socket or endpoint file at the path; never some other file. */
export function clearStale(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (!existsSync(path)) return;
  const st = lstatSync(path);
  if (!st.isSocket() && !(st.isFile() && readEndpointFile(path))) throw new Error(`${path} exists and is not a socket`);
  unlinkSync(path);
}

/** Whether a daemon is answering at this path right now. A leftover socket from a crash refuses the connection, so it is not live. */
export async function isLive(path: string, timeoutMs = 1500): Promise<boolean> {
  if (!endpointAt(path)) return false;
  try {
    const s = await Promise.race([dialBun<undefined>(path, { data() {}, error() {} }), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), timeoutMs))]);
    s.end();
    return true;
  } catch { return false; }
}

/** Remove what `listenAt` made. */
export function removeEndpoint(path: string) { try { unlinkSync(path); } catch { /* gone */ } }

function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Wrap handlers so a TCP connection is not seen by them until it has sent `AUTH <token>` as its first line. */
function gated<D>(h: SocketHandler<D>, token: string): SocketHandler<D> {
  type St = { ok: boolean; buf: string; timer: ReturnType<typeof setTimeout> };
  const st = new WeakMap<Socket<D>, St>();
  return {
    ...h,
    open(s) { st.set(s, { ok: false, buf: "", timer: setTimeout(() => s.end(), AUTH_MS) }); },
    close(s, e) { const x = st.get(s); if (x) { clearTimeout(x.timer); st.delete(s); if (x.ok) h.close?.(s, e); } },
    drain(s) { if (st.get(s)?.ok) h.drain?.(s); },
    data(s, chunk) {
      const x = st.get(s);
      if (!x) return;
      if (x.ok) return h.data?.(s, chunk);
      x.buf += chunk.toString();
      const nl = x.buf.indexOf("\n");
      if (nl < 0) { if (x.buf.length > AUTH_MAX) s.end(); return; }
      const line = x.buf.slice(0, nl).replace(/\r$/, "");
      if (!line.startsWith("AUTH ") || !same(line.slice(5), token)) return void s.end();
      clearTimeout(x.timer);
      x.ok = true;
      const rest = Buffer.from(x.buf.slice(nl + 1));
      x.buf = "";
      h.open?.(s);
      if (rest.length) h.data?.(s, rest);
    },
  };
}

export interface Listener { stop(force?: boolean): void; path: string; mode: Mode; hostname?: string; port?: number }

/** Listen at `path` the way this platform does it. The caller needs no other change. */
export function listenAt<D>(path: string, socket: SocketHandler<D>, mode: Mode = transportMode()): Listener {
  clearStale(path);
  if (mode === "unix") {
    const l = Bun.listen<D>({ unix: path, socket });
    chmodSync(path, 0o600);
    return { stop: (f) => { l.stop(f); removeEndpoint(path); }, path, mode };
  }
  const token = randomBytes(24).toString("hex");
  const l = Bun.listen<D>({ hostname: LOOPBACK, port: 0, socket: gated(socket, token) });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ belay: "tcp", host: LOOPBACK, port: l.port, token }), { mode: 0o600 });
  renameSync(tmp, path);
  return { stop: (f) => { l.stop(f); removeEndpoint(path); }, path, mode, hostname: l.hostname, port: l.port };
}

/** Bun client: `Bun.connect` to whatever is at the path, sending the token first when it is TCP. Rejects when nothing is there. */
export async function dialBun<D>(path: string, socket: SocketHandler<D>) {
  const ep = endpointAt(path);
  if (!ep) throw new Error(`ENOENT: nothing to connect to at ${path}`);
  if ("unix" in ep) return Bun.connect<D>({ unix: ep.unix, socket });
  return Bun.connect<D>({ hostname: ep.host, port: ep.port, socket: { ...socket, open(s) { s.write(`AUTH ${ep.token}\n`); socket.open?.(s); } } });
}

/** node:net client with the same rule. The AUTH line is written first, so whatever the caller writes next follows it. */
export function dialNode(path: string): NetSocket {
  const ep = endpointAt(path);
  if (!ep) return nodeConnect(path); // nothing there: the caller gets the usual ENOENT error event
  if ("unix" in ep) return nodeConnect(ep.unix);
  const s = nodeConnect({ port: ep.port, host: ep.host });
  s.write(`AUTH ${ep.token}\n`);
  return s;
}
