// The official ACP agent registry, as belayd shows it (docs: ticket "ACP registry"). belayd fetches and validates the list; the shell only
// displays it. `command` is the exact argv Belay would run, and it is `null` for agents that only ship as a download (not supported yet).
import { z } from "zod";

export const RegistryAgent = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  name: z.string().min(1).max(60),
  version: z.string().max(40),
  description: z.string().max(1000),
  website: z.string().max(300).nullable(),
  /** `npx` or `uvx` when Belay can run it from a command, `binary` when it is a download only. */
  runner: z.enum(["npx", "uvx", "binary"]),
  /** What would run, word by word. Null for `binary`. */
  command: z.array(z.string().max(200)).min(1).max(16).nullable(),
  /** The same command as one line, exactly as the shell must show it before Add. */
  display: z.string().max(1000).nullable(),
});
export type RegistryAgent = z.infer<typeof RegistryAgent>;

// What the official registry file may contain. Strict on purpose: every value that can reach a command line is words only (no spaces,
// quotes, `$`, `;`, `|`, `&`), and a package may not start with `-`.
// Words only: no spaces, quotes, `$`, `;`, `|`, `&` and a package may not start with `-` (it would be read as an option).
const pkg = z.string().regex(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[A-Za-z0-9._+-]+)?$/i).max(150);
const pyPkg = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]+\])?(==[A-Za-z0-9._+-]+)?$/).max(150);
const arg = z.string().regex(/^[A-Za-z0-9._:=@+\/-]{1,100}$/);
export const RegistryDistribution = z.object({
  npx: z.object({ package: pkg, args: z.array(arg).max(10).optional() }).optional(),
  uvx: z.object({ package: pyPkg, args: z.array(arg).max(10).optional() }).optional(),
  binary: z.record(z.string().max(40), z.object({ archive: z.string().url().startsWith("https://").max(500), cmd: z.string().max(200) })).optional(),
});
export const RegistryRaw = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
  name: z.string().min(1).max(60),
  version: z.string().max(40),
  description: z.string().max(1000).default(""),
  website: z.string().max(300).optional(),
  distribution: RegistryDistribution,
});
export const RegistryCache = z.object({ fetchedAt: z.string().max(40), agents: z.array(RegistryAgent).max(500) });
export const RegistryTop = z.object({ version: z.string().max(40), agents: z.array(z.unknown()).max(1000) });


export const RegistryRequest = z.discriminatedUnion("type", [
  /** The registry list. Uses the cache while it is fresh; `refresh` asks the network again. Nothing is started. */
  z.object({ type: z.literal("agents.registry.get"), refresh: z.boolean().optional() }),
  /** Add one agent from the list. `command` must be the line the user saw (`display`); a mismatch is refused. Belay then starts it once to
   *  check it speaks ACP, which is the only moment a registry command runs. */
  z.object({ type: z.literal("agents.registry.add"), id: z.string().max(64), command: z.string().max(1000) }),
]);

export const RegistryReply = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agents.registry.result"),
    /** ok: fresh list. stale: the network failed, an older saved list is shown. unavailable: nothing to show. */
    state: z.enum(["ok", "stale", "unavailable"]),
    fetchedAt: z.string().max(40).nullable(),
    /** Why the network was not used, in words (null when ok). */
    why: z.string().max(400).nullable(),
    agents: z.array(RegistryAgent).max(500),
  }),
]);
