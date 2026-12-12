// Which dev servers a workspace has running: the TCP ports being listened on by processes whose working folder is inside the
// workspace. Our own small scanner (no code from another project); the OS tool (lsof, ss, netstat) lives in `platform/`.
// Looking is read-only. Stopping one is a card (flow).
import { realpathSync } from "node:fs";
import { join, sep } from "node:path";
import type { PortEntry, Workspace } from "@belay/protocol";
import { parseCwds, parseListeners } from "../platform/darwin/ports";
import { osId, portScannerFor, spawnExec, type Exec, type Listener, type OsId } from "../platform";
import { configDir, parsePortLabels, readInside } from "./paradevimport";
import type { GitFlow } from "./gitflow";
import type { Result, Workspaces } from "./service";

export type { Exec, Listener } from "../platform";
export { parseCwds, parseListeners };

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const within = (parent: string, child: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Everything listening on this machine with the folder its process works in. Empty when the OS tool cannot answer. */
export async function scanListeners(exec: Exec = spawnExec(), os: OsId = osId()): Promise<(Listener & { cwd: string })[]> {
  const all = await portScannerFor(os, exec).scan();
  return all.filter((x): x is Listener & { cwd: string } => x.cwd !== undefined).map((x) => ({ ...x, cwd: real(x.cwd) }));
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
  /** Which OS tool to scan with (default: this machine; tests pick one). */
  os?: OsId;
  /** Sends the signal. Tests pass a fake. */
  kill?: (pid: number, signal: NodeJS.Signals) => void;
}

export class Ports {
  private exec: Exec;
  private kill: (pid: number, signal: NodeJS.Signals) => void;
  constructor(private o: PortsOptions) {
    this.exec = o.exec ?? spawnExec();
    this.kill = o.kill ?? ((pid, sig) => process.kill(pid, sig));
  }

  private liveWorkspaces(): Workspace[] { return this.o.ws.list().workspaces.filter((w) => !w.archived); }

  private async scan(id: string): Promise<Result<{ ws: Workspace; ports: PortEntry[] }>> {
    const w = this.o.ws.live(id);
    if (!w.ok) return w;
    const project = this.o.ws.project(w.value.projectId);
    const labels = portLabels(w.value, project?.path ?? w.value.path, project?.imported?.ports ?? []);
    return ok({ ws: w.value, ports: portsOf(w.value, this.liveWorkspaces(), await scanListeners(this.exec, this.o.os), labels) });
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
