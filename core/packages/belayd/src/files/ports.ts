// Dev ports per workspace: which local TCP servers are listening, and which of them belong to a workspace.
// A listener belongs to a workspace when its process's current directory is inside the workspace folder, or when the repo's
// `.belay/config.toml` lists the port. Read on demand (when the Files/browser pane asks), never polled.
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import type { DevPort } from "@belay/protocol";
import { parseCwds, parseListeners } from "../platform/darwin/ports";
import { portScannerFor, osId, type OsId } from "../platform";

export type Listener = { pid: number; command: string; port: number };
export { parseCwds, parseListeners };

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

export async function devPorts(root: string, declared: number[], os: OsId = osId()): Promise<DevPort[]> {
  let real = root;
  try { real = realpathSync(root); } catch { return []; }
  const listeners = await portScannerFor(os).scan();
  if (!listeners.length) return [];
  const cwds = new Map<number, string>();
  for (const l of listeners) if (l.cwd) cwds.set(l.pid, l.cwd);
  return belongs(listeners, cwds, real, declared);
}
