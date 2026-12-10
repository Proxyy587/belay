// Which dev servers a workspace has running: the TCP ports being listened on by processes whose working folder is inside the
// workspace. Our own small scanner on the Mac's `lsof` (no code from another project: Paradev's port-scanner drags in pidtree,
// Windows and /proc paths, and its own shared package; Belay is Mac-only). Looking is read-only. Stopping one is a card (flow).
import { realpathSync } from "node:fs";
import { join, sep } from "node:path";
import type { PortEntry, Workspace } from "@belay/protocol";
import { configDir, parsePortLabels, readInside } from "./paradevimport";
import type { GitFlow } from "./gitflow";
import type { Result, Workspaces } from "./service";

export interface Listener { pid: number; command: string; port: number; address: string }
export type Exec = (argv: string[]) => Promise<{ code: number; stdout: string }>;

const LSOF = "/usr/sbin/lsof";

export const lsofExec: Exec = async (argv) => {
  try {
    const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
    const timer = setTimeout(() => proc.kill(), 5000);
    try { return { code: await proc.exited, stdout: await new Response(proc.stdout).text() }; } finally { clearTimeout(timer); }
  } catch { return { code: 127, stdout: "" }; }
};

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
const within = (parent: string, child: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Everything listening on this Mac with the folder its process works in. Empty when `lsof` cannot answer. */
export async function scanListeners(exec: Exec = lsofExec): Promise<(Listener & { cwd: string })[]> {
  const l = await exec([LSOF, "-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]);
  if (l.code !== 0 && !l.stdout) return [];
  const all = parseListeners(l.stdout);
  if (all.length === 0) return [];
  const pids = [...new Set(all.map((x) => x.pid))].slice(0, 400);
  const c = await exec([LSOF, "-nP", "-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")]);
  const cwds = parseCwds(c.stdout);
  return all.filter((x) => cwds.has(x.pid)).map((x) => ({ ...x, cwd: real(cwds.get(x.pid)!) }));
}

/** The workspace a folder belongs to: the one with the longest path that contains it (a Local workspace's folder can hold others). */
export function ownerOf(cwd: string, workspaces: Workspace[]): Workspace | undefined {
  let best: Workspace | undefined, bestLen = -1;
  for (const w of workspaces) {
    const p = real(w.path);
    if (within(p, cwd) && p.length > bestLen) { best = w; bestLen = p.length; }
  }
  return best;
}

/** Labels for a workspace's ports: `ports.json` in its config folder (or the project's), then imported labels. */
export function portLabels(ws: Workspace, projectPath: string, imported: { port: number; label: string }[]): Map<number, string> {
  const m = new Map<number, string>();
  for (const i of imported) if (i.label) m.set(i.port, i.label);
  for (const root of [projectPath, ws.path]) {
    const r = readInside(root, join(root, configDir(root), "ports.json"));
    if (r && "text" in r) for (const p of parsePortLabels(r.text)) if (p.label) m.set(p.port, p.label);
  }
  return m;
}

/** The ports of one workspace, lowest first. `all` is every live workspace, so a nested folder goes to its own owner. */
export function portsOf(ws: Workspace, all: Workspace[], listeners: (Listener & { cwd: string })[], labels: Map<number, string>): PortEntry[] {
  return listeners
    .filter((l) => ownerOf(l.cwd, all)?.id === ws.id)
    .map((l): PortEntry => ({ port: l.port, pid: l.pid, process: l.command, address: l.address, label: labels.get(l.port) ?? "", url: `http://localhost:${l.port}` }))
    .sort((a, b) => a.port - b.port || a.pid - b.pid)
    .slice(0, 64);
}

// ---- the service: list a workspace's ports, and propose stopping one

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

export interface PortsOptions {
  ws: Workspaces;
  flow: GitFlow;
  exec?: Exec;
  /** Sends the signal. Tests pass a fake. */
  kill?: (pid: number, signal: NodeJS.Signals) => void;
}

export class Ports {
  private exec: Exec;
  private kill: (pid: number, signal: NodeJS.Signals) => void;
  constructor(private o: PortsOptions) {
    this.exec = o.exec ?? lsofExec;
    this.kill = o.kill ?? ((pid, sig) => process.kill(pid, sig));
  }

  private liveWorkspaces(): Workspace[] { return this.o.ws.list().workspaces.filter((w) => !w.archived); }

  private async scan(id: string): Promise<Result<{ ws: Workspace; ports: PortEntry[] }>> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    const project = this.o.ws.project(w.value.projectId);
    const labels = portLabels(w.value, project?.path ?? w.value.path, project?.imported?.ports ?? []);
    return ok({ ws: w.value, ports: portsOf(w.value, this.liveWorkspaces(), await scanListeners(this.exec), labels) });
  }

  async list(id: string): Promise<Result<PortEntry[]>> {
    const r = await this.scan(id);
    return r.ok ? ok(r.value.ports) : r;
  }

  /** Make the card. Nothing is stopped until the user answers it, and the answer re-checks that the same process still owns the port. */
  async proposeKill(id: string, pid: number, port: number, origin: "you" | "agent"): Promise<Result<true>> {
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return no("that is not a process Belay will stop");
    const first = await this.scan(id);
    if (!first.ok) return first;
    const hit = first.value.ports.find((p) => p.pid === pid && p.port === port);
    if (!hit) return no(`nothing in this workspace is listening on port ${port} with that process any more`);
    const name = hit.process || "the process";
    const lines = [`kill -TERM ${pid}`, `Asks ${name} (pid ${pid}), which is listening on port ${port} for "${first.value.ws.title}", to quit. Nothing else is touched.`];
    const made = this.o.flow.proposeExec(id, "port.kill", origin, `Stop ${name} on port ${port}`, lines, async () => {
      const again = await this.scan(id);
      if (!again.ok) return { ok: false, message: again.why };
      if (!again.value.ports.some((p) => p.pid === pid && p.port === port)) return { ok: false, message: `Port ${port} is no longer held by that process. Nothing was stopped.` };
      try { this.kill(pid, "SIGTERM"); } catch (e) { return { ok: false, message: `Could not stop it: ${String(e instanceof Error ? e.message : e).slice(0, 160)}` }; }
      return { ok: true, message: `Asked ${name} on port ${port} to quit.` };
    });
    return made.ok ? ok(true) : made;
  }
}
