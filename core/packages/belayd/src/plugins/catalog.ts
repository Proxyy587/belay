// Plugin catalogs (B-100): JSON files the user added by hand, local or https. Belay fetches none until one is added, sends nothing
// but the GET (no cookies, no identifiers, no telemetry), and an entry only says where a plugin lives and which versions exist.
// Installing or updating from an entry goes through the same preview and confirm of the exact plan (ADR 0040, 0045).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { CatalogEntry, InstalledPlugin, PluginCatalogRef, PluginUpdate } from "@belay/protocol";

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_BYTES = 1_000_000;
const MAX_CATALOGS = 10;
const MAX_ENTRIES = 500;

type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const no = (why: string): { ok: false; why: string } => ({ ok: false, why });

export interface CatalogDeps {
  stateDir: string;
  home: string;
  /** The network call, injected by tests. Default: global fetch. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

interface Parsed { name: string; entries: Omit<CatalogEntry, "catalog" | "installed" | "updateAvailable">[] }

const isGitUrl = (s: string) => /^(https:\/\/|ssh:\/\/|git@[\w.-]+:)/.test(s);

/** An entry's source: a git URL (optionally `#tag`), or a folder (absolute, ~, or relative to a local catalog). Other transports are refused. */
function cleanSource(raw: unknown, base: string | null, home: string): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2000) return null;
  const s = raw.trim();
  if (isGitUrl(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z]:[\\/]/i.test(s)) return null; // file://, ext::, http://, ...
  if (s.startsWith("~")) return join(home, s.slice(1));
  if (isAbsolute(s)) return s;
  return base ? resolve(base, s) : null; // a relative path only means something next to a local catalog
}

/** Compare dotted versions numerically (1.10.0 > 1.9.0). Non-numeric parts compare as text. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.replace(/^v/i, "").split(/[.+-]/);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? "0", q = y[i] ?? "0";
    const n = /^\d+$/.test(p) && /^\d+$/.test(q) ? Number(p) - Number(q) : p.localeCompare(q);
    if (n !== 0) return n < 0 ? -1 : 1;
  }
  return 0;
}

export function parseCatalog(text: string, base: string | null, home: string): Result<Parsed> {
  let j: any;
  try { j = JSON.parse(text); } catch { return no("that is not valid JSON"); }
  if (!j || typeof j !== "object" || !Array.isArray(j.plugins)) return no('a catalog is {"name": "...", "plugins": [ ... ]}');
  const entries: Parsed["entries"] = [];
  for (const [i, e] of (j.plugins as any[]).slice(0, MAX_ENTRIES).entries()) {
    if (!e || typeof e !== "object") return no(`plugin ${i + 1} is not an object`);
    const id = String(e.id ?? e.name ?? "");
    if (!NAME.test(id)) return no(`plugin ${i + 1}: "${id.slice(0, 40)}" is not a valid id (lowercase letters, digits, . _ -)`);
    const versions: { version: string; source: string }[] = [];
    if (Array.isArray(e.versions)) {
      for (const v of e.versions.slice(0, 50)) {
        const src = cleanSource(v?.source, base, home);
        if (typeof v?.version !== "string" || !src) return no(`${id}: every version needs a version and a source (a git URL or a folder)`);
        versions.push({ version: v.version.slice(0, 40), source: src });
      }
      versions.sort((a, b) => compareVersions(b.version, a.version));
    }
    const latest = typeof e.version === "string" ? e.version.slice(0, 40) : versions[0]?.version ?? null;
    const source = cleanSource(e.source, base, home) ?? (latest ? versions.find((v) => v.version === latest)?.source ?? null : null) ?? versions[0]?.source ?? null;
    if (!source) return no(`${id}: needs a source (a git URL or a folder)`);
    if (latest && !versions.some((v) => v.version === latest)) versions.unshift({ version: latest, source });
    entries.push({
      id, name: typeof e.name === "string" && e.name.trim() ? e.name.trim().slice(0, 80) : id,
      description: typeof e.description === "string" ? e.description.slice(0, 400) : "",
      tags: Array.isArray(e.tags) ? e.tags.filter((t: unknown): t is string => typeof t === "string").map((t: string) => t.slice(0, 30)).slice(0, 12) : [],
      version: latest, source, versions,
    });
  }
  return { ok: true, value: { name: typeof j.name === "string" && j.name.trim() ? j.name.trim().slice(0, 80) : "Catalog", entries } };
}

/** Words all have to appear somewhere; a hit in the name or id ranks above one in the description or a tag. */
export function search<T extends { id: string; name: string; description: string; tags: string[] }>(entries: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries].sort((a, b) => a.name.localeCompare(b.name));
  const scored: [number, T][] = [];
  for (const e of entries) {
    const head = `${e.id} ${e.name}`.toLowerCase(), rest = `${e.description} ${e.tags.join(" ")}`.toLowerCase();
    let score = 0, all = true;
    for (const w of words) { if (head.includes(w)) score += 3; else if (rest.includes(w)) score += 1; else { all = false; break; } }
    if (all) scored.push([score, e]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).map(([, e]) => e);
}

