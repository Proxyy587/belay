// Dev ports per workspace: which local TCP servers are listening, and which of them belong to a workspace.
// A listener belongs to a workspace when its process's current directory is inside the workspace folder, or when the repo's
// `.belay/config.toml` lists the port. Read on demand (when the Files/browser pane asks), never polled.
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import type { DevPort } from "@belay/protocol";

export interface Listener { pid: number; command: string; port: number }

/** `lsof -F pcn` output for listening sockets. IPv4 and IPv6 rows for one port collapse to one. */
export function parseListeners(out: string): Listener[] {
  const seen = new Set<string>();
  const res: Listener[] = [];
  let pid = 0, command = "";
  for (const line of out.split("\n")) {
    const tag = line[0], val = line.slice(1);
    if (tag === "p") pid = Number(val);
    else if (tag === "c") command = val;
    else if (tag === "n") {
      const m = /:(\d+)$/.exec(val);
      if (!m) continue;
      const port = Number(m[1]);
      const k = `${pid}:${port}`;
      if (port > 0 && port < 65536 && pid > 0 && !seen.has(k)) { seen.add(k); res.push({ pid, command, port }); }
    }
  }
  return res;
}

/** `lsof -d cwd -F pn` output: pid to its current directory. */
export function parseCwds(out: string): Map<number, string> {
  const m = new Map<number, string>();
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) m.set(pid, line.slice(1));
  }
  return m;
}

export function belongs(listeners: Listener[], cwds: Map<number, string>, root: string, declared: number[]): DevPort[] {
  const dec = new Set(declared);
  const out = new Map<number, DevPort>();
  for (const l of listeners) {
    const cwd = cwds.get(l.pid);
    const here = cwd !== undefined && (cwd === root || cwd.startsWith(root + sep));
    if (!here && !dec.has(l.port)) continue;
    if (!out.has(l.port)) out.set(l.port, { port: l.port, pid: l.pid, command: l.command.slice(0, 80), declared: dec.has(l.port) });
  }
  return [...out.values()].sort((a, b) => a.port - b.port).slice(0, 32);
}

async function lsof(args: string[]): Promise<string> {
  try {
    const p = Bun.spawn(["lsof", ...args], { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const t = setTimeout(() => p.kill(), 4000);
    const out = await new Response(p.stdout).text();
    await p.exited; clearTimeout(t);
    return out;
  } catch { return ""; }
}

export async function devPorts(root: string, declared: number[]): Promise<DevPort[]> {
  let real = root;
  try { real = realpathSync(root); } catch { return []; }
  const listeners = parseListeners(await lsof(["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]));
  if (!listeners.length) return [];
  const pids = [...new Set(listeners.map((l) => l.pid))].join(",");
  const cwds = parseCwds(await lsof(["-a", "-p", pids, "-d", "cwd", "-F", "pn"]));
  return belongs(listeners, cwds, real, declared);
}
