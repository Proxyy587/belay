import { expect, test } from "bun:test";
import { parseLimitReset, withResetNote } from "./usage-limit";

const now = new Date("2026-12-10T10:00:00Z");

test("epoch after a bar", () => {
  expect(parseLimitReset("Claude AI usage limit reached|1796900000", now)?.getTime()).toBe(1796900000_000);
  expect(parseLimitReset("Claude AI usage limit reached|1700000000", now)).toBeNull(); // already past
});
test("clock time with a zone", () => {
  expect(parseLimitReset("You've hit your limit · resets 3pm (UTC)", now)?.toISOString()).toBe("2026-12-10T15:00:00.000Z");
  expect(parseLimitReset("You've hit your limit · resets 9am (UTC)", now)?.toISOString()).toBe("2026-12-11T09:00:00.000Z"); // tomorrow
  expect(parseLimitReset("5-hour limit reached ∙ resets 11:30am (Europe/London)", now)?.toISOString()).toBe("2026-12-10T11:30:00.000Z");
  expect(parseLimitReset("limit reached, resets 8pm (America/New_York)", now)?.toISOString()).toBe("2026-12-11T01:00:00.000Z");
});
test("not a limit message", () => {
  expect(parseLimitReset("The build resets 3pm", now)).toBeNull();
  expect(parseLimitReset("limit reached", now)).toBeNull();
  expect(withResetNote("boom", now)).toBe("boom");
});
test("note", () => {
  expect(withResetNote("usage limit reached|1796900000", new Date(1796900000_000 - 90 * 60_000))).toContain("in 1 h 30 min");
});