export class Catalogs {
  private file: string;
  private list: { id: string; location: string }[] = [];
  private data = new Map<string, { name: string; entries: Parsed["entries"]; error: string | null }>();
  private fetchFn: NonNullable<CatalogDeps["fetch"]>;

  constructor(private d: CatalogDeps) {
    this.file = join(d.stateDir, "plugin-catalogs.json");
    this.fetchFn = d.fetch ?? ((u, i) => fetch(u, i));
    if (existsSync(this.file)) { try { const j = JSON.parse(readFileSync(this.file, "utf8")); if (Array.isArray(j)) this.list = j.filter((c) => typeof c?.id === "string" && typeof c?.location === "string").slice(0, MAX_CATALOGS); } catch { this.list = []; } }
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.list, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private async read(location: string): Promise<Result<Parsed>> {
    if (/^https:\/\//i.test(location)) {
      let res: Response;
      try { res = await this.fetchFn(location, { redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) }); }
      catch (e) { return no(`could not fetch it: ${String(e instanceof Error ? e.message : e).slice(0, 160)} (use the raw file URL; redirects are not followed)`); }
      if (!res.ok) return no(`the server said ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_BYTES) return no("that catalog is over 1 MB");
      return parseCatalog(text, null, this.d.home);
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(location)) return no("a catalog is a local file or an https:// URL");
    const abs = resolve(location.replace(/^~(?=\/|$)/, this.d.home));
    if (!existsSync(abs) || !statSync(abs).isFile()) return no("that file does not exist");
    if (statSync(abs).size > MAX_BYTES) return no("that catalog is over 1 MB");
    return parseCatalog(readFileSync(abs, "utf8"), dirname(abs), this.d.home);
  }

  private async fetchOne(c: { id: string; location: string }) {
    const r = await this.read(c.location);
    this.data.set(c.id, r.ok ? { name: r.value.name, entries: r.value.entries, error: null } : { name: this.data.get(c.id)?.name ?? "Catalog", entries: this.data.get(c.id)?.entries ?? [], error: r.why.slice(0, 300) });
  }

  refs(): PluginCatalogRef[] {
    return this.list.map((c) => { const x = this.data.get(c.id); return { id: c.id, location: c.location, name: x?.name ?? "Catalog", count: x?.entries.length ?? 0, error: x?.error ?? null }; });
  }

  async add(location: string): Promise<Result<PluginCatalogRef[]>> {
    const loc = location.trim();
    if (this.list.length >= MAX_CATALOGS) return no(`at most ${MAX_CATALOGS} catalogs`);
    if (this.list.some((c) => c.location === loc)) return no("that catalog is already added");
    const r = await this.read(loc);
    if (!r.ok) return r; // a catalog that cannot be read is not kept
    const c = { id: createHash("sha1").update(loc).digest("hex").slice(0, 8), location: loc };
    this.list.push(c);
    this.data.set(c.id, { name: r.value.name, entries: r.value.entries, error: null });
    this.save();
    return { ok: true, value: this.refs() };
  }

  remove(id: string): PluginCatalogRef[] {
    this.list = this.list.filter((c) => c.id !== id);
    this.data.delete(id);
    this.save();
    return this.refs();
  }

  /** Every added catalog's entries, annotated with what is installed. Fetches only catalogs the user added, and only on refresh or first use. */
  async entries(installed: InstalledPlugin[], refresh: boolean): Promise<CatalogEntry[]> {
    await Promise.all(this.list.filter((c) => refresh || !this.data.has(c.id)).map((c) => this.fetchOne(c)));
    const out: CatalogEntry[] = [];
    for (const c of this.list) for (const e of this.data.get(c.id)?.entries ?? []) {
      const have = installed.find((p) => p.id === e.id);
      out.push({ ...e, catalog: c.id, installed: have ? { version: have.version } : null, updateAvailable: !!have && !!e.version && have.version !== e.version && (have.version === null || compareVersions(e.version, have.version) > 0 || !/^v?\d/.test(e.version)) });
    }
    return out;
  }

  async updates(installed: InstalledPlugin[], refresh = false): Promise<PluginUpdate[]> {
    const seen = new Set<string>();
    const out: PluginUpdate[] = [];
    for (const e of await this.entries(installed, refresh)) {
      if (!e.updateAvailable || !e.version || seen.has(e.id)) continue;
      seen.add(e.id);
      out.push({ id: e.id, name: e.name, installed: e.installed!.version, available: e.version, source: e.source, catalog: e.catalog });
    }
    return out;
  }
}
