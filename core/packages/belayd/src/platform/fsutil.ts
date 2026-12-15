// The two file-system facts that differ by OS and that the checks panel needs: watching a folder for changes, and the name of a local
// tool in `node_modules/.bin` (a `.cmd` shim on Windows). Everything else about checks is plain `node:` code.
import { existsSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

/** `<dir>/node_modules/.bin/<name>` for this OS, or null when it is not installed. Never downloads anything. */
export function localBin(dir: string, name: string, os: string = process.platform): string | null {
  const p = join(dir, "node_modules", ".bin", os === "win32" ? `${name}.cmd` : name);
  return existsSync(p) ? p : null;
}

/** Folders whose changes are noise (they are what tools write, not what people edit). */
export const NOISY = /(^|[\\/])(node_modules|\.git|\.belay|dist|build|\.build|\.next|\.turbo|target|coverage|__pycache__|\.pytest_cache|\.mypy_cache|\.venv|\.swiftpm|DerivedData)([\\/]|$)|\.tsbuildinfo$|\.log$|\.DS_Store$/;

export interface Watching { close(): void }

/**
 * Call `onChange(relativePath)` when something under `dir` changes, ignoring noisy folders. Recursive watching is native on macOS and
 * Windows and emulated by Bun on Linux; if the OS refuses it, `poll` (a cheap fingerprint of the tree, such as `git status`) is checked
 * every few seconds instead.
 */
export function watchTree(dir: string, onChange: (rel: string) => void, poll?: () => Promise<string>, pollMs = 3000): Watching {
  let w: FSWatcher | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  try {
    w = watch(dir, { recursive: true }, (_ev, name) => { const rel = name ? String(name) : ""; if (!NOISY.test(rel)) onChange(rel); });
    w.on("error", () => {});
  } catch {
    if (poll) {
      let last = "";
      let busy = false;
      timer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try { const f = await poll(); if (last && f !== last) onChange(""); last = f; } catch { /* try again next time */ } finally { busy = false; }
      }, pollMs);
    }
  }
  return { close() { try { w?.close(); } catch { /* already closed */ } if (timer) clearInterval(timer); } };
}
