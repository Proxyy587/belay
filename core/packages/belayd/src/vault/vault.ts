// The vault: a login a buddy may USE but never SEE. Values are encrypted with AES-256-GCM; the key sits beside the file as a 0600
// file of its own (nothing else is stored with it). No call returns a secret except `reveal`, which only the browser-fill tool
// uses, in-process; it is never sent over the socket or put in a tool result. `redact` scrubs every stored value out of any text
// that is about to reach an agent or a log.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { VaultEntry } from "@belay/protocol";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_LOGINS = 100;

interface Row { name: string; site: string; username: string; createdAt: string; lastUsedAt: string | null; iv: string; tag: string; data: string; ref?: boolean }

/** "https://www.GitHub.com/login" -> "github.com". Bare hosts work too. */
export function siteOf(input: string): string | null {
  const t = input.trim().toLowerCase();
  try {
    const u = new URL(/^[a-z]+:\/\//.test(t) ? t : `https://${t}`);
    const host = u.hostname.replace(/^www\./, "");
    // A real name: letters, digits and hyphens in dotted labels (or localhost, or an address). Anything else is not a site.
    return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(host) || host === "localhost" || /^\[[0-9a-f:]+\]$/.test(host) ? host : null;
  } catch { return null; }
}
/** A 1Password secret reference, like op://Private/GitHub/password. The vault keeps the reference (not a secret) and the user's own `op` resolves it at use time. */
export const isOpRef = (v: string): boolean => /^op:\/\/[^/\s]+\/[^/\s]+(\/[^/\s]+){1,2}$/.test(v.trim());

/** A page on `site` or one of its subdomains, never a look-alike (evilgithub.com, github.com.evil.io). */
export function hostMatches(site: string, host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return h === site || h.endsWith(`.${site}`);
}

export class Vault {
  private rows: Row[] = [];
  private key: Buffer | null = null;

  constructor(private file: string, private keyFile: string, private now: () => Date = () => new Date()) {
    if (existsSync(file)) { try { const raw = JSON.parse(readFileSync(file, "utf8")); if (Array.isArray(raw)) this.rows = raw as Row[]; } catch { /* unreadable: treated as empty, file untouched until next save */ } }
  }

  private k(): Buffer {
    if (this.key) return this.key;
    if (existsSync(this.keyFile)) { this.key = Buffer.from(readFileSync(this.keyFile, "utf8").trim(), "base64"); if (this.key.length === 32) return this.key; }
    mkdirSync(dirname(this.keyFile), { recursive: true, mode: 0o700 });
    this.key = randomBytes(32);
    writeFileSync(this.keyFile, this.key.toString("base64"), { mode: 0o600 });
    chmodSync(this.keyFile, 0o600);
    return this.key;
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.rows), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private view(r: Row): VaultEntry { return { name: r.name, site: r.site, username: r.username, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, reference: r.ref === true }; }
  list(): VaultEntry[] { return this.rows.map((r) => this.view(r)).sort((a, b) => a.name.localeCompare(b.name)); }
  has(name: string): boolean { return this.rows.some((r) => r.name.toLowerCase() === name.toLowerCase()); }
  get(name: string): VaultEntry | null { const r = this.rows.find((x) => x.name.toLowerCase() === name.toLowerCase()); return r ? this.view(r) : null; }

  /** Adds or replaces (same name). An empty `site` makes a plain secret (an API key): it belongs to no website, so it can never be typed into a page.
   *  A secret that is an op:// reference is kept as a reference to the user's own 1Password. */
  put(name: string, site: string, username: string, secret: string): Result<VaultEntry> {
    const host = site === "" ? "" : siteOf(site);
    if (host === null) return { ok: false, why: "that is not a website address" };
    if (!secret) return { ok: false, why: "the secret is empty" };
    const i = this.rows.findIndex((r) => r.name.toLowerCase() === name.toLowerCase());
    if (i < 0 && this.rows.length >= MAX_LOGINS) return { ok: false, why: `the vault holds at most ${MAX_LOGINS} logins` };
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.k(), iv);
    const data = Buffer.concat([c.update(secret, "utf8"), c.final()]);
    const row: Row = { name, site: host, username, createdAt: i >= 0 ? this.rows[i]!.createdAt : this.now().toISOString(), lastUsedAt: null, ref: isOpRef(secret) || undefined, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
    if (i >= 0) this.rows[i] = row; else this.rows.push(row);
    this.save();
    return { ok: true, value: this.view(row) };
  }

  remove(name: string): boolean {
    const n = this.rows.length;
    this.rows = this.rows.filter((r) => r.name.toLowerCase() !== name.toLowerCase());
    if (this.rows.length === n) return false;
    this.save();
    return true;
  }

  /** The only way to read a value. In-process use only (the browser fill); it is never returned to an agent. */
  reveal(name: string): string | null {
    const r = this.rows.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!r) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.k(), Buffer.from(r.iv, "base64"));
      d.setAuthTag(Buffer.from(r.tag, "base64"));
      return Buffer.concat([d.update(Buffer.from(r.data, "base64")), d.final()]).toString("utf8");
    } catch { return null; }
  }

  used(name: string) {
    const r = this.rows.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (r) { r.lastUsedAt = this.now().toISOString(); this.save(); }
  }

  /** Replace every stored secret (4+ characters) found in `text` with a marker. Longest first, so one secret containing another is cut whole. */
  redact(text: string): string {
    if (!this.rows.length) return text;
    let out = text;
    const found = this.rows.filter((r) => !r.ref).map((r) => ({ name: r.name, v: this.reveal(r.name) })).filter((x): x is { name: string; v: string } => !!x.v && x.v.length >= 4).sort((a, b) => b.v.length - a.v.length);
    for (const { name, v } of found) out = out.split(v).join(`[secret: ${name}]`);
    return out;
  }
}
