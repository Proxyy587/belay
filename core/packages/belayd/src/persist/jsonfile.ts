// Belay's small JSON files (crew, routines, tasks): written to a temp file and renamed, so a crash never leaves half a file, and
// private to you (0600). A file that cannot be read is moved aside with a warning rather than crashing or being overwritten.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** `null`: there is no usable file. `{ value }`: what was saved (which may itself be null or empty). */
export function readJson(file: string, warn: (msg: string) => void = (m) => console.warn(m)): { value: unknown } | null {
  if (!existsSync(file)) return null;
  try { return { value: JSON.parse(readFileSync(file, "utf8")) }; }
  catch {
    const aside = `${file}.broken-${Date.now()}`;
    try { renameSync(file, aside); warn(`belayd: ${file} could not be read; moved it to ${aside} and started fresh`); }
    catch { warn(`belayd: ${file} could not be read and could not be moved aside`); }
    return null;
  }
}

/** Never throws: a failed save is reported and the running core keeps working from memory. */
export function writeJson(file: string, data: unknown, warn: (msg: string) => void = (m) => console.warn(m)): boolean {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch (e) { warn(`belayd: could not save ${file}: ${(e as Error).message}`); return false; }
}
