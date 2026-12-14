// Protocol v1, skills subset: how-to instructions you write once and a buddy follows when they fit ("weekly report", "triage my
// inbox"). A skill is the user's own text. It is offered to a buddy by name and short description, and the body is read only when
// the buddy decides to use it. A skill never grants permission: anything outward or risky still asks (ADR 0005).
import { z } from "zod";
import { BuddyId } from "./crew";

export const SkillId = z.string().regex(/^sk-[a-z0-9]{6,12}$/);

export const Skill = z.object({
  id: SkillId,
  name: z.string().min(1).max(60),
  /** One line saying when to use it. This is what the buddy sees up front. */
  description: z.string().min(1).max(200),
  body: z.string().min(1).max(20_000),
  /** Buddies that may use it. */
  buddies: z.array(BuddyId).max(200),
  revisions: z.number().int().min(0),
  updatedAt: z.string().max(40),
});
export type Skill = z.infer<typeof Skill>;

export const SkillRevision = z.object({ n: z.number().int(), at: z.string().max(40), name: z.string().max(60), description: z.string().max(200), bytes: z.number().int() });

export const SkillsRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("skills.list") }),
  /** Make one (no id) or change one (id). Changing keeps the old text as a revision. */
  z.object({ type: z.literal("skills.save"), id: SkillId.optional(), name: z.string().min(1).max(60), description: z.string().min(1).max(200), body: z.string().min(1).max(20_000) }),
  z.object({ type: z.literal("skills.delete"), id: SkillId }),
  z.object({ type: z.literal("skills.enable"), id: SkillId, buddy: BuddyId, on: z.boolean() }),
  z.object({ type: z.literal("skills.revisions"), id: SkillId }),
  z.object({ type: z.literal("skills.restore"), id: SkillId, n: z.number().int().min(1) }),
  z.object({ type: z.literal("skills.templates") }),
  /** T-35: bring in SKILL.md folders from a folder path or a git address the user typed. They arrive switched off for every buddy. */
  z.object({ type: z.literal("skills.import"), source: z.string().min(1).max(1000) }),
  /** T-35: write one skill as a standard SKILL.md folder inside a folder the user chose. */
  z.object({ type: z.literal("skills.export"), id: SkillId, folder: z.string().min(1).max(1000) }),
]);

export const SkillsReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("skills.result"), skills: z.array(Skill) }),
  z.object({ type: z.literal("skills.revisions.result"), id: SkillId, revisions: z.array(SkillRevision) }),
  z.object({ type: z.literal("skills.templates.result"), templates: z.array(z.object({ key: z.string().max(40), name: z.string().max(60), description: z.string().max(200), body: z.string().max(20_000) })) }),
  z.object({ type: z.literal("skills.imported"), added: z.array(z.string().max(60)).max(200), skipped: z.array(z.object({ name: z.string().max(100), why: z.string().max(200) })).max(200) }),
  z.object({ type: z.literal("skills.exported"), id: SkillId, path: z.string().max(1200) }),
  z.object({ type: z.literal("skills.refused"), why: z.string().max(400) }),
]);
