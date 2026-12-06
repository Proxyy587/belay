// Protocol v1, data subset: the vault (logins a buddy can use but never sees), encrypted backups, and bringing memories in from
// another assistant. Additive within v1. No reply ever carries a secret: the vault only lists names, sites and user names.
import { z } from "zod";
import { BuddyId } from "./crew";

export const VaultName = z.string().regex(/^[a-z0-9][a-z0-9 ._-]{0,39}$/i);

export const VaultEntry = z.object({
  name: VaultName,
  /** The host this login belongs to, like "github.com". A fill is refused on any other site. */
  site: z.string().max(200),
  username: z.string().max(200),
  createdAt: z.string().max(40),
  /** When a buddy last used it, or null. */
  lastUsedAt: z.string().max(40).nullable(),
});
export type VaultEntry = z.infer<typeof VaultEntry>;

export const DataRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("vault.list") }),
  z.object({ type: z.literal("vault.save"), name: VaultName, site: z.string().min(1).max(200), username: z.string().max(200).default(""), secret: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("vault.delete"), name: VaultName }),
  /** The shell chose a file with a save panel; the core writes the encrypted backup there. */
  z.object({ type: z.literal("backup.export"), path: z.string().min(1).max(1000), password: z.string().min(12).max(200) }),
  z.object({ type: z.literal("backup.import"), path: z.string().min(1).max(1000), password: z.string().min(12).max(200) }),
  /** Text pasted from another assistant's memory export, a CLAUDE.md or AGENTS.md. It becomes suggestions you accept one by one. */
  z.object({ type: z.literal("notes.import"), buddy: BuddyId, text: z.string().min(1).max(60_000) }),
]);

export const DataReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("vault.result"), entries: z.array(VaultEntry) }),
  z.object({ type: z.literal("vault.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("backup.done"), kind: z.enum(["export", "import"]), files: z.number().int(), bytes: z.number().int(), restartNeeded: z.boolean(), undoDir: z.string().max(1000).nullable() }),
  z.object({ type: z.literal("backup.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("notes.import.result"), buddy: BuddyId, proposed: z.number().int(), skipped: z.number().int() }),
]);
