// Opens a web address in the person's default browser (sign-in pages). The one OS-specific piece of connector sign-in (ADR 0053):
// `open` on a Mac, `xdg-open` on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows (no shell, so `&` in a query is safe).
// Only https, http, and the tg:// deep link are opened, and the address goes as one argument, never through a shell.
import { osId } from "./index";
import type { Exec, OsId } from "./types";
import { spawnExec } from "./runner";

export type OpenUrl = (url: string) => Promise<boolean>;

const SCHEMES = new Set(["https:", "http:", "tg:"]);

/** The command line that opens `url` on `os`, or null when the address is not one we open. */
export function openCommand(os: OsId, url: string): string[] | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (!SCHEMES.has(u.protocol) || /[\0\r\n]/.test(url)) return null;
  const href = u.toString();
  return os === "darwin" ? ["open", href] : os === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", href] : ["xdg-open", href];
}

/** Opens addresses with the OS's own opener. False when it is refused or the program is missing (never throws). */
export function browserOpener(os: OsId = osId(), exec: Exec = spawnExec()): OpenUrl {
  return async (url) => {
    const cmd = openCommand(os, url);
    if (!cmd) return false;
    try { return (await exec(cmd)).code === 0; } catch { return false; }
  };
}
