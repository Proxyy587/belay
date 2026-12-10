// Protocol v1, remote subset (ADR 0041, docs/spikes/pairing-relay.md): paired devices reaching belayd over an opt-in network listener.
// Two halves: the app's own messages over the 0600 Unix socket (Settings, Devices), and the messages a paired client sends over WebSocket.
import { z } from "zod";

export const RemoteDevice = z.object({ id: z.string().max(32), name: z.string().max(80), createdAt: z.number(), lastSeen: z.number().nullable() });
export type RemoteDevice = z.infer<typeof RemoteDevice>;

export const RemoteState = z.object({
  type: z.literal("remote.state"),
  /** The user turned the listener on (off by default). */
  enabled: z.boolean(), host: z.string().max(200), port: z.number().int().min(0).max(65535),
  /** The address actually listening now, or null. */
  listening: z.string().max(300).nullable(),
  error: z.string().max(300).nullable(),
  devices: z.array(RemoteDevice),
  pairing: z.object({ code: z.string().max(16), expiresAt: z.number() }).nullable(),
});

/** From the app over the local Unix socket. */
export const RemoteRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("remote.state.get") }),
  z.object({ type: z.literal("remote.config.set"), enabled: z.boolean(), host: z.string().min(1).max(200), port: z.number().int().min(0).max(65535) }),
  z.object({ type: z.literal("remote.pair.start") }),
  z.object({ type: z.literal("remote.device.revoke"), id: z.string().max(32) }),
]);
export const RemoteReply = z.discriminatedUnion("type", [RemoteState]);

/** What a paired client sees: a workspace, and a card waiting for an answer. Ids, titles and states only. */
export const RemoteWorkspace = z.object({ id: z.string().max(16), title: z.string().max(200), project: z.string().max(80), branch: z.string().max(200), state: z.enum(["idle", "working", "blocked"]), waiting: z.string().max(300).nullable() });
export const RemoteCard = z.object({
  workspaceId: z.string().max(16), id: z.string().max(64), title: z.string().max(300), detail: z.string().max(2000).nullable(),
  options: z.array(z.object({ id: z.string().max(200), label: z.string().max(120), allow: z.boolean() })).max(8),
});

/** Client to belayd, over WebSocket (JSON text frames). The first message on a connection is `remote.challenge` from belayd. */
export const RemoteClientMessage = z.discriminatedUnion("type", [
  /** First pairing: `publicKey` is the raw 32-byte Ed25519 key (base64); `proof` is base64 HMAC-SHA256(code, nonce || publicKey). The code is never sent. */
  z.object({ type: z.literal("remote.pair"), name: z.string().min(1).max(80), publicKey: z.string().max(100), proof: z.string().max(100) }),
  /** Later connections: base64 Ed25519 signature over the nonce. */
  z.object({ type: z.literal("remote.auth"), deviceId: z.string().max(32), signature: z.string().max(200) }),
  z.object({ type: z.literal("remote.workspaces") }),
  z.object({ type: z.literal("remote.cards") }),
  z.object({ type: z.literal("remote.card.answer"), workspaceId: z.string().max(16), id: z.string().max(64), optionId: z.string().max(200) }),
]);
export const RemoteServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("remote.challenge"), nonce: z.string() }),
  z.object({ type: z.literal("remote.paired"), deviceId: z.string() }),
  z.object({ type: z.literal("remote.ready"), deviceId: z.string(), name: z.string() }),
  z.object({ type: z.literal("remote.refused"), why: z.string().max(300) }),
  z.object({ type: z.literal("remote.workspaces.result"), workspaces: z.array(RemoteWorkspace) }),
  z.object({ type: z.literal("remote.cards.result"), cards: z.array(RemoteCard) }),
  z.object({ type: z.literal("remote.card.result"), id: z.string(), ok: z.boolean(), why: z.string().nullable() }),
]);
