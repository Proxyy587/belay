// The official ACP registry: fetched over https, validated field by field with zod, cached on disk with a timestamp and a TTL.
// It is data only. Nothing here starts a process: a command from the registry runs only when the user taps Add (agents.registry.add),
// and then through the same CustomAgents path as an agent they typed themselves.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { RegistryCache, RegistryDistribution, RegistryRaw, RegistryTop, type RegistryAgent } from "@belay/protocol";

export const REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
export const DEFAULT_TTL_MS = 24 * 3_600_000;
const MAX_BYTES = 2_000_000;

export type RegistryFetch = (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
export interface RegistryResult { state: "ok" | "stale" | "unavailable"; fetchedAt: string | null; why: string | null; agents: RegistryAgent[] }

/** The argv for an agent, or null when it ships only as a download. `npx -y` skips npx's own "install this?" prompt, which the user answered by tapping Add. */
export function commandFor(d: import("zod").input<typeof RegistryDistribution>): string[] | null {
  if (d.npx) return ["npx", "-y", d.npx.package, ...(d.npx.args ?? [])];
  if (d.uvx) return ["uvx", d.uvx.package, ...(d.uvx.args ?? [])];
  return null;
}

/** Whole-file check. A bad agent is dropped; a bad file (not JSON, wrong shape, no good agent) throws. */
export function parseRegistry(text: string): RegistryAgent[] {
  if (text.length > MAX_BYTES) throw new Error("The registry is too large.");
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error("The registry was not valid JSON."); }
  const top = RegistryTop.safeParse(json);
  if (!top.success) throw new Error("The registry has an unexpected shape.");
  const out: RegistryAgent[] = [];
  const seen = new Set<string>();
  for (const item of top.data.agents) {
    const p = RegistryRaw.safeParse(item);
    if (!p.success || seen.has(p.data.id)) continue;
    const a = p.data, command = commandFor(a.distribution);
    if (!command && !a.distribution.binary) continue;
    seen.add(a.id);
    out.push({
      id: a.id, name: a.name, version: a.version, description: a.description, website: a.website ?? null,
      runner: a.distribution.npx ? "npx" : a.distribution.uvx ? "uvx" : "binary",
      command, display: command ? command.join(" ") : null,
    });
  }
  if (!out.length) throw new Error("The registry had no usable agents.");
  return out;
}

export interface RegistryDeps { file: string; fetch?: RegistryFetch; url?: string; ttlMs?: number; now?: () => Date; timeoutMs?: number }

export class AcpRegistry {
  constructor(private d: RegistryDeps) {}

  private readCache(): { fetchedAt: string; agents: RegistryAgent[] } | null {
    try { const c = RegistryCache.safeParse(JSON.parse(readFileSync(this.d.file, "utf8"))); return c.success && !Number.isNaN(Date.parse(c.data.fetchedAt)) ? c.data : null; } catch { return null; }
  }

  private async download(): Promise<RegistryAgent[]> {
    const url = this.d.url ?? REGISTRY_URL;
    const f: RegistryFetch = this.d.fetch ?? ((u) => fetch(u, { signal: AbortSignal.timeout(this.d.timeoutMs ?? 10_000), redirect: "follow" }));
    const res = await f(url);
    if (!res.ok) throw new Error(`The registry answered ${res.status}.`);
    return parseRegistry(await res.text());
  }

  async get(opts: { refresh?: boolean } = {}): Promise<RegistryResult> {
    const now = this.d.now?.() ?? new Date();
    const cached = this.readCache();
    if (cached && !opts.refresh && now.getTime() - Date.parse(cached.fetchedAt) < (this.d.ttlMs ?? DEFAULT_TTL_MS)) {
      return { state: "ok", fetchedAt: cached.fetchedAt, why: null, agents: cached.agents };
    }
    try {
      const agents = await this.download();
      const fetchedAt = now.toISOString();
      try {
        mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
        const tmp = `${this.d.file}.tmp`;
        writeFileSync(tmp, JSON.stringify({ fetchedAt, agents }), { mode: 0o600 });
        renameSync(tmp, this.d.file);
      } catch { /* the list still shows this session */ }
      return { state: "ok", fetchedAt, why: null, agents };
    } catch (e) {
      const why = (e instanceof Error ? e.message : "The registry could not be reached.").slice(0, 300);
      if (cached) return { state: "stale", fetchedAt: cached.fetchedAt, why, agents: cached.agents };
      return { state: "unavailable", fetchedAt: null, why, agents: [] };
    }
  }

  /** One agent from the list, for Add. Uses the cache (stale is fine) and only goes to the network when there is none. */
  async find(id: string): Promise<RegistryAgent | undefined> {
    const c = this.readCache();
    const list = c ? c.agents : (await this.get()).agents;
    return list.find((a) => a.id === id);
  }
}
