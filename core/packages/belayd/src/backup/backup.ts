// Backups: your buddies, notes, rooms, routines, reminders, reports, connectors and the vault in ONE file, encrypted with a password
// (scrypt to a key, AES-256-GCM). Never included: agent sign-ins (Belay never has them, ADR 0004), sockets, browser profile, attachments.
// A restore never trusts the file: every path is checked to stay inside the state folder, and what it replaces is first copied to an
// "undo" folder next to it. Bundle layout: MAGIC | salt(16) | iv(12) | tag(16) | ciphertext(JSON {files:{path:base64}}).
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const MAGIC = Buffer.from("BELAYBK1");
export const MAX_FILE_BYTES = 8_000_000;
export const MAX_TOTAL_BYTES = 150_000_000;
export const MIN_PASSWORD = 12;
/** Top-level files and folders that are Belay's own data. Everything else in the state folder is left out. */
const TOP_FILES = /^[a-z0-9-]+\.json$/;
const TOP_DIRS = new Set(["reports", "buddies"]);
const SKIP_TOP = new Set(["agent-sessions.json", "agent-sessions-log.json"]);
const SKIP_NAMES = new Set([".DS_Store", "node_modules", ".git"]);

function walk(root: string, dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (SKIP_NAMES.has(name) || name.endsWith(".tmp") || name.endsWith(".sock")) continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) walk(root, p, out);
    else if (st.isFile()) out.push(relative(root, p));
  }
}

export function collect(stateDir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(stateDir)) {
    const p = join(stateDir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isFile() && TOP_FILES.test(name) && !SKIP_TOP.has(name)) out.push(name);
    else if (st.isDirectory() && TOP_DIRS.has(name)) walk(stateDir, p, out);
  }
  return out.sort();
}

/** A relative path that stays inside the folder and is one we would have written. */
export function safeRel(p: string): boolean {
  if (!p || p.includes("\0") || p.startsWith("/") || p.includes("\\")) return false;
  const n = normalize(p);
  if (n !== p) return false;
  if (n.startsWith("..") || n.split(sep).includes("..")) return false;
  const parts = n.split(sep);
  if (parts.some((x) => SKIP_NAMES.has(x) || x === "")) return false;
  return parts.length === 1 ? TOP_FILES.test(parts[0]!) && !SKIP_TOP.has(parts[0]!) : TOP_DIRS.has(parts[0]!);
}

const keyOf = (password: string, salt: Buffer) => scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

export function exportBackup(stateDir: string, password: string): Result<{ bytes: Buffer; files: number }> {
  if (password.length < MIN_PASSWORD) return { ok: false, why: `the password needs at least ${MIN_PASSWORD} characters` };
  const files: Record<string, string> = {};
  let total = 0, n = 0;
  for (const rel of collect(stateDir)) {
    const buf = readFileSync(join(stateDir, rel));
    if (buf.length > MAX_FILE_BYTES) continue;
    total += buf.length;
    if (total > MAX_TOTAL_BYTES) return { ok: false, why: "there is too much data for one backup (over 150 MB)" };
    files[rel] = buf.toString("base64");
    n++;
  }
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyOf(password, salt), iv);
  const ct = Buffer.concat([c.update(JSON.stringify({ v: 1, files }), "utf8"), c.final()]);
  return { ok: true, value: { bytes: Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), ct]), files: n } };
}

export function openBackup(bytes: Buffer, password: string): Result<Record<string, Buffer>> {
  if (bytes.length < MAGIC.length + 44 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) return { ok: false, why: "that is not a Belay backup" };
  const o = MAGIC.length;
  const salt = bytes.subarray(o, o + 16), iv = bytes.subarray(o + 16, o + 28), tag = bytes.subarray(o + 28, o + 44), ct = bytes.subarray(o + 44);
  let json: { v?: number; files?: Record<string, string> };
  try {
    const d = createDecipheriv("aes-256-gcm", keyOf(password, salt), iv);
    d.setAuthTag(tag);
    json = JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString("utf8"));
  } catch { return { ok: false, why: "wrong password, or the file is damaged" }; }
  if (json.v !== 1 || !json.files || typeof json.files !== "object") return { ok: false, why: "that backup is from a newer Belay" };
  const out: Record<string, Buffer> = {};
  for (const [rel, b64] of Object.entries(json.files)) {
    if (!safeRel(rel)) return { ok: false, why: `the backup holds a file it should not (${rel.slice(0, 60)}): nothing was restored` };
    if (typeof b64 !== "string") return { ok: false, why: "the backup is damaged" };
    out[rel] = Buffer.from(b64, "base64");
  }
  return { ok: true, value: out };
}

/** Write the files in, after copying whatever they replace into `<stateDir>/restore-undo/<stamp>/`. */
export function restoreBackup(stateDir: string, files: Record<string, Buffer>, now = new Date()): { written: number; undoDir: string | null } {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const undo = join(stateDir, "restore-undo", stamp);
  let saved = false;
  for (const [rel, buf] of Object.entries(files)) {
    const dest = resolve(stateDir, rel);
    if (!dest.startsWith(resolve(stateDir) + sep)) continue;
    if (existsSync(dest)) { mkdirSync(dirname(join(undo, rel)), { recursive: true, mode: 0o700 }); cpSync(dest, join(undo, rel)); saved = true; }
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, buf, { mode: 0o600 });
    chmodSync(dest, 0o600);
  }
  return { written: Object.keys(files).length, undoDir: saved ? undo : null };
}
