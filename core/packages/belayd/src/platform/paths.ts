import { join } from "node:path";
import type { OsId, Paths } from "./types";

/** Every Belay folder and socket, per OS. The only place a `~/Library` (or its Linux and Windows equivalents) is spelled out. */
export function pathsFor(os: OsId, home: string, env: Record<string, string | undefined> = {}): Paths {
  const headlessDir = join(home, ".belay/headless");
  let appDir: string, serviceDir: string;
  if (os === "darwin") {
    appDir = join(home, "Library/Application Support/Belay");
    serviceDir = env.BELAY_LAUNCH_AGENTS_DIR || join(home, "Library/LaunchAgents");
  } else if (os === "win32") {
    appDir = join(env.APPDATA || join(home, "AppData", "Roaming"), "Belay");
    serviceDir = join(appDir, "service");
  } else {
    appDir = join(env.XDG_DATA_HOME || join(home, ".local/share"), "belay");
    serviceDir = join(env.XDG_CONFIG_HOME || join(home, ".config"), "systemd/user");
  }
  return {
    os, home, appDir, headlessDir, serviceDir,
    belaydSocket: join(appDir, "belayd.sock"),
    hooksSocket: join(appDir, "hooks.sock"),
    agentHooksSocket: join(appDir, "agent-hooks.sock"),
    headlessSocket: join(headlessDir, "belayd.sock"),
  };
}
