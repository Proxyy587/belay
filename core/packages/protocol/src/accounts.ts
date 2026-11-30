// Protocol v1, accounts subset: several logins for one agent (docs/agent-integration.md §14, ADR 0032). Additive within v1.
// An account is a config folder the agent's own CLI is pointed at (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), the way Paradev does it. Belay
// never opens a credential file: the CLI itself says who is signed in and how much of the plan is used.
import { z } from "zod";
import { EngineInsight } from "./engines";

export const AccountAgent = z.enum(["claude", "codex"]);
export type AccountAgent = z.infer<typeof AccountAgent>;
/** `default-claude` is the system login (no folder); a profile is `ac-` and letters or digits. */
export const AccountId = z.string().regex(/^(default-(claude|codex)|ac-[a-z0-9]{4,12})$/);

export const AccountRow = z.object({
  id: AccountId,
  agent: AccountAgent,
  /** What the user called it ("Work", "Personal"); the system login is "System login". */
  name: z.string().max(60),
  /** Where its config lives, as `~/.claude-work`; null for the system login. */
  label: z.string().max(200).nullable(),
  /** New chats use the default account of each agent. */
  isDefault: z.boolean(),
  /** What the CLI said when asked just now. `unknown`: it could not say. */
  auth: z.enum(["signed-in", "signed-out", "unknown"]),
  plan: z.string().max(40).nullable(),
  method: z.string().max(40).nullable(),
});
export type AccountRow = z.infer<typeof AccountRow>;

/** A folder that looks like a profile somebody made earlier (`~/.claude-work`). Only its name was looked at. */
export const FoundProfile = z.object({ agent: AccountAgent, dir: z.string().max(400), label: z.string().max(200) });
export type FoundProfile = z.infer<typeof FoundProfile>;

export const AccountRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("accounts.list") }),
  /** Make a profile folder and get the sign-in command for it. `dir`: adopt a folder that exists already (from `found`). */
  z.object({ type: z.literal("accounts.add"), agent: AccountAgent, name: z.string().min(1).max(60), dir: z.string().max(400).optional() }),
  /** Forget a profile. Its folder and its login are left exactly as they are. */
  z.object({ type: z.literal("accounts.remove"), id: AccountId }),
  z.object({ type: z.literal("accounts.default"), id: AccountId }),
  z.object({ type: z.literal("accounts.rename"), id: AccountId, name: z.string().min(1).max(60) }),
  /** Ask that account's own CLI for its plan usage (the 5-hour and weekly windows). */
  z.object({ type: z.literal("accounts.insight"), id: AccountId, refresh: z.boolean().optional() }),
  /** Re-run the sign-in for one account (its token expired). */
  z.object({ type: z.literal("accounts.signin"), id: AccountId }),
]);

export const AccountReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("accounts.result"), accounts: z.array(AccountRow), found: z.array(FoundProfile) }),
  /** The command to run in a visible Terminal to sign this account in. Belay watches the CLI's own status until it says signed in. */
  z.object({ type: z.literal("accounts.login"), account: AccountRow, command: z.string().max(1200) }),
  z.object({ type: z.literal("accounts.insight.result"), id: AccountId, insight: EngineInsight }),
  z.object({ type: z.literal("accounts.refused"), why: z.string().max(400) }),
]);
