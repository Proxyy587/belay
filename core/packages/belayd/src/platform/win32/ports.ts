// Windows port scan: `netstat -ano` for sockets and pids, `tasklist` for program names. Windows has no cheap way to read another
// process's working folder, so `cwd` is absent: a port counts for a workspace only when the project's config declares it.
import type { Exec, Listener, PortScanner, ScannedListener } from "../types";

/**
 *   Proto  Local Address          Foreign Address        State           PID
 *   TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1128
 *   TCP    [::]:445               [::]:0                 LISTENING       4
 * The State word is localized, so a listener is a TCP row whose foreign port is 0.
 */
export function parseNetstat(out: string): { pid: number; port: number; address: string }[] {
  const res: { pid: number; port: number; address: string }[] = [];
  const seen = new Set<string>();
  for (const line of out.split(/\r?\n/)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 5 || f[0]!.toUpperCase() !== "TCP") continue;
    const local = /^(.*):(\d{1,5})$/.exec(f[1]!), foreign = /:(\d{1,5})$/.exec(f[2]!);
    if (!local || !foreign || Number(foreign[1]) !== 0) continue;
    const port = Number(local[2]), pid = Number(f[f.length - 1]);
    if (port < 1 || port > 65535 || !Number.isInteger(pid) || pid <= 0) continue;
    const key = `${pid}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    res.push({ pid, port, address: local[1]!.replace(/^\[|\]$/g, "") });
  }
  return res;
}

/** `tasklist /FO CSV /NH`: "node.exe","1234","Console","1","45,000 K" */
export function parseTasklist(out: string): Map<number, string> {
  const m = new Map<number, string>();
  for (const line of out.split(/\r?\n/)) {
    const c = /^"([^"]*)","(\d+)"/.exec(line.trim());
    if (c) m.set(Number(c[2]), c[1]!);
  }
  return m;
}

export function netstatScanner(exec: Exec): PortScanner {
  return {
    async scan(): Promise<ScannedListener[]> {
      const r = await exec(["netstat", "-ano", "-p", "TCP"]);
      if (r.code !== 0 && !r.stdout) return [];
      const rows = parseNetstat(r.stdout);
      if (!rows.length) return [];
      const names = parseTasklist((await exec(["tasklist", "/FO", "CSV", "/NH"])).stdout);
      return rows.map((x): Listener => ({ ...x, command: (names.get(x.pid) ?? "").slice(0, 80) }));
    },
  };
}
