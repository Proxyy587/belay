import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_CHILDREN, SPRITES, Registry, slug } from "./registry";
import { MAX_HOPS, Talk } from "./talk";

const spec = (name: string, sprite: string, extra = {}) => ({ name, sprite, job: "does a thing", ...extra });

describe("beepo, the front door", () => {
  test("may make more than three topic buddies; any other buddy stays capped", () => {
    const r = new Registry();
    for (const n of ["gym", "trip", "taxes", "garden", "books"]) expect(r.create("beepo", spec(n, "pip")).ok).toBe(true);
    expect(r.get("gym")?.createdBy).toBe("beepo");
  });
});

describe("the roster", () => {
  test("starts with beepo alone: nothing is made on its own", () => {
    const r = new Registry();
    expect(r.buddies.map((b) => b.id)).toEqual(["beepo"]);
  });
  test("you can make a buddy", () => {
    const r = new Registry();
    const made = r.create("you", spec("Sprout", "sprout", { tiers: ["observe", "errands"] }));
    expect(made.ok && made.value).toMatchObject({ id: "sprout", createdBy: "you", tiers: ["observe", "errands"], autonomy: "ask" });
  });
  test("names are unique; unknown characters are refused; a character may repeat", () => {
    const r = new Registry();
    r.create("you", spec("pip", "pip"));
    expect(r.create("you", spec("Pip", "willo")).ok).toBe(false);
    expect(r.create("you", spec("other", "pip")).ok).toBe(true);
    expect(r.create("you", spec("zed", "nobody")).ok).toBe(false);
    expect(r.create("you", spec("!", "willo")).ok).toBe(false);
  });
  test("slug", () => expect(slug("  Fizz the DJ! ")).toBe("fizz-the-dj"));
  test("there is no limit on how many buddies you make, and characters repeat", () => {
    const r = new Registry();
    for (let n = 0; n < 40; n++) expect(r.create("you", spec(`buddy ${n}`, SPRITES[n % SPRITES.length])).ok).toBe(true);
    expect(r.buddies.length).toBe(41);
  });
});

describe("a buddy making a buddy", () => {
  test("allowed for a buddy you made, and recorded as its child", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    const kid = r.create("sprout", spec("tester", "toby"));
    expect(kid.ok && kid.value.createdBy).toBe("sprout");
  });
  test("a buddy made by a buddy cannot make more", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    r.create("sprout", spec("tester", "toby"));
    expect(r.create("tester", spec("deeper", "fig")).ok).toBe(false);
  });
  test("at most three children", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    const sprites = ["toby", "fig", "poko", "crush"];
    const results = sprites.map((s) => r.create("sprout", spec(`k-${s}`, s)).ok);
    expect(results).toEqual([true, true, true, false]);
    expect(MAX_CHILDREN).toBe(3);
  });
  test("it cannot give more reach or freedom than it has", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout", { tiers: ["observe", "errands"], autonomy: "ask" }));
    expect(r.create("sprout", spec("hands-kid", "toby", { tiers: ["hands"] })).ok).toBe(false);
    expect(r.create("sprout", spec("free-kid", "fig", { autonomy: "full" })).ok).toBe(false);
    expect(r.create("sprout", spec("ok-kid", "poko", { tiers: ["errands"] })).ok).toBe(true);
  });
  test("an unknown maker is refused", () => {
    expect(new Registry().create("ghost", spec("ab", "fig")).ok).toBe(false);
  });
});

describe("removing", () => {
  test("beepo stays", () => expect(new Registry().remove("you", "beepo").ok).toBe(false));
  test("a buddy removes only its own, and a removed buddy takes its children", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    r.create("you", spec("willo", "willo"));
    r.create("sprout", spec("tester", "toby"));
    expect(r.remove("willo", "tester").ok).toBe(false);
    const gone = r.remove("you", "sprout");
    expect(gone.ok && gone.value).toEqual(["sprout", "tester"]);
    expect(r.buddies.map((b) => b.id)).toEqual(["beepo", "willo"]);
  });
});

