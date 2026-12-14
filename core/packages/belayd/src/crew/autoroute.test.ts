// T-24: the auto-router picks one buddy for a message that names nobody. Pure; the model is a fake.
import { describe, expect, test } from "bun:test";
import { autoRoute, type Cand } from "./autoroute";

const crew: Cand[] = [
  { buddy: "beepo", name: "beepo", job: "routes what you ask", description: "", autonomy: "ask" },
  { buddy: "scout", name: "scout", job: "research and web search", description: "Finds sources, reads docs, summarises.", autonomy: "ask" },
  { buddy: "sprout", name: "sprout", job: "writes and fixes code", description: "Edits files, fixes bugs, runs tests.", autonomy: "edits" },
  { buddy: "otto", name: "otto", job: "runs the deploy", description: "Ships builds to servers.", autonomy: "full" },
];

describe("keywords (no model ready)", () => {
  test("picks the buddy whose job fits and says why in one line", async () => {
    const r = await autoRoute("please fix the bug in the login code", crew, "full");
    expect(r).toMatchObject({ buddy: "sprout", by: "keywords" });
    expect(r!.reason).toMatch(/code|bug|fix/i);
    expect(r!.reason).not.toContain("\n");
  });
  test("research words go to scout", async () => {
    expect((await autoRoute("research the best web search docs", crew, "full"))!.buddy).toBe("scout");
  });
  test("no clear match goes to the lead and says so", async () => {
    const r = await autoRoute("hello there", crew, "full");
    expect(r).toMatchObject({ buddy: "beepo", by: "lead" });
    expect(r!.reason.toLowerCase()).toContain("lead");
  });
});

describe("never above the level you set", () => {
  test("a buddy with more freedom than your level is never chosen, even if it fits best", async () => {
    const r = await autoRoute("deploy the build to the server", crew, "edits");
    expect(r!.buddy).not.toBe("otto");
  });
  test("level ask leaves only ask buddies", async () => {
    const r = await autoRoute("fix the bug in the code", crew, "ask");
    expect(["beepo", "scout"]).toContain(r!.buddy);
  });
  test("the model cannot pick an ineligible buddy: its answer is ignored and keywords decide", async () => {
    const r = await autoRoute("deploy it", crew, "ask", async () => ({ buddy: "otto", reason: "deploys" }));
    expect(r!.buddy).not.toBe("otto");
    expect(r!.by).not.toBe("model");
  });
  test("nobody at or below the level: null", async () => {
    expect(await autoRoute("hi", [crew[3]!], "ask")).toBeNull();
  });
});

describe("the cheap model", () => {
  test("a model answer for an eligible buddy wins, reason clipped to one line", async () => {
    const r = await autoRoute("find me a paper on routing", crew, "full", async (_t, c) => {
      expect(c.map((x) => x.buddy)).toEqual(["beepo", "scout", "sprout", "otto"]);
      return { buddy: "scout", reason: "it does research\nand reads papers" };
    });
    expect(r).toEqual({ buddy: "scout", reason: "it does research and reads papers", by: "model" });
  });
  test("a model that throws, times out or names nobody falls back to keywords", async () => {
    for (const ask of [async () => { throw new Error("down"); }, async () => null, async () => ({ buddy: "ghost", reason: "x" })]) {
      const r = await autoRoute("fix the bug in the code", crew, "full", ask);
      expect(r).toMatchObject({ buddy: "sprout", by: "keywords" });
    }
  });
  test("the model sees only eligible buddies", async () => {
    let seen: string[] = [];
    await autoRoute("x", crew, "edits", async (_t, c) => { seen = c.map((x) => x.buddy); return null; });
    expect(seen).toEqual(["beepo", "scout", "sprout"]);
  });
});
