// Secrets (T-15): API keys, connector environment values and the vault key live in the OS keychain when there is one.
// One small interface, three real backends (macOS Keychain through the `security` program, Windows Credential Manager through
// PowerShell, Linux Secret Service through `secret-tool`) and a 0600 file as the fallback. Nothing here reads a vendor's login:
// these are only Belay's own secrets (ADR 0004). Values are stored base64 so any text round-trips through any backend, and they
// reach the backend over stdin where the backend allows it, never as a program argument another user could read with `ps`.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface SecretStore {
  readonly kind: "macos-keychain" | "windows-credential-manager" | "linux-secret-service";
  /** The value, or null when there is none. Throws when the backend could not answer (locked, refused, missing): "no value" must never be guessed. */
  get(name: string): string | null;
  /** Throws when the backend refused. */
  set(name: string, value: string): void;
  /** Removes it; true when it is gone afterwards. */
  delete(name: string): boolean;
}

export interface RunResult { code: number; stdout: string }
/** Runs a program with `stdin` text and a deadline. Injected by tests; the real one is `runSync`. Code 127: the program is not there. */
export type RunSync = (cmd: string[], stdin?: string) => RunResult;

export function runSync(cmd: string[], stdin?: string): RunResult {
  try {
    const p = Bun.spawnSync(cmd, { stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin), stdout: "pipe", stderr: "pipe", timeout: 15_000 });
    return { code: p.exitCode ?? 1, stdout: p.stdout.toString() };
  } catch { return { code: 127, stdout: "" }; }
}

const enc = (v: string) => Buffer.from(v, "utf8").toString("base64");
const dec = (v: string) => Buffer.from(v.trim(), "base64").toString("utf8");
/** Names are ours (letters, digits, - _ . /); anything else is refused so nothing odd reaches a command line. */
const okName = (n: string) => /^[A-Za-z0-9._\/~-]{1,120}$/.test(n);
const CHUNK = 3000;
const okService = (s: string) => /^[A-Za-z0-9._-]{1,80}$/.test(s);

export class MacKeychain implements SecretStore {
  readonly kind = "macos-keychain" as const;
  constructor(private service: string, private run: RunSync = runSync) {
    if (!okService(service)) throw new Error("bad service name");
  }
  private rawGet(account: string): string | null {
    const r = this.run(["security", "find-generic-password", "-s", this.service, "-a", account, "-w"]);
    if (r.code === 44) return null; // errSecItemNotFound
    if (r.code !== 0) throw new Error(`the Keychain did not answer (exit ${r.code})`);
    return r.stdout.trim() || null;
  }
  private rawPut(account: string, text: string) {
    // `security -i` reads its commands from stdin, so the secret is not on a command line. -U updates an existing item.
    this.run(["security", "-i"], `add-generic-password -U -s "${this.service}" -a "${account}" -w ${text}\n`);
    if (this.rawGet(account) !== text) throw new Error("the Keychain did not store it");
  }
  private rawDel(account: string) { this.run(["security", "delete-generic-password", "-s", this.service, "-a", account]); }
  /** How many extra pieces a stored value has (0 for a short one). */
  private pieces(name: string): number {
    const head = this.rawGet(name);
    const m = head ? /^chunks:(\d+)$/.exec(head) : null;
    return m ? Math.min(Number(m[1]), 1000) : 0;
  }
  get(name: string) {
    if (!okName(name)) return null;
    const head = this.rawGet(name);
    if (head === null) return null;
    const m = /^chunks:(\d+)$/.exec(head);
    if (!m) return dec(head);
    let all = "";
    for (let i = 0; i < Math.min(Number(m[1]), 1000); i++) { const p = this.rawGet(`${name}~${i}`); if (p === null) throw new Error("the Keychain lost a piece of a secret"); all += p; }
    return dec(all);
  }
  set(name: string, value: string) {
    if (!okName(name)) throw new Error("bad secret name");
    const text = enc(value), had = this.pieces(name);
    // One `security -i` line holds about 4 KB (longer is silently cut), so a longer value is stored in pieces.
    if (text.length <= CHUNK) this.rawPut(name, text);
    else {
      const parts: string[] = [];
      for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));
      parts.forEach((p, i) => this.rawPut(`${name}~${i}`, p));
      this.rawPut(name, `chunks:${parts.length}`);
      for (let i = parts.length; i < had; i++) this.rawDel(`${name}~${i}`);
    }
    if (text.length <= CHUNK) for (let i = 0; i < had; i++) this.rawDel(`${name}~${i}`);
    if (this.get(name) !== value) throw new Error("the Keychain did not store it");
  }
  delete(name: string) {
    if (!okName(name)) return false;
    const had = this.pieces(name);
    this.rawDel(name);
    for (let i = 0; i < had; i++) this.rawDel(`${name}~${i}`);
    try { return this.get(name) === null; } catch { return false; }
  }
}

