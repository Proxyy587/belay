// Where a person's CLIs (claude, codex, ...) live on each OS, and what the program files are called. The one place that knows
// Homebrew, npm's Windows folder or `.exe`/`.cmd` (ADR 0045); detection and every child-process PATH ask here.
import { join } from "node:path";
import type { OsId } from "./types";

type Env = Record<string, string | undefined>;

export const pathDelimiter = (os: OsId) => (os === "win32" ? ";" : ":");

/** The file names a program can have: Windows installs `.exe` or npm's `.cmd` shim; elsewhere the bare name. */
export const binaryNames = (os: OsId, name: string): string[] => (os === "win32" ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name] : [name]);

/** The usual install places, searched after PATH, because an app started from the Dock or Start menu has a short PATH. */
export function extraBinDirs(os: OsId, home: string, env: Env): string[] {
  const user = [join(home, ".local/bin"), join(home, ".bun/bin"), join(home, ".npm-global/bin")];
  if (os === "darwin") return [...user, "/opt/homebrew/bin", "/usr/local/bin"];
  if (os === "win32") {
    const roaming = env.APPDATA || join(home, "AppData", "Roaming");
    const local = env.LOCALAPPDATA || join(home, "AppData", "Local");
    return [join(roaming, "npm"), join(home, ".bun", "bin"), join(home, ".local", "bin"), join(local, "Programs", "claude"), join(local, "Microsoft", "WinGet", "Links")];
  }
  return [...user, "/usr/local/bin", "/usr/bin", "/snap/bin"];
}

export function searchDirsFor(os: OsId, env: Env, home: string): string[] {
  const fromPath = (env.PATH ?? env.Path ?? "").split(pathDelimiter(os)).filter(Boolean);
  return [...new Set([...fromPath, ...extraBinDirs(os, home, env)])];
}

/** A PATH value for a child process: these folders, joined with the OS delimiter. */
export const joinPath = (os: OsId, dirs: string[]) => dirs.join(pathDelimiter(os));
