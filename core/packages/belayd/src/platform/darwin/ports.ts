// macOS port scan: `lsof`. Moved here from workspaces/ports.ts and files/ports.ts (T-09); the parsers are unchanged.
import { realpathSync } from "node:fs";
import type { Exec, Listener, PortScanner, ScannedListener } from "../types";

const LSOF = "/usr/sbin/lsof";

/** `lsof -nP -iTCP -sTCP:LISTEN -F pcn`: "p<pid>", "c<command>", then "f<fd>" and "n<address:port>" per socket. */
export function parseListeners(out: string): Listener[] {
  const res: Listener[] = [];
  const seen = new Set<string>();
  let pid = 0, command = "";
  for (const line of out.split("\n")) {
    const tag = line[0], v = line.slice(1);
    if (tag === "p") { pid = Number(v) || 0; command = ""; }
    else if (tag === "c") command = v;
    else if (tag === "n" && pid > 0) {
      const m = v.match(/^(.*):(\d{1,5})$/);
      const port = m ? Number(m[2]) : 0;
      if (!m || port < 1 || port > 65535) continue;
      const key = `${pid}:${port}`;
      if (seen.has(key)) continue; // IPv4 and IPv6 sockets of one server are one server
      seen.add(key);
      res.push({ pid, command: command.slice(0, 80), port, address: m[1]!.replace(/^\[|\]$/g, "") });
    }
  }
  return res;
}

/** `lsof -a -d cwd -Fpn -p ...`: pid to working folder. */
export function parseCwds(out: string): Map<number, string> {
  const m = new Map<number, string>();
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1)) || 0;
    else if (line[0] === "n" && pid > 0 && line[1] === "/") m.set(pid, line.slice(1));
  }
  return m;
}

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };

export function lsofScanner(exec: Exec): PortScanner {
  return {
    async scan(): Promise<ScannedListener[]> {
      const l = await exec([LSOF, "-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]);
      if (l.code !== 0 && !l.stdout) return [];
      const all = parseListeners(l.stdout);
      if (all.length === 0) return [];
      const pids = [...new Set(all.map((x) => x.pid))].slice(0, 400);
      const c = await exec([LSOF, "-nP", "-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")]);
      const cwds = parseCwds(c.stdout);
      return all.map((x) => (cwds.has(x.pid) ? { ...x, cwd: real(cwds.get(x.pid)!) } : x));
    },
  };
}