describe("talking and sharing", () => {
  const crew = () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    r.create("you", spec("willo", "willo"));
    return { r, t: new Talk(r, () => new Date("2026-11-27T10:00:00Z")) };
  };
  test("buddies message each other and the pair's thread is readable", () => {
    const { t } = crew();
    t.tell("sprout", "willo", "find the Bun docs");
    t.tell("willo", "sprout", "here: bun.sh/docs");
    expect(t.thread("willo", "sprout").map((m) => m.from)).toEqual(["sprout", "willo"]);
  });
  test("unknown buddies and self-talk are refused", () => {
    const { t } = crew();
    expect(t.tell("sprout", "ghost", "hi").ok).toBe(false);
    expect(t.tell("sprout", "sprout", "hi").ok).toBe(false);
  });
  test("a chain of buddy messages stops and waits for you; your word resets it", () => {
    const { t } = crew();
    let refused = 0;
    for (let i = 0; i < MAX_HOPS + 3; i++) if (!(i % 2 ? t.tell("willo", "sprout", "x") : t.tell("sprout", "willo", "x")).ok) refused++;
    expect(refused).toBe(3);
    expect(t.tell("you", "sprout", "carry on").ok).toBe(true);
    expect(t.tell("sprout", "willo", "x").ok).toBe(true);
  });
  test("the notebook is shared, bounded, and empty text clears a note", () => {
    const { t } = crew();
    t.share("willo", "docs", "bun.sh/docs");
    expect(t.contextFor()).toContain("docs (from willo): bun.sh/docs");
    t.share("you", "docs", "");
    expect(t.notes()).toEqual([]);
    for (let i = 0; i < 30; i++) t.share("you", `k${i}`, "x");
    expect(t.share("you", "one-more", "x").ok).toBe(false);
  });
  test("removing a buddy forgets its threads", () => {
    const { t } = crew();
    t.tell("sprout", "willo", "hi");
    t.forget("willo");
    expect(t.thread("sprout", "willo")).toEqual([]);
  });

  test("a buddy can't be named so its id could be taken for a workspace's", () => {
    const r = new Registry();
    const out = r.create("you", { name: "ws-one", sprite: "pip", job: "x" } as any);
    expect(out.ok).toBe(false);
  });
});

describe("autonomy changes", () => {
  test("you can change it; a buddy made by another can't exceed its maker; lowering a maker lowers its children", () => {
    const r = new Registry();
    r.create("you", spec("Boss", "pip", { autonomy: "full" }));
    r.create("boss", spec("Kid", "fig", { autonomy: "full" }));
    expect(r.setAutonomy("kid", "full").ok).toBe(true);
    expect(r.setAutonomy("nobody", "ask").ok).toBe(false);
    expect(r.setAutonomy("boss", "edits").ok).toBe(true);
    expect(r.get("kid")!.autonomy).toBe("edits");
    expect(r.setAutonomy("kid", "full").ok).toBe(false);
  });
});

describe("renaming a buddy (T-05)", () => {
  test("the name changes, the id and everything else stay", () => {
    const r = new Registry();
    r.create("you", spec("Pip", "pip", { description: "Reviews things.", provider: "claude", model: "haiku", autonomy: "edits" }));
    const before = { ...r.get("pip")! };
    const out = r.update("pip", { name: "  Captain  " });
    expect(out.ok && out.value).toMatchObject({ id: "pip", name: "Captain", description: "Reviews things.", provider: "claude", model: "haiku", autonomy: "edits" });
    expect(r.get("pip")).toEqual({ ...before, name: "Captain" });
  });
  test("refused: empty, too long, taken, reserved, and beepo", () => {
    const r = new Registry();
    r.create("you", spec("Pip", "pip")); r.create("you", spec("Zed", "willo"));
    expect(r.update("pip", { name: "   " }).ok).toBe(false);
    expect(r.update("pip", { name: "x".repeat(25) }).ok).toBe(false);
    expect(r.update("pip", { name: "zed" }).ok).toBe(false);          // another buddy's name, any case
    expect(r.update("pip", { name: "About me" }).ok).toBe(false);     // kept for the shared notes
    expect(r.update("pip", { name: "ws-1" }).ok).toBe(false);         // would meet a workspace id
    expect(r.update("beepo", { name: "Other" }).ok).toBe(false);      // the front door keeps its name
    expect(r.get("pip")!.name).toBe("Pip");
  });
  test("changing only the capital letters of its own name is fine", () => {
    const r = new Registry();
    r.create("you", spec("pip", "pip"));
    expect(r.update("pip", { name: "Pip" }).ok).toBe(true);
  });
});

describe("roster on disk", () => {
  const fs = require("node:fs") as typeof import("node:fs");
  const os = require("node:os") as typeof import("node:os");
  const path = require("node:path") as typeof import("node:path");
  test("a restart brings back the same buddies, edits and removals", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "belay-reg-")); const f = path.join(d, "crew.json");
    const a = new Registry(f);
    const pip = a.create("you", spec("pip", SPRITES[1]!));
    const rex = a.create("you", spec("rex", SPRITES[2]!));
    if (!pip.ok || !rex.ok) throw new Error("create failed");
    a.update(pip.value.id, { description: "daily planner", provider: "claude", model: "haiku" } as never);
    a.remove("you", rex.value.id);
    const b = new Registry(f);
    expect(b.buddies.map((x) => x.id)).toEqual(a.buddies.map((x) => x.id));
    expect(b.get("pip")?.provider).toBe("claude");
    expect(b.get("pip")?.model).toBe("haiku");
    expect(b.get("rex")).toBeUndefined();
    fs.rmSync(d, { recursive: true, force: true });
  });
  test("a broken roster is moved aside with a warning and the next save does not destroy it", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "belay-reg-")); const f = path.join(d, "crew.json");
    fs.writeFileSync(f, "[{ broken");
    const a = new Registry(f);
    expect(a.buddies.map((x) => x.id)).toEqual(["beepo"]);
    a.create("you", spec("pip", SPRITES[1]!));
    const names = fs.readdirSync(d);
    expect(names.some((n) => n.startsWith("crew.json.broken-"))).toBe(true);
    expect(fs.readFileSync(path.join(d, names.find((n) => n.startsWith("crew.json.broken-"))!), "utf8")).toBe("[{ broken");
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe("roster flags: pin, unread, hide (T-21)", () => {
  test("a flag is set, kept across a restart, and cleared by false", () => {
    const dir = mkdtempSync(join(tmpdir(), "reg-"));
    const f = join(dir, "crew.json");
    const r = new Registry(f);
    r.create("you", spec("sprout", "sprout"));
    expect(r.mark("sprout", { pinned: true, unread: true }).ok).toBe(true);
    expect(r.get("sprout")).toMatchObject({ pinned: true, unread: true });
    const again = new Registry(f);
    expect(again.get("sprout")).toMatchObject({ pinned: true, unread: true });
    again.mark("sprout", { pinned: false, unread: false });
    expect(again.get("sprout")?.pinned).toBeUndefined();
    expect(new Registry(f).get("sprout")?.unread).toBeUndefined();
  });
  test("beepo can be pinned but never hidden", () => {
    const r = new Registry();
    expect(r.mark("beepo", { pinned: true }).ok).toBe(true);
    const h = r.mark("beepo", { hidden: true });
    expect(h.ok).toBe(false);
  });
  test("an unknown buddy is refused", () => expect(new Registry().mark("nobody", { pinned: true }).ok).toBe(false));
});

