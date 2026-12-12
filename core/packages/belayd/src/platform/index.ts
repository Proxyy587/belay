// The one door to OS-specific behaviour. `createPlatform(os)` builds the pieces for an OS; `currentPlatform()` is the real one.
import { homedir } from "node:os";
import { join } from "node:path";
import { launchdService, defaultServiceEnv } from "./darwin/launchd";
import { osascriptNotifier } from "./darwin/notify";
import { lsofScanner } from "./darwin/ports";
import { notifySendNotifier } from "./linux/notify";
import { ssScanner } from "./linux/ports";
import { systemdService } from "./linux/systemd";
import { pathsFor } from "./paths";
import { spawnExec, spawnSh } from "./runner";
import type { Exec, OsId, Platform, PortScanner, Sh } from "./types";
import { toastNotifier } from "./win32/notify";
import { netstatScanner } from "./win32/ports";
import { taskService } from "./win32/taskscheduler";

export type { BackgroundService, Exec, Listener, Notifier, OsId, Paths, Platform, PortScanner, ScannedListener, Sh } from "./types";
export { pathsFor } from "./paths";
export { spawnExec, spawnSh } from "./runner";

export interface PlatformOptions {
  home?: string;
  env?: Record<string, string | undefined>;
  exec?: Exec;
  sh?: Sh;
  /** The belayd program a background service runs. */
  belayd?: string;
}

/** The OS id for this process; anything that is not Mac or Windows is treated as Linux. */
export const osId = (p: string = process.platform): OsId => (p === "darwin" || p === "win32" ? p : "linux");

/** Just the port scanner for an OS (what the Files pane and the workspace ports list use). */
export function portScannerFor(os: OsId, exec: Exec = spawnExec()): PortScanner {
  return os === "darwin" ? lsofScanner(exec) : os === "win32" ? netstatScanner(exec) : ssScanner(exec);
}

export function createPlatform(os: OsId, o: PlatformOptions = {}): Platform {
  const env = o.env ?? process.env;
  const home = o.home ?? env.HOME ?? env.USERPROFILE ?? homedir();
  const paths = pathsFor(os, home, env);
  const exec = o.exec ?? spawnExec(), sh = o.sh ?? spawnSh();
  const belayd = o.belayd ?? env.BELAYD_PATH ?? join(process.execPath, "..", os === "win32" ? "belayd.exe" : "belayd");
  const dir = paths.serviceDir, stateDir = paths.headlessDir;
  if (os === "darwin") {
    const e = defaultServiceEnv(env);
    return { os, paths, ports: lsofScanner(exec), service: launchdService(o.belayd ? { ...e, belayd: o.belayd } : e), notifier: osascriptNotifier(sh) };
  }
  if (os === "win32") return { os, paths, ports: netstatScanner(exec), service: taskService({ dir, stateDir, belayd, run: sh }), notifier: toastNotifier(sh) };
  return { os, paths, ports: ssScanner(exec), service: systemdService({ dir, stateDir, belayd, run: sh }), notifier: notifySendNotifier(sh) };
}

let cached: Platform | undefined;
export function currentPlatform(): Platform { return (cached ??= createPlatform(osId())); }
