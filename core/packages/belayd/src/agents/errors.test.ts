import { describe, expect, test } from "bun:test";
import { classifyError } from "./errors";

describe("classifyError: one place that turns an agent's words into a kind", () => {
  test("sign-in problems are login", () => {
    for (const t of ["Invalid API key · Please run /login", "Not logged in. Run `codex login`.", "The model server refused the key.", "401 Unauthorized", "authentication required"])
      expect(classifyError(t)).toBe("login");
  });
  test("plan and rate limits are usage-limit", () => {
    for (const t of ["Claude AI usage limit reached|1999999999", "You've hit your usage limit. Try again at 3pm.", "The model server answered 429: too many requests", "rate limit exceeded", "You exceeded your current quota"])
      expect(classifyError(t)).toBe("usage-limit");
  });
  test("a process that never came up is not-started", () => {
    for (const t of ["Codex stopped unexpectedly (exit 1).", "The agent stopped unexpectedly.", "spawn claude ENOENT", "Claude Code exited (exit 2)."])
      expect(classifyError(t)).toBe("not-started");
  });
  test("anything else is other, and empty text too", () => {
    expect(classifyError("Reached the maximum number of turns")).toBe("other");
    expect(classifyError("")).toBe("other");
    expect(classifyError(null)).toBe("other");
  });
  test("a limit message that also says sign in is still a limit", () => {
    expect(classifyError("usage limit reached, sign in with another account")).toBe("usage-limit");
  });
});

import { friendlyError } from "./errors";
import { Transcripts } from "./transcript";
describe("friendly chat messages", () => {
  test("each kind gets its own plain sentence, with the agent words after it", () => {
    expect(friendlyError("login", "Not logged in")).toMatch(/not signed in.*Settings > Agents.*Not logged in/);
    expect(friendlyError("usage-limit", "5-hour limit reached")).toMatch(/usage limit.*reset.*5-hour limit reached/);
    expect(friendlyError("not-started", "ENOENT")).toMatch(/couldn.t start.*installed/);
    expect(friendlyError("other", "Boom")).toBe("I couldn't finish. Boom");
    expect(friendlyError("other", null)).toBe("I couldn't finish. The agent stopped.");
    expect(friendlyError(undefined, "usage limit reached")).toMatch(/usage limit/);
  });
  test("the saved conversation keeps the tailored sentence", () => {
    const t = new Transcripts();
    t.user("k", "hi");
    t.event("k", { kind: "done", reason: "error", message: "x", errorKind: "usage-limit" });
    expect(t.lines("k")[1]!.text).toMatch(/usage limit/);
    t.event("k", { kind: "done", reason: "error", message: "x", errorKind: "login", friendly: "custom" });
    expect(t.lines("k")[2]!.text).toBe("custom");
  });
});
