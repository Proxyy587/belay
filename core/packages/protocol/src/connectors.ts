// Protocol v1, connectors subset: MCP servers you add and switch on per buddy. Additive within v1.
// Secrets (env values) go in and never come out: replies carry only the names of the variables.
import { z } from "zod";
import { BuddyId } from "./crew";

export const ConnectorId = z.string().regex(/^c-[a-z0-9][a-z0-9-]{0,23}$/);

export const Connector = z.object({
  id: ConnectorId,
  name: z.string().min(1).max(40),
  transport: z.enum(["stdio", "http"]),
  command: z.array(z.string().max(500)).max(32),
  url: z.string().max(500).nullable(),
  envKeys: z.array(z.string().max(80)).max(32),
  /** The buddies this connector is switched on for. */
  buddies: z.array(BuddyId).max(200),
});
export type Connector = z.infer<typeof Connector>;

export const ConnectorTool = z.object({ name: z.string().max(200), description: z.string().max(600) });
export const ProbeResult = z.object({
  id: ConnectorId, ok: z.boolean(), serverName: z.string().max(120).nullable(), tools: z.array(ConnectorTool).max(300), error: z.string().max(600).nullable(),
});
export type ProbeResult = z.infer<typeof ProbeResult>;

/** A suggestion only: a name and a command line you confirm. Belay installs nothing. */
export const ConnectorTemplate = z.object({ id: z.string().max(40), name: z.string().max(40), command: z.string().max(300), note: z.string().max(300), verified: z.boolean() });
export type ConnectorTemplate = z.infer<typeof ConnectorTemplate>;

const Env = z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,79}$/), z.string().max(4000)).refine((e) => Object.keys(e).length <= 32);

export const ConnectorRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("connectors.list") }),
  z.object({ type: z.literal("connectors.catalog") }),
  /** Give `command` (one line) for a local server or `url` for a remote one. */
  z.object({ type: z.literal("connectors.add"), name: z.string().min(1).max(40), command: z.string().max(1000).optional(), url: z.string().max(500).optional(), env: Env.optional() }),
  /** Replace the env of a connector. Names not given are removed. */
  z.object({ type: z.literal("connectors.env"), id: ConnectorId, env: Env }),
  z.object({ type: z.literal("connectors.remove"), id: ConnectorId }),
  z.object({ type: z.literal("connectors.enable"), id: ConnectorId, buddy: BuddyId, enabled: z.boolean() }),
  /** Start the server once, ask for its tools, stop it. */
  z.object({ type: z.literal("connectors.probe"), id: ConnectorId }),
]);

export const ConnectorReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("connectors.result"), connectors: z.array(Connector) }),
  z.object({ type: z.literal("connectors.catalog.result"), templates: z.array(ConnectorTemplate) }),
  z.object({ type: z.literal("connectors.probe.result"), probe: ProbeResult }),
  z.object({ type: z.literal("connectors.refused"), why: z.string().max(600) }),
]);