export class LinuxSecretTool implements SecretStore {
  readonly kind = "linux-secret-service" as const;
  constructor(private service: string, private run: RunSync = runSync) {
    if (!okService(service)) throw new Error("bad service name");
  }
  get(name: string) {
    if (!okName(name)) return null;
    const r = this.run(["secret-tool", "lookup", "service", this.service, "account", name]);
    return r.code === 0 && r.stdout.trim() ? dec(r.stdout) : null;
  }
  set(name: string, value: string) {
    if (!okName(name)) throw new Error("bad secret name");
    const r = this.run(["secret-tool", "store", `--label=${this.service}: ${name}`, "service", this.service, "account", name], enc(value));
    if (r.code !== 0 || this.get(name) !== value) throw new Error("the secret service did not store it");
  }
  delete(name: string) {
    if (!okName(name)) return false;
    this.run(["secret-tool", "clear", "service", this.service, "account", name]);
    try { return this.get(name) === null; } catch { return false; }
  }
}

/** Windows Credential Manager through the PasswordVault API of Windows PowerShell. UNVERIFIED: written against the documented API, not run on Windows. */
export class WindowsCredentialManager implements SecretStore {
  readonly kind = "windows-credential-manager" as const;
  constructor(private service: string, private run: RunSync = runSync) {
    if (!okService(service)) throw new Error("bad service name");
  }
  private ps(script: string, stdin?: string) {
    const head = "[void][Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime];$v=New-Object Windows.Security.Credentials.PasswordVault;";
    return this.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", head + script], stdin);
  }
  get(name: string) {
    if (!okName(name)) return null;
    const r = this.ps(`try{$c=$v.Retrieve('${this.service}','${name}');$c.RetrievePassword();[Console]::Out.Write($c.Password)}catch{exit 3}`);
    return r.code === 0 && r.stdout.trim() ? dec(r.stdout) : null;
  }
  set(name: string, value: string) {
    if (!okName(name)) throw new Error("bad secret name");
    // The value comes in on stdin, not in the command text.
    const r = this.ps(`$p=[Console]::In.ReadToEnd().Trim();$v.Add((New-Object Windows.Security.Credentials.PasswordCredential('${this.service}','${name}',$p)))`, enc(value));
    if (r.code !== 0 || this.get(name) !== value) throw new Error("Credential Manager did not store it");
  }
  delete(name: string) {
    if (!okName(name)) return false;
    this.ps(`try{$v.Remove($v.Retrieve('${this.service}','${name}'))}catch{}`);
    try { return this.get(name) === null; } catch { return false; }
  }
}

export interface PickOptions {
  platform?: NodeJS.Platform;
  /** Keychain service name. */
  service: string;
  run?: RunSync;
  env?: Record<string, string | undefined>;
}

/** The OS store for this machine if its program is there, else null (callers then keep their 0600 files). BELAY_SECRETS=file forces null. */
export function pickStore(o: PickOptions): SecretStore | null {
  const env = o.env ?? process.env;
  if (env.BELAY_SECRETS === "file") return null;
  const run = o.run ?? runSync;
  const platform = o.platform ?? process.platform;
  if (platform === "darwin") return run(["security", "-h"]).code === 127 ? null : new MacKeychain(o.service, run);
  if (platform === "linux") return run(["secret-tool", "lookup", "service", o.service, "account", "belay-probe"]).code === 127 ? null : new LinuxSecretTool(o.service, run);
  if (platform === "win32") return run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "exit 0"]).code === 0 ? new WindowsCredentialManager(o.service, run) : null;
  return null;
}

/** Keychain service name: one per state folder, so the app and a headless daemon never overwrite each other. */
export function serviceFor(stateDir: string, defaultStateDir: string): string {
  return stateDir === defaultStateDir ? "Belay" : `Belay-${createHash("sha256").update(stateDir).digest("hex").slice(0, 8)}`;
}

/**
 * One secret (a text, usually JSON) that lives in the store, with a 0600 file as legacy source and fallback:
 *  - a file that exists is "pending" and wins: it is copied into the store, read back, and only then deleted (nothing is lost
 *    if the store is locked or refuses; the file stays and the next start tries again);
 *  - a write that the store refuses is kept in the file;
 *  - with no store at all the slot is just the 0600 file, exactly as before.
 */
export class SecretSlot {
  constructor(private store: SecretStore | null, readonly name: string, private file: string) {
    if (store && existsSync(file)) { const t = this.readFile(); if (t !== null && t !== "") this.write(t); }
  }
  /** True when the store could not be asked: the secret may exist but is unseen, so nothing is written over it. */
  unreadable = false;
  /** Where the secret lives now. */
  get where(): "keychain" | "file" | "none" {
    if (existsSync(this.file)) return "file";
    try { return this.store?.get(this.name) != null ? "keychain" : "none"; } catch { return "none"; }
  }
  private readFile(): string | null { try { return existsSync(this.file) ? readFileSync(this.file, "utf8") : null; } catch { return null; } }
  read(): string | null {
    const f = this.readFile();
    if (f !== null) return f; // pending (or no store): the file is the newest
    try { return this.store?.get(this.name) ?? null; } catch { this.unreadable = true; return null; }
  }
  write(text: string): void {
    if (this.unreadable && !existsSync(this.file)) throw new Error("the OS keychain could not be read just now (locked?). Nothing was changed.");
    if (this.store && text !== "") {
      try {
        this.store.set(this.name, text); // set() reads it back and throws on a mismatch
        try { unlinkSync(this.file); } catch { /* no file */ }
        return;
      } catch { /* the store refused: keep it in the file */ }
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, this.file);
    chmodSync(this.file, 0o600);
  }
}
