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

export const PluginRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("plugin.list") }),
  /** Fetch (git clone or folder copy into Belay's own cache) and plan. Nothing is written to any agent. `id` plans enabling an installed plugin for `agents`. */
  z.object({ type: z.literal("plugin.preview"), source: z.string().min(1).max(2000).optional(), id: z.string().max(64).optional(), agents: z.array(PluginAgent).min(1).max(2) }),
  z.object({ type: z.literal("plugin.install"), source: z.string().min(1).max(2000), planId: z.string().max(64), agents: z.array(PluginAgent).min(1).max(2) }),
  z.object({ type: z.literal("plugin.enable"), id: z.string().max(64), agent: PluginAgent, planId: z.string().max(64) }),
  z.object({ type: z.literal("plugin.disable"), id: z.string().max(64), agent: PluginAgent }),
  z.object({ type: z.literal("plugin.remove"), id: z.string().max(64) }),
]);
export const PluginReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("plugin.state"), plugins: z.array(InstalledPlugin) }),
  z.object({ type: z.literal("plugin.preview.result"), plan: PluginPlan }),
  z.object({ type: z.literal("plugin.refused"), why: z.string().max(400) }),
]);
