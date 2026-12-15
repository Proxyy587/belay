// Protocol v1, connectors subset: MCP servers you add and switch on per buddy. Additive within v1.
// Secrets (env values) go in and never come out: replies carry only the names of the variables.
import { z } from "zod";
import { BuddyId } from "./crew";

export const ConnectorId = z.string().regex(/^c-[a-z0-9][a-z0-9-]{0,23}$/);

export const AuthErrorKind = z.enum(["timeout", "denied", "no-registration", "expired", "discovery", "server", "network", "cancelled"]);
export type AuthErrorKind = z.infer<typeof AuthErrorKind>;

export const Connector = z.object({
  id: ConnectorId,
  name: z.string().min(1).max(40),
  transport: z.enum(["stdio", "http"]),
  command: z.array(z.string().max(500)).max(32),
  url: z.string().max(500).nullable(),
  envKeys: z.array(z.string().max(80)).max(32),
  /** The buddies this connector is switched on for. */
  buddies: z.array(BuddyId).max(200),
  /** Browser sign-in (ADR 0053), URL connectors only. `needs-signin`: the server asked for it (401) or the catalog says so. Tokens never travel. */
  auth: z.enum(["none", "needs-signin", "signing-in", "signed-in", "expired"]).default("none"),
  /** A name for the signed-in account when the token carries one. */
  account: z.string().max(120).nullable().default(null),
  /** Why the last sign-in did not finish, in words, and its kind. */
  authError: z.string().max(600).nullable().default(null),
  authErrorKind: AuthErrorKind.nullable().default(null),
});
export type Connector = z.infer<typeof Connector>;

export const ConnectorTool = z.object({ name: z.string().max(200), description: z.string().max(600) });
export const ProbeResult = z.object({
  id: ConnectorId, ok: z.boolean(), serverName: z.string().max(120).nullable(), tools: z.array(ConnectorTool).max(300), error: z.string().max(600).nullable(),
  /** The server answered 401 with a sign-in challenge: show Sign in instead of a token field. */
  needsSignIn: z.boolean().default(false),
});
export type ProbeResult = z.infer<typeof ProbeResult>;

/** A suggestion only: a name and a command line you confirm. Belay installs nothing. */
export const ConnectorTemplate = z.object({
  id: z.string().max(40), name: z.string().max(40), command: z.string().max(300), note: z.string().max(300), verified: z.boolean(),
  /** A hosted server: its address, and whether it signs in with the browser. Empty `command` then. */
  url: z.string().max(300).nullable().default(null), auth: z.enum(["oauth", "none", "command"]).default("command"),
});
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
  /** One click from the catalog (a hosted template id): adds it and opens the browser sign-in when it needs one. */
  z.object({ type: z.literal("connectors.connect"), template: z.string().min(1).max(40) }),
  /** Open the browser sign-in for a URL connector. Answered with `connectors.result`; the end of the sign-in arrives as `connectors.signin.result`. */
  z.object({ type: z.literal("connectors.signin"), id: ConnectorId }),
  z.object({ type: z.literal("connectors.signin.cancel"), id: ConnectorId }),
  /** Sign out: the server is asked to revoke the tokens and Belay deletes them. The connector stays. */
  z.object({ type: z.literal("connectors.signout"), id: ConnectorId }),
  /** Start the server once, ask for its tools, stop it. */
  z.object({ type: z.literal("connectors.probe"), id: ConnectorId }),
]);

export const ConnectorReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("connectors.result"), connectors: z.array(Connector) }),
  z.object({ type: z.literal("connectors.catalog.result"), templates: z.array(ConnectorTemplate) }),
  z.object({ type: z.literal("connectors.probe.result"), probe: ProbeResult }),
  z.object({ type: z.literal("connectors.signin.result"), id: ConnectorId, ok: z.boolean(), error: z.string().max(600).nullable(), kind: AuthErrorKind.nullable() }),
  z.object({ type: z.literal("connectors.refused"), why: z.string().max(600) }),
]);
