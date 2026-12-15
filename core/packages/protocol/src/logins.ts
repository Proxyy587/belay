// Protocol v1, provider logins subset (ADR 0053): the one-button Connect for the services Belay already talks to (GitHub, Linear,
// Slack, Discord, Telegram). A row says what is true now, never a guess: `connected` only after the provider confirmed it.
// Tokens are never in a reply. Additive within v1.
import { z } from "zod";

export const LoginId = z.enum(["github", "linear", "slack", "discord", "telegram"]);
export type LoginId = z.infer<typeof LoginId>;

export const LoginRow = z.object({
  id: LoginId,
  name: z.string().max(40),
  /** connected | signin (one click opens the browser or the guide) | signing-in (waiting for you in the browser) | needs-setup (an owner step is missing: see `setup`) | error */
  state: z.enum(["connected", "signin", "signing-in", "needs-setup", "error"]),
  account: z.string().max(120).nullable(),
  /** One plain sentence about the state (what is happening, what went wrong). */
  note: z.string().max(400).nullable(),
  /** For `needs-setup`: the single step that has to happen once, by Belay's owner or you. */
  setup: z.string().max(400).nullable(),
  /** How Connect works: the browser, the user's own CLI, or a bot token you paste after the provider's page opened. */
  how: z.enum(["browser", "cli", "token"]),
  /** GitHub's one-time code while the browser page is open. */
  code: z.string().max(20).nullable(),
  /** False when Belay will not sign you out for you (GitHub: it is your own gh login). */
  canDisconnect: z.boolean(),
});
export type LoginRow = z.infer<typeof LoginRow>;

export const LoginRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("logins.list") }),
  z.object({ type: z.literal("logins.connect"), id: LoginId }),
  z.object({ type: z.literal("logins.disconnect"), id: LoginId }),
  /** Discord and Telegram: the bot token you made on the provider's page. Goes straight to the bridge's private store. */
  z.object({ type: z.literal("logins.token"), id: z.enum(["discord", "telegram"]), token: z.string().min(10).max(200) }),
]);

export const LoginReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("logins.result"), logins: z.array(LoginRow) }),
  z.object({ type: z.literal("logins.refused"), why: z.string().max(600) }),
]);
