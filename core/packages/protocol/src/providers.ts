// Protocol v1, providers subset: models you reach by address instead of by a command-line agent: Ollama and LM Studio on this Mac, or
// any OpenAI-compatible endpoint with your own key. They appear beside the agents (engine id "p-<name>") and chat the same way.
// A key is stored in a private file and is never sent back: replies say only whether one is saved.
import { z } from "zod";

export const ProviderId = z.string().regex(/^p-[a-z0-9][a-z0-9-]{0,39}$/);

export const Provider = z.object({
  id: ProviderId,
  name: z.string().min(1).max(60),
  baseUrl: z.string().max(300),
  /** The model names the endpoint listed when it was last checked. */
  models: z.array(z.string().max(200)).max(500),
  hasKey: z.boolean(),
  checkedAt: z.string().max(40),
});
export type Provider = z.infer<typeof Provider>;

export const ProvidersRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("providers.list") }),
  /** `kind` fills the address for the two local servers. For "custom" give `baseUrl` (and usually `apiKey`). */
  z.object({ type: z.literal("providers.add"), name: z.string().min(1).max(60), kind: z.enum(["ollama", "lmstudio", "custom"]), baseUrl: z.string().max(300).optional(), apiKey: z.string().max(500).optional() }),
  z.object({ type: z.literal("providers.refresh"), id: ProviderId }),
  z.object({ type: z.literal("providers.remove"), id: ProviderId }),
]);

export const ProvidersReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("providers.result"), providers: z.array(Provider) }),
  z.object({ type: z.literal("providers.refused"), why: z.string().max(600) }),
]);