describe("duplicate (T-21)", () => {
  test("copies the job, reach, freedom, agent and folder under a new name; not the flags or the children", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout", { tiers: ["observe", "errands"], description: "be kind", provider: "codex", model: "m1" }));
    r.setAutonomy("sprout", "edits");
    r.mark("sprout", { pinned: true, unread: true });
    r.create("sprout", spec("kid", "pip"));
    const d = r.duplicate("sprout");
    expect(d.ok && d.value).toMatchObject({ id: "sprout-copy", name: "sprout copy", sprite: "sprout", tiers: ["observe", "errands"], autonomy: "edits", description: "be kind", provider: "codex", model: "m1", createdBy: "you" });
    expect(d.ok && d.value.pinned).toBeUndefined();
    expect(r.children("sprout-copy")).toEqual([]);
  });
  test("a second copy gets a number, and a long name still fits", () => {
    const r = new Registry();
    r.create("you", spec("sprout", "sprout"));
    r.duplicate("sprout");
    expect(r.duplicate("sprout")).toMatchObject({ ok: true, value: { name: "sprout copy 2" } });
    r.create("you", spec("a-very-long-name-indeed", "pip"));
    const d = r.duplicate("a-very-long-name-indeed");
    expect(d.ok && d.value.name.length).toBeLessThanOrEqual(24);
  });
  test("beepo is not copied", () => expect(new Registry().duplicate("beepo").ok).toBe(false));
});

describe("job description history", () => {
  const mk = () => { const d = mkdtempSync(join(tmpdir(), "belayd-hist-")); return { d, r: new Registry(join(d, "crew.json"), join(d, "crew-history.json")) }; };
  test("each change keeps the text it replaced, newest first; same text and blanks keep nothing", () => {
    const { r } = mk();
    r.create("you", spec("gym", "pip", { description: "v1" }));
    r.update("gym", { description: "v2" });
    r.update("gym", { description: "v2" });
    r.update("gym", { job: "new job" });
    r.update("gym", { description: "v3" });
    expect(r.descriptionHistory("gym").map((v) => v.text)).toEqual(["v2", "v1"]);
    r.update("gym", { description: "" });
    r.update("gym", { description: "v4" });
    expect(r.descriptionHistory("gym").map((v) => v.text)).toEqual(["v3", "v2", "v1"]);
  });
  test("restore puts an old version back and keeps the one it replaced", () => {
    const { r } = mk();
    r.create("you", spec("gym", "pip", { description: "v1" }));
    r.update("gym", { description: "v2" });
    const at = r.descriptionHistory("gym")[0]!.at;
    const res = r.restoreDescription("gym", at);
    expect(res.ok && res.value.description).toBe("v1");
    expect(r.descriptionHistory("gym").map((v) => v.text)).toEqual(["v2"]);
    expect(r.restoreDescription("gym", "1999-01-01T00:00:00.000Z").ok).toBe(false);
    expect(r.restoreDescription("nobody", at).ok).toBe(false);
  });
  test("keeps the newest 20, survives a restart, and goes with the buddy", () => {
    const { d, r } = mk();
    r.create("you", spec("gym", "pip", { description: "v0" }));
    for (let i = 1; i <= 25; i++) r.update("gym", { description: `v${i}` });
    expect(r.descriptionHistory("gym").length).toBe(20);
    expect(r.descriptionHistory("gym")[0]!.text).toBe("v24");
    const again = new Registry(join(d, "crew.json"), join(d, "crew-history.json"));
    expect(again.descriptionHistory("gym").length).toBe(20);
    again.remove("you", "gym");
    expect(again.descriptionHistory("gym")).toEqual([]);
    expect(new Registry(join(d, "crew.json"), join(d, "crew-history.json")).descriptionHistory("gym")).toEqual([]);
  });
});
