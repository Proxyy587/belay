import { describe, expect, test } from "bun:test";
import { BuddyPack } from "@belay/protocol";
import { SPRITES } from "../crew/registry";
import { ROLE_TEMPLATES, templateList } from "./templates";

describe("starting roles", () => {
  test("every template is a valid buddy pack with a real character and unique id", () => {
    const ids = new Set<string>();
    for (const t of ROLE_TEMPLATES) {
      expect(BuddyPack.safeParse(t.pack).success).toBe(true);
      expect((SPRITES as readonly string[]).includes(t.pack.buddy.sprite)).toBe(true);
      expect(ids.has(t.id)).toBe(false);
      ids.add(t.id);
    }
  });
  test("carry no reach, tools or approval level", () => {
    for (const t of ROLE_TEMPLATES) expect(Object.keys(t.pack).sort()).toEqual(["buddy", "format", "notes", "skills", "v"]);
    expect(templateList().length).toBe(ROLE_TEMPLATES.length);
  });
});
