// Providers: Ollama, LM Studio or any OpenAI-compatible endpoint. Belay stores the name and address in one file and the key in another
// (0600); a key is never returned or logged. Adding one calls `GET <base>/models` once to check it answers and to list its models.
// A key may only go to an https address, or to an address on this Mac (a key must not cross a network in the clear).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import type { Provider } from "@belay/protocol";
import { SecretSlot, type SecretStore } from "../platform/secrets";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_PROVIDERS = 12;
export const DEFAULTS = { ollama: "http://127.0.0.1:11434/v1", lmstudio: "http://127.0.0.1:1234/v1" } as const;
type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect?: "manual" }) => Promise<Response>;

export const idFor = (name: string) => "p-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 38);
export const isLocalHost = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1" || h.endsWith(".localhost");

/** A clean base address, or why not. Credentials in the address, odd schemes and query strings are refused. */
export function cleanBase(raw: string, hasKey: boolean): Result<string> {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok: false, why: "that is not a web address (like http://127.0.0.1:11434/v1)" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, why: "use an http or https address" };
  if (u.username || u.password || u.search || u.hash) return { ok: false, why: "put only the address here: no login, no ? part" };
  if (u.protocol === "http:" && !isLocalHost(u.hostname) && hasKey) return { ok: false, why: "a key is only sent over https (or to this Mac). Use an https address." };
  return { ok: true, value: u.toString().replace(/\/+$/, "") };
}

export class Providers {
  private rows: Provider[] = [];
  private keys: Record<string, string> = {};

  private slot: SecretSlot;

  constructor(private o: { file: string; keyFile: string; secrets?: SecretStore | null; fetch?: Fetch; now?: () => Date }) {
    this.slot = new SecretSlot(o.secrets ?? null, "providers-keys", o.keyFile);
    try { if (existsSync(o.file)) { const raw = JSON.parse(readFileSync(o.file, "utf8")); if (Array.isArray(raw)) this.rows = raw.filter((r) => r && typeof r.id === "string").slice(0, MAX_PROVIDERS); } } catch { this.rows = []; }
    try { const t = this.slot.read(); if (t) { const raw = JSON.parse(t); if (raw && typeof raw === "object") this.keys = raw; } } catch { this.keys = {}; }
    this.rows = this.rows.map((r) => ({ ...r, hasKey: !!this.keys[r.id] }));
  }

  list(): Provider[] { return this.rows; }
  get(id: string): Provider | undefined { return this.rows.find((r) => r.id === id); }
  /** In-process only: handed to the adapter, never to a reply. */
  keyOf(id: string): string | null { return this.keys[id] ?? null; }

  private save() {
    try {
      mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.o.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.rows, null, 1), { mode: 0o600 });
      renameSync(tmp, this.o.file);
      chmodSync(this.o.file, 0o600);
    } catch { /* the provider still works this session */ }
    try { this.slot.write(JSON.stringify(this.keys, null, 1)); } catch { /* same */ }
  }

  /** Ask the endpoint what it serves. Only the model names are kept. */
  async probe(baseUrl: string, key: string | null, timeoutMs = 8000): Promise<Result<string[]>> {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const f = this.o.fetch ?? ((url, init) => fetch(url, init));
      // Never follow a redirect: a key must go only to the address the person typed.
      const res = await f(`${baseUrl}/models`, { headers: { accept: "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal: ac.signal, redirect: "manual" });
      if (res.status >= 300 && res.status < 400) return { ok: false, why: "that address redirects somewhere else. Use the address it redirects to (often the same one with https)" };
      if (res.status === 401 || res.status === 403) return { ok: false, why: key ? "the endpoint refused the key" : "the endpoint needs an API key. Add one" };
      if (!res.ok) return { ok: false, why: `the endpoint answered ${res.status}` };
      const body: any = await res.json().catch(() => null);
      if (ac.signal.aborted) return { ok: false, why: "the endpoint took too long to answer" };
      const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : null;
      if (!list) return { ok: false, why: "that address did not list models the way an OpenAI-compatible server does" };
      const names = list.map((m: any) => (typeof m?.id === "string" ? m.id : typeof m?.name === "string" ? m.name : "")).filter(Boolean).slice(0, 500);
      return { ok: true, value: names };
    } catch {
      return { ok: false, why: ac.signal.aborted ? "the endpoint took too long to answer" : "nothing answered at that address. Is the server running?" };
    } finally { clearTimeout(t); }
  }

  async add(nameRaw: string, kind: "ollama" | "lmstudio" | "custom", baseUrl?: string, apiKey?: string): Promise<Result<Provider>> {
    const name = nameRaw.trim().replace(/\s+/g, " ");
    const id = idFor(name);
    if (!name || id.length < 3) return { ok: false, why: "give it a name with letters or numbers" };
    if (this.get(id)) return { ok: false, why: `there is already a provider called ${name}` };
    if (this.rows.length >= MAX_PROVIDERS) return { ok: false, why: `you can add up to ${MAX_PROVIDERS} providers` };
    const key = apiKey?.trim() || null;
    const base = cleanBase(kind === "custom" ? baseUrl ?? "" : DEFAULTS[kind], !!key);
    if (!base.ok) return base;
    const models = await this.probe(base.value, key);
    if (!models.ok) return models;
    if (!models.value.length) return { ok: false, why: kind === "ollama" ? "Ollama is running but has no models yet. Run `ollama pull <model>` in a Terminal, then add it again" : kind === "lmstudio" ? "LM Studio is running but lists no models. Download or load one there, then add it again" : "that server answered but lists no models, so there is nothing to chat with" };
    const p: Provider = { id, name, baseUrl: base.value, models: models.value, hasKey: !!key, checkedAt: (this.o.now?.() ?? new Date()).toISOString() };
    this.rows.push(p);
    if (key) this.keys[id] = key;
    this.save();
    return { ok: true, value: p };
  }

  async refresh(id: string): Promise<Result<Provider>> {
    const p = this.get(id);
    if (!p) return { ok: false, why: "no such provider" };
    const m = await this.probe(p.baseUrl, this.keyOf(id));
    if (!m.ok) return m;
    const next = { ...p, models: m.value, checkedAt: (this.o.now?.() ?? new Date()).toISOString() };
    this.rows = this.rows.map((r) => (r.id === id ? next : r));
    this.save();
    return { ok: true, value: next };
  }

  remove(id: string): boolean {
    const n = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    delete this.keys[id];
    if (this.rows.length !== n) this.save();
    return this.rows.length !== n;
  }
}
