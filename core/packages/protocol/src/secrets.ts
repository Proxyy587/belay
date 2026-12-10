// Secret and sign-in request cards (B-095). An agent that needs a secret calls `request_secret`; one that hits a login calls
// `request_signin`. Either raises a card here. The answer goes from your Mac straight into the vault (`secret.answer`); it is never
// sent back out, never put in a tool result, and never reaches the agent: the tool only ever says "stored as NAME".
import { z } from "zod";
import { VaultName } from "./data";

export const SecretKind = z.enum(["secret", "signin"]);

export const SecretRequest = z.discriminatedUnion("type", [
  /** Your answer. `stored` carries the value and ends a secret card; `done` ends a sign-in card; `cancel` ends either. */
  z.object({ type: z.literal("secret.answer"), id: z.string().max(40), outcome: z.enum(["stored", "done", "cancel"]), value: z.string().min(1).max(4000).optional() }),
  /** A window opening asks for the cards still waiting, so a card is never lost to a restart of the window. */
  z.object({ type: z.literal("secret.sync") }),
]);

export const SecretReply = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("secret.request"), id: z.string().max(40), workspaceId: z.string().max(60), kind: SecretKind,
    /** The vault name a secret will be saved under (secret cards). */
    name: VaultName.nullable(),
    /** What the agent says it is for. It is the agent's own words: shown as such, never trusted. */
    why: z.string().max(300),
    /** Where to sign in (sign-in cards). */
    url: z.string().max(2000).nullable(),
    /** The website the secret is tied to, or null for a plain secret such as an API key. */
    site: z.string().max(200).nullable(),
    /** A saved item with this name exists and the answer replaces it. */
    replaces: z.boolean(),
  }),
  /** The card is no longer waiting (answered, cancelled, timed out or the chat stopped). */
  z.object({ type: z.literal("secret.resolved"), id: z.string().max(40) }),
  /** The answer was not accepted, and why in words. The card stays so you can try again. */
  z.object({ type: z.literal("secret.refused"), id: z.string().max(40), why: z.string().max(300) }),
]);
