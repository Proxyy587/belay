// Paired devices and the short pairing code (ADR 0041). belayd keeps only each device's public key; the private key never leaves the client.
// The code is never sent by a client: it sends an HMAC keyed by the code, over the server's nonce and its own public key.
import { createHmac, createPublicKey, randomBytes, randomInt, timingSafeEqual, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { RemoteDevice } from "@belay/protocol";

export interface StoredDevice extends RemoteDevice { publicKey: string }

const CODE_TTL_MS = 5 * 60_000;
const MAX_WRONG = 5;
const MAX_DEVICES = 20;

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

export class Devices {
  private list: StoredDevice[] = [];
  private code: { value: string; expiresAt: number; wrong: number } | null = null;

  constructor(private file: string | null, private now: () => number = Date.now) {
    if (file && existsSync(file)) { try { const raw = JSON.parse(readFileSync(file, "utf8")); this.list = Array.isArray(raw) ? raw.filter((d) => d && typeof d.id === "string" && typeof d.publicKey === "string") : []; } catch { this.list = []; } }
  }

  private save() {
    if (!this.file) return;
    // A failed write must not throw out of a WebSocket handler: the pairing still holds for this run.
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.list, null, 2), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600);
    } catch { /* kept in memory */ }
  }

  devices(): RemoteDevice[] { return this.list.map(({ id, name, createdAt, lastSeen }) => ({ id, name, createdAt, lastSeen })); }
  get(id: string) { return this.list.find((d) => d.id === id); }

  /** A new one-time code: 8 digits, five minutes. Starting another replaces the old one. */
  startPairing(): { code: string; expiresAt: number } {
    const value = String(randomInt(0, 100_000_000)).padStart(8, "0");
    this.code = { value, expiresAt: this.now() + CODE_TTL_MS, wrong: 0 };
    return { code: value, expiresAt: this.code.expiresAt };
  }
  pairing(): { code: string; expiresAt: number } | null {
    if (this.code && this.code.expiresAt <= this.now()) this.code = null;
    return this.code ? { code: this.code.value, expiresAt: this.code.expiresAt } : null;
  }

  /** Check a pairing proof and, if it holds, enrol the device. The code is burned on success and after five wrong tries. */
  enrol(name: string, publicKey: string, nonce: string, proof: string): { ok: true; device: RemoteDevice } | { ok: false; why: string } {
    const live = this.pairing();
    if (!live || !this.code) return { ok: false, why: "no pairing code is active: start one in Settings, Devices" };
    if (this.list.length >= MAX_DEVICES) return { ok: false, why: "too many paired devices: revoke one first" };
    let raw: Buffer;
    try { raw = Buffer.from(publicKey, "base64"); } catch { return { ok: false, why: "bad public key" }; }
    if (raw.length !== 32) return { ok: false, why: "bad public key" };
    const want = createHmac("sha256", this.code.value).update(Buffer.from(nonce, "base64")).update(raw).digest();
    let got: Buffer;
    try { got = Buffer.from(proof, "base64"); } catch { got = Buffer.alloc(0); }
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      if (++this.code.wrong >= MAX_WRONG) this.code = null;
      return { ok: false, why: "wrong code" };
    }
    this.code = null;
    const dev: StoredDevice = { id: randomBytes(6).toString("hex"), name: name.slice(0, 80), publicKey, createdAt: this.now(), lastSeen: this.now() };
    this.list.push(dev);
    this.save();
    return { ok: true, device: { id: dev.id, name: dev.name, createdAt: dev.createdAt, lastSeen: dev.lastSeen } };
  }

  /** A paired device proves itself by signing the connection's nonce. */
  authenticate(deviceId: string, nonce: string, signature: string): StoredDevice | null {
    const d = this.get(deviceId);
    if (!d) return null;
    try {
      const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(d.publicKey, "base64").toString("base64url") }, format: "jwk" });
      if (!verify(null, Buffer.from(nonce, "base64"), key, Buffer.from(signature, "base64"))) return null;
    } catch { return null; }
    d.lastSeen = this.now();
    this.save();
    return d;
  }

  revoke(id: string): boolean {
    const n = this.list.length;
    this.list = this.list.filter((d) => d.id !== id);
    if (this.list.length === n) return false;
    this.save();
    return true;
  }
}

export const newNonce = () => b64(randomBytes(32));
