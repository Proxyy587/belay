// Protocol v1, plugin subset (B-057, ADR 0040): skills packaged as a folder or a git repository, installed into an agent's own skills folder
// only after the person has seen the exact files (a diff) and confirmed that plan. Additive within v1.
import { z } from "zod";

export const PluginAgent = z.enum(["claude", "codex"]);
export type PluginAgent = z.infer<typeof PluginAgent>;

export const PluginFile = z.object({ path: z.string().max(400), bytes: z.number().int(), executable: z.boolean() });
export const PluginPlan = z.object({
  /** A hash of every file and every target path. Install and enable must carry the plan the person saw; if anything changed, they are refused. */
  planId: z.string().max(64),
  source: z.string().max(2000), name: z.string().max(64), version: z.string().max(40).nullable(), description: z.string().max(400),
  skills: z.array(z.object({ name: z.string().max(64), files: z.array(PluginFile).max(200) })).max(50),
  targets: z.array(z.object({ agent: PluginAgent, dir: z.string().max(1000), writes: z.array(z.string().max(1200)).max(400), conflicts: z.array(z.string().max(64)) })),
  /** What will be written, as new-file diffs (text only; truncated). */
  diff: z.string().max(60_000),
  warnings: z.array(z.string().max(300)).max(20),
});
export type PluginPlan = z.infer<typeof PluginPlan>;

export const InstalledPlugin = z.object({
  id: z.string().max(64), name: z.string().max(64), version: z.string().max(40).nullable(), description: z.string().max(400), source: z.string().max(2000),
  skills: z.array(z.string().max(64)),
  agents: z.object({ claude: z.boolean(), codex: z.boolean() }),
  installedAt: z.number(),
});
export type InstalledPlugin = z.infer<typeof InstalledPlugin>;

/** B-100. One entry of a catalog the user added: where to get a plugin and which versions exist. */
export const CatalogVersion = z.object({ version: z.string().max(40), source: z.string().max(2000) });
export const CatalogEntry = z.object({
  /** The catalog it came from (`PluginCatalogRef.id`). */
  catalog: z.string().max(16),
  /** The plugin's name, as its own `belay-plugin.json` says; installed plugins are matched on it. */
  id: z.string().max(64), name: z.string().max(80), description: z.string().max(400), tags: z.array(z.string().max(30)).max(12),
  /** Latest version and its source. `versions` has every one the catalog lists (latest first). */
  version: z.string().max(40).nullable(), source: z.string().max(2000), versions: z.array(CatalogVersion).max(50),
  /** The installed version, when this plugin is installed (null: not installed). */
  installed: z.object({ version: z.string().max(40).nullable() }).nullable(),
  updateAvailable: z.boolean(),
});
export type CatalogEntry = z.infer<typeof CatalogEntry>;
export const PluginCatalogRef = z.object({ id: z.string().max(16), location: z.string().max(2000), name: z.string().max(80), count: z.number().int(), error: z.string().max(300).nullable() });
export type PluginCatalogRef = z.infer<typeof PluginCatalogRef>;
export const PluginUpdate = z.object({ id: z.string().max(64), name: z.string().max(64), installed: z.string().max(40).nullable(), available: z.string().max(40), source: z.string().max(2000), catalog: z.string().max(16) });
export type PluginUpdate = z.infer<typeof PluginUpdate>;

export const PluginRequest = z.discriminatedUnion("type", [
  /** Add a catalog the user chose: a local JSON file or an https:// raw URL. It is fetched now (to check it) and on `plugin.catalog`; never before. */
  z.object({ type: z.literal("plugin.catalog.add"), location: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("plugin.catalog.remove"), id: z.string().max(16) }),
  /** Search every added catalog (text over name, id, description and tags). `refresh` fetches again; otherwise the last fetch is used. */
  z.object({ type: z.literal("plugin.catalog"), query: z.string().max(200).default(""), refresh: z.boolean().default(false) }),
  /** Installed plugins whose catalog lists a different version. */
  z.object({ type: z.literal("plugin.updates") }),
  /** Fetch the new source and plan the update for the agents the plugin is enabled for. The diff is against what is installed. Writes nothing. */
  z.object({ type: z.literal("plugin.update.preview"), id: z.string().max(64), source: z.string().min(1).max(2000) }),
  /** Apply that exact plan (same plan id), replacing only files Belay wrote. */
  z.object({ type: z.literal("plugin.update"), id: z.string().max(64), source: z.string().min(1).max(2000), planId: z.string().max(64) }),
  z.object({ type: z.literal("plugin.list") }),
  /** Fetch (git clone or folder copy into Belay's own cache) and plan. Nothing is written to any agent. `id` plans enabling an installed plugin for `agents`. */
  z.object({ type: z.literal("plugin.preview"), source: z.string().min(1).max(2000).optional(), id: z.string().max(64).optional(), agents: z.array(PluginAgent).min(1).max(2) }),
  z.object({ type: z.literal("plugin.install"), source: z.string().min(1).max(2000), planId: z.string().max(64), agents: z.array(PluginAgent).min(1).max(2) }),
  z.object({ type: z.literal("plugin.enable"), id: z.string().max(64), agent: PluginAgent, planId: z.string().max(64) }),
  z.object({ type: z.literal("plugin.disable"), id: z.string().max(64), agent: PluginAgent }),
  z.object({ type: z.literal("plugin.remove"), id: z.string().max(64) }),
]);
export const PluginReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("plugin.catalog.result"), catalogs: z.array(PluginCatalogRef), entries: z.array(CatalogEntry).max(500) }),
  z.object({ type: z.literal("plugin.updates.result"), updates: z.array(PluginUpdate) }),
  z.object({ type: z.literal("plugin.state"), plugins: z.array(InstalledPlugin) }),
  z.object({ type: z.literal("plugin.preview.result"), plan: PluginPlan }),
  z.object({ type: z.literal("plugin.refused"), why: z.string().max(400) }),
]);
