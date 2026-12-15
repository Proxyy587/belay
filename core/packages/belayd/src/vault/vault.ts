// The vault: a login a buddy may USE but never SEE. Values are encrypted with AES-256-GCM; the key sits beside the file as a 0600
// file of its own (nothing else is stored with it). No call returns a secret except `reveal`, which only the browser-fill tool
// uses, in-process; it is never sent over the socket or put in a tool result. `redact` scrubs every stored value out of any text
// that is about to reach an agent or a log.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { VaultEntry } from "@belay/protocol";
import { SecretSlot, type SecretStore } from "../platform/secrets";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_LOGINS = 100;

interface Row { name: string; site: string; username: string; createdAt: string; lastUsedAt: string | null; iv: string; tag: string; data: string }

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
/** A page on `site` or one of its subdomains, never a look-alike (evilgithub.com, github.com.evil.io). */
export function hostMatches(site: string, host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return h === site || h.endsWith(`.${site}`);
}

export class Vault {
  private rows: Row[] = [];
  private key: Buffer | null = null;

  private slot: SecretSlot;

  constructor(private file: string, private keyFile: string, private now: () => Date = () => new Date(), secrets: SecretStore | null = null) {
    this.slot = new SecretSlot(secrets, "vault-key", keyFile);
    if (existsSync(file)) { try { const raw = JSON.parse(readFileSync(file, "utf8")); if (Array.isArray(raw)) this.rows = raw as Row[]; } catch { /* unreadable: treated as empty, file untouched until next save */ } }
  }

  private k(): Buffer {
    if (this.key) return this.key;
    const have = this.slot.read();
    if (have) { this.key = Buffer.from(have.trim(), "base64"); if (this.key.length === 32) return this.key; }
    const fresh = randomBytes(32);
    this.slot.write(fresh.toString("base64")); // throws when the keychain could not be read: never replace a key we could not see
    this.key = fresh;
    return this.key;
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.rows), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private view(r: Row): VaultEntry { return { name: r.name, site: r.site, username: r.username, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }; }
  list(): VaultEntry[] { return this.rows.map((r) => this.view(r)).sort((a, b) => a.name.localeCompare(b.name)); }
  has(name: string): boolean { return this.rows.some((r) => r.name.toLowerCase() === name.toLowerCase()); }
  get(name: string): VaultEntry | null { const r = this.rows.find((x) => x.name.toLowerCase() === name.toLowerCase()); return r ? this.view(r) : null; }

  /** Adds or replaces (same name). */
  put(name: string, site: string, username: string, secret: string): Result<VaultEntry> {
    name = name.trim();
    if (!name || name.length > 80) return { ok: false, why: "give the login a name of 1 to 80 characters" };
    const host = siteOf(site);
    if (!host) return { ok: false, why: "that is not a website address" };
    if (!secret) return { ok: false, why: "the secret is empty" };
    const i = this.rows.findIndex((r) => r.name.toLowerCase() === name.toLowerCase());
    if (i < 0 && this.rows.length >= MAX_LOGINS) return { ok: false, why: `the vault holds at most ${MAX_LOGINS} logins` };
    const before = [...this.rows];
    try {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", this.k(), iv);
      const data = Buffer.concat([c.update(secret, "utf8"), c.final()]);
      const row: Row = { name, site: host, username, createdAt: i >= 0 ? this.rows[i]!.createdAt : this.now().toISOString(), lastUsedAt: null, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
      if (i >= 0) this.rows[i] = row; else this.rows.push(row);
      this.save();
      return { ok: true, value: this.view(row) };
    } catch {
      this.rows = before;
      return { ok: false, why: "the vault could not be written: the OS keychain is locked or refused, or the folder is not writable. Nothing was saved" };
    }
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
    const found = this.rows.map((r) => ({ name: r.name, v: this.reveal(r.name) })).filter((x): x is { name: string; v: string } => !!x.v && x.v.length >= 4).sort((a, b) => b.v.length - a.v.length);
    for (const { name, v } of found) out = out.split(v).join(`[secret: ${name}]`);
    return out;
  }
}
