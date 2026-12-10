import { describe, expect, test } from "bun:test";
import type { TranscriptLine } from "@belay/protocol";
import { buildBriefing, findTurn, linesUpToTurn, turnCount } from "./fork";

const you = (text: string): TranscriptLine => ({ role: "you", text, steps: [] });
const bot = (text: string, steps: string[] = []): TranscriptLine => ({ role: "agent", text, steps: steps.map((label, i) => ({ id: `s${i}`, label, status: "done" as const })) });
const chat = [you("add a login page"), bot("Done, added /login.", ["Edited app/login.tsx", "Ran bun test"]), you("now add logout"), bot("Logout added."), you("make it pretty"), bot("Styled.")];

describe("turns", () => {
  test("counts what you said", () => { expect(turnCount(chat)).toBe(3); });
  test("cuts after the answer to that turn, keeping nothing later", () => {
    expect(linesUpToTurn(chat, 0)).toEqual(chat.slice(0, 2));
    expect(linesUpToTurn(chat, 1)).toEqual(chat.slice(0, 4));
    expect(linesUpToTurn(chat, 2)).toEqual(chat);
  });
  test("a turn that does not exist is null", () => { expect(linesUpToTurn(chat, 3)).toBeNull(); expect(linesUpToTurn([], 0)).toBeNull(); });
  test("a turn still being answered is kept as far as it got", () => {
    const part = [you("a"), bot("one"), you("b")];
    expect(linesUpToTurn(part, 1)).toEqual(part);
  });
});

describe("briefing", () => {
  const b = buildBriefing(linesUpToTurn(chat, 1)!, { fromTitle: "Login", fromEngine: "claude", toEngine: "codex" });
  test("names where it came from and who wrote it", () => {
    expect(b).toContain("Login");
    expect(b).toContain("claude");
  });
  test("carries what was asked, the answers and the tools used, in order", () => {
    expect(b.indexOf("add a login page")).toBeLessThan(b.indexOf("Logout added."));
    expect(b).toContain("Edited app/login.tsx");
    expect(b).not.toContain("make it pretty");
  });
  test("is capped, dropping the oldest turns first and saying so", () => {
    const long = Array.from({ length: 200 }, (_, i) => [you(`question ${i} ${"x".repeat(500)}`), bot(`answer ${i} ${"y".repeat(500)}`)]).flat();
    const t = buildBriefing(long, { fromTitle: "Big", fromEngine: "claude", toEngine: "claude" });
    expect(t.length).toBeLessThanOrEqual(16_500);
    expect(t).toContain("answer 199");
    expect(t).not.toContain("question 0 ");
    expect(t).toContain("earlier turns left out");
  });
});

describe("findTurn", () => {
  test("the index is enough when nothing drifted", () => { expect(findTurn(chat, 1)).toBe(1); expect(findTurn(chat, 9)).toBeNull(); });
  test("the words win when the shell's list has an extra line it never saved", () => {
    expect(findTurn(chat, 2, "now add logout")).toBe(1);
    expect(findTurn(chat, 1, "now add logout")).toBe(1);
  });
  test("words that match nothing refuse", () => { expect(findTurn(chat, 0, "something else")).toBeNull(); });
});
