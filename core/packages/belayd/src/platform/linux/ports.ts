// Linux port scan: `ss -ltnp`. The working folder of each process is /proc/<pid>/cwd (injected for tests).
import { readlinkSync } from "node:fs";
import type { Exec, Listener, PortScanner, ScannedListener } from "../types";

/**
 * `ss -ltnp` rows:
 *   LISTEN 0 511 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=1234,fd=19))
 *   LISTEN 0 128 [::]:22 [::]:* users:(("sshd",pid=900,fd=4),("sshd",pid=1,fd=3))
 * A socket owned by another user has no `users:` part; we cannot attribute it, so it is skipped.
 */
export function parseSs(out: string): Listener[] {
  const res: Listener[] = [];
  const seen = new Set<string>();
  for (const line of out.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f[0] !== "LISTEN" || f.length < 6) continue;
    const m = /^(.*):(\d{1,5})$/.exec(f[3]!);
    const port = m ? Number(m[2]) : 0;
    if (!m || port < 1 || port > 65535) continue;
    const address = m[1]!.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
    for (const p of line.matchAll(/\("([^"]*)",pid=(\d+)/g)) {
      const pid = Number(p[2]);
      const key = `${pid}:${port}`;
      if (pid <= 0 || seen.has(key)) continue;
      seen.add(key);
      res.push({ pid, command: p[1]!.slice(0, 80), port, address });
    }
  }
  return res;
}

const procCwd = async (pid: number) => { try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return undefined; } };

export function ssScanner(exec: Exec, readCwd: (pid: number) => Promise<string | undefined> = procCwd): PortScanner {
  return {
    async scan(): Promise<ScannedListener[]> {
      const r = await exec(["ss", "-ltnp"]);
      if (r.code !== 0 && !r.stdout) return [];
      const all = parseSs(r.stdout);
      const cwds = new Map<number, string | undefined>();
      for (const pid of [...new Set(all.map((x) => x.pid))].slice(0, 400)) cwds.set(pid, await readCwd(pid));
      return all.map((x) => { const cwd = cwds.get(x.pid); return cwd ? { ...x, cwd } : x; });
    },
  };
}
