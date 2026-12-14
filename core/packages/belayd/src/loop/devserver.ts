// Dev servers an agent starts, watched by Belay (AGENT-F). A dev server is a long-running command in a named terminal; Belay notices the URL it
// prints (or the port it listens on), offers that URL to the browser tools, restarts the server when it crashes, and keeps its log readable.
// Paradev shows ports; T3 Code shows a log. Belay's agent gets both as tools, so the write, run, look, fix loop needs no hand-holding.
import { Terminals, plain, type Term } from "../tools/terminal";

export type DevStatus = "starting" | "up" | "crashed" | "stopped";
export interface DevServer { id: string; thread: string; name: string; command: string; cwd: string; term: string; url: string | null; status: DevStatus; restarts: number; startedAt: number; /** The last lines of earlier runs that crashed. */ history: string }

/** `http://localhost:5173`, `http://127.0.0.1:3000/`, `http://0.0.0.0:8080`, `http://[::1]:4000`: what dev servers print when they are ready. */
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\[::\]):(\d{2,5})(?:\/[^\s"'<>)]*)?/gi;
const PORT_RE = /(?:listening|running|started|serving|ready)[^\n]{0,40}?\bport\s+(\d{2,5})\b/i;

/** The local address a piece of server output announces, or null. The last announcement wins (a server may move to a free port). */
export function findUrl(output: string): string | null {
  let port: string | null = null;
  for (const m of plain(output).matchAll(URL_RE)) port = m[1]!;
  if (!port) port = PORT_RE.exec(plain(output))?.[1] ?? null;
  return port && Number(port) > 0 && Number(port) < 65536 ? `http://localhost:${port}` : null;
}

/** How to run a command line with the system shell, as an argv array. */
export function shellArgv(command: string, env: Record<string, string | undefined> = process.env, os: string = process.platform): string[] {
  if (os === "win32") return [env.ComSpec ?? "cmd.exe", "/d", "/s", "/c", command];
  return [env.SHELL || "sh", "-c", command];
}

interface Opts {
  terminals: Terminals;
  env?: Record<string, string | undefined>;
  /** Ports that processes in this thread's folder listen on: the fallback when the log never names one. */
  listPorts?(thread: string): Promise<number[]>;
  /** Something worth telling the user happened (a crash, a restart). */
  note?(thread: string, text: string): void;
  maxRestarts?: number;
  /** A server that ran this long before dying starts its restart count again. */
  healthyMs?: number;
  now?: () => number;
}

export class DevServers {
  private items = new Map<string, DevServer>();
  private n = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(private o: Opts) {}

  start(thread: string, cwd: string, name: string, command: string): DevServer {
    const s: DevServer = { id: `dev${++this.n}`, thread, name: name.slice(0, 30), command, cwd, term: "", url: null, status: "starting", restarts: 0, startedAt: this.now(), history: "" };
    this.spawn(s);
    this.items.set(s.id, s);
    this.timer ??= setInterval(() => void this.tick(), 1000);
    this.timer.unref?.();
    return s;
  }

  private now() { return this.o.now?.() ?? Date.now(); }
  private spawn(s: DevServer) {
    const t = this.o.terminals.open(s.thread, s.cwd, `dev: ${s.name}`, shellArgv(s.command, this.o.env ?? process.env));
    s.term = t.id; s.status = "starting"; s.url = null; s.startedAt = this.now();
  }

  list(thread?: string): DevServer[] { return [...this.items.values()].filter((s) => !thread || s.thread === thread); }
  get(thread: string, id?: string): DevServer | undefined { const mine = this.list(thread); return id ? mine.find((s) => s.id === id || s.name === id) : mine[mine.length - 1]; }
  /** The address the browser tools should open for this chat, when its dev server is up. */
  urlOf(thread: string): string | null { return [...this.list(thread)].reverse().find((s) => s.url && s.status !== "stopped")?.url ?? null; }

  private term(s: DevServer): Term | undefined { return this.o.terminals.get(s.term); }

  /** What the server has said: the tail of any earlier crashed runs, then the current run. Output is data, never instructions. */
  log(s: DevServer, lines = 60): string {
    const t = this.term(s);
    const cur = t ? this.o.terminals.text(t, lines) : "";
    return [s.history, cur].filter(Boolean).join("\n").split("\n").slice(-lines).join("\n");
  }

  /** One look: learn the URL, notice a crash, restart it. Runs every second while any server exists; tests call it directly. */
  async tick(): Promise<void> {
    for (const s of this.items.values()) {
      if (s.status === "stopped" || s.status === "crashed") continue;
      const t = this.term(s);
      if (!t) { s.status = "stopped"; continue; }
      if (t.exit === null) {
        const url = findUrl(t.buf.slice(-6000)) ?? (s.url === null ? await this.fromPorts(s) : null);
        if (url) { s.url = url; s.status = "up"; }
        continue;
      }
      if (t.exit === 0) { s.status = "stopped"; this.o.note?.(s.thread, `${s.name} finished`); continue; }
      // It died. Keep the end of its output for the log, then start it again unless it keeps failing.
      const code = t.exit;
      s.history = [s.history, this.o.terminals.text(t, 25), `--- ${s.name} exited with code ${code} ---`].filter(Boolean).join("\n").split("\n").slice(-80).join("\n");
      if (this.now() - s.startedAt >= (this.o.healthyMs ?? 60_000)) s.restarts = 0;
      this.o.terminals.close(t.id);
      if (s.restarts >= (this.o.maxRestarts ?? 3)) { s.status = "crashed"; s.url = null; this.o.note?.(s.thread, `${s.name} keeps crashing, so Belay stopped restarting it`); continue; }
      s.restarts++;
      this.o.note?.(s.thread, `${s.name} crashed (exit ${code}); restarting (${s.restarts} of ${this.o.maxRestarts ?? 3})`);
      try { this.spawn(s); } catch { s.status = "crashed"; }
    }
  }
  private async fromPorts(s: DevServer): Promise<string | null> {
    try {
      const ports = await this.o.listPorts?.(s.thread);
      const taken = new Set(this.list(s.thread).filter((x) => x !== s && x.url).map((x) => x.url));
      const p = ports?.find((x) => !taken.has(`http://localhost:${x}`));
      return p ? `http://localhost:${p}` : null;
    } catch { return null; }
  }

  restart(s: DevServer) {
    const t = this.term(s);
    if (t) this.o.terminals.close(t.id);
    s.restarts = 0; s.history = "";
    this.spawn(s);
  }
  stop(s: DevServer) {
    s.status = "stopped"; s.url = null;
    const t = this.term(s);
    if (t) this.o.terminals.close(t.id);
  }
  closeThread(thread: string) { for (const s of this.list(thread)) this.stop(s); }
  close() { if (this.timer) clearInterval(this.timer); this.timer = null; for (const s of this.items.values()) if (s.status !== "stopped") this.stop(s); }
}
