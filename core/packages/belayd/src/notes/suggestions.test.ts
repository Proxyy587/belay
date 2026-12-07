import { describe, expect, test } from "bun:test";
import { DAY_MS, REST_MS, Suggestions } from "./suggestions";

const make = () => { const t = { now: 1_000_000 }; return { t, s: new Suggestions(undefined, () => t.now) }; };

describe("suggestions", () => {
  test("one offer, shown until you answer", () => {
    const { s } = make();
    const a = s.propose("gym", "get stronger", "Plan Monday's session");
    expect(a.ok).toBe(true);
    expect(s.list()).toHaveLength(1);
    expect(s.propose("gym", "sleep better", "Set a bedtime").ok).toBe(false);
  });
  test("Do it hands the step back and closes the card", () => {
    const { s } = make();
    const a = s.propose("gym", "get stronger", "Plan Monday's session");
    const r = a.ok && s.act(a.value.id, "do");
    expect(r && r.ok && r.value.step).toBe("Plan Monday's session");
    expect(s.list()).toHaveLength(0);
  });
  test("Not now rests that goal three days, for any buddy, then lets it back", () => {
    const { s, t } = make();
    const a = s.propose("gym", "Get stronger!", "x");
    if (a.ok) s.act(a.value.id, "later");
    t.now += 2 * DAY_MS;
    expect(s.propose("trip", "get stronger", "y").ok).toBe(false);
    t.now += REST_MS;
    expect(s.propose("trip", "get stronger", "y").ok).toBe(true);
  });
  test("Don't suggest this mutes the goal for good", () => {
    const { s, t } = make();
    const a = s.propose("gym", "get stronger", "x");
    if (a.ok) s.act(a.value.id, "never");
    t.now += 400 * DAY_MS;
    expect(s.propose("gym", "GET STRONGER", "z").ok).toBe(false);
    expect(s.propose("gym", "learn guitar", "z").ok).toBe(true);
  });
  test("a buddy offers at most one a day", () => {
    const { s, t } = make();
    const a = s.propose("gym", "a", "x");
    if (a.ok) s.act(a.value.id, "do");
    expect(s.propose("gym", "b", "x").ok).toBe(false);
    t.now += DAY_MS + 1;
    expect(s.propose("gym", "b", "x").ok).toBe(true);
  });
  test("empty goal or step is refused; an unknown id is gone", () => {
    const { s } = make();
    expect(s.propose("gym", "  ", "x").ok).toBe(false);
    expect(s.propose("gym", "g", " ").ok).toBe(false);
    expect(s.act("nope", "do").ok).toBe(false);
  });
});
