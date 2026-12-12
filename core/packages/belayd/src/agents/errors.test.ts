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
