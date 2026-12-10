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
  /** The value is an op:// reference resolved by the user's own 1Password command at use time; Belay stores no secret for it. */
  reference: z.boolean(),
});
export type VaultEntry = z.infer<typeof VaultEntry>;

export const DataRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("vault.list") }),
  z.object({ type: z.literal("vault.save"), name: VaultName, site: z.string().min(1).max(200), username: z.string().max(200).default(""), secret: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("vault.delete"), name: VaultName }),
  /** The shell chose a file with a save panel; the core writes the encrypted backup there. */
  z.object({ type: z.literal("backup.export"), path: z.string().min(1).max(1000), password: z.string().min(12).max(200) }),
  z.object({ type: z.literal("backup.import"), path: z.string().min(1).max(1000), password: z.string().min(12).max(200) }),
  /** Write one buddy as a file you can share: its name, job, notes and the skills switched on for it. Never tools, connectors, keys or logins. */
  z.object({ type: z.literal("buddy.pack.export"), buddy: BuddyId, path: z.string().min(1).max(1000) }),
  /** Make a buddy from such a file. It starts as careful as a new buddy; its notes wait as suggestions and its skills come in switched off. */
  z.object({ type: z.literal("buddy.pack.import"), path: z.string().min(1).max(1000) }),
  /** Starting roles: ready-made buddies. `use` makes one exactly like importing a pack file (careful start, notes wait, skills off). */
  z.object({ type: z.literal("buddy.template.list") }),
  z.object({ type: z.literal("buddy.template.use"), id: z.string().regex(/^[a-z0-9-]{1,40}$/) }),
  /** Text pasted from another assistant's memory export, a CLAUDE.md or AGENTS.md. It becomes suggestions you accept one by one. */
  z.object({ type: z.literal("notes.import"), buddy: BuddyId, text: z.string().min(1).max(60_000) }),
]);

export const DataReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("vault.result"), entries: z.array(VaultEntry) }),
  z.object({ type: z.literal("vault.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("backup.done"), kind: z.enum(["export", "import"]), files: z.number().int(), bytes: z.number().int(), restartNeeded: z.boolean(), undoDir: z.string().max(1000).nullable() }),
  z.object({ type: z.literal("backup.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("buddy.pack.done"), kind: z.enum(["export", "import"]), buddy: BuddyId, name: z.string().max(40), notes: z.number().int(), skills: z.number().int() }),
  z.object({ type: z.literal("buddy.template.result"), templates: z.array(z.object({ id: z.string(), name: z.string(), job: z.string(), blurb: z.string(), sprite: z.string(), skills: z.number().int() })) }),
  z.object({ type: z.literal("buddy.pack.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("notes.import.result"), buddy: BuddyId, proposed: z.number().int(), skipped: z.number().int() }),
]);

/** A buddy as a file (.belaybuddy, plain JSON). Only these fields are ever read from one: anything else in the file is dropped. */
export const BuddyPack = z.object({
  format: z.literal("belay-buddy"),
  v: z.literal(1),
  buddy: z.object({ name: z.string().min(1).max(24), sprite: z.string().min(1).max(40), job: z.string().max(80) }),
  notes: z.array(z.object({ kind: z.enum(["preference", "person", "fact", "howto"]), text: z.string().min(1).max(600) })).max(200),
  skills: z.array(z.object({ name: z.string().min(1).max(60), description: z.string().min(1).max(200), body: z.string().min(1).max(20_000) })).max(50),
});
export type BuddyPack = z.infer<typeof BuddyPack>;
