import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Router, classify } from "./router";

describe("classify", () => {
  test.each([
    ["fix the bug in src/auth.ts", "code"],
    ["```js\nlet x = 1\n```\nwhy does this fail", "code"],
    ["compare the top three CRM competitors and summarise", "research"],
    ["design the architecture for a sync engine and weigh the trade-offs", "reasoning"],
    ["what's 12 times 7", "quick"],
    ["keep this private: my salary is", "private"],
  ])("%s -> %s", (text, kind) => expect(classify(text).kind).toBe(kind as any));

  test("private beats code, a long brief is hard thinking, and every answer says why", () => {
    expect(classify("fix this bug but keep it confidential").kind).toBe("private");
    expect(classify("x".repeat(800)).kind).toBe("reasoning");
    expect(classify("hello").why.length).toBeGreaterThan(5);
  });
});

describe("Router", () => {
  const on = (r: Router) => r.set({ enabled: true, rules: { code: { engine: "codex", model: "gpt-x" }, research: { engine: "claude", model: "opus" }, quick: { engine: "claude", model: "haiku" }, reasoning: null, private: { engine: "p-ollama", model: "llama" } } });

  test("off by default, and a model chosen by hand is never overridden", () => {
    const r = new Router();
    expect(r.apply("fix the bug", { engine: "claude" }, { hasConversation: false })).toBeNull();
    on(r);
    expect(r.apply("fix the bug", { engine: "claude", model: "sonnet" }, { hasConversation: false })).toBeNull();
  });

  test("a new chat may move to another agent; a chat with a conversation only changes model within its agent", () => {
    const r = new Router(); on(r);
    expect(r.apply("fix the bug", { engine: "claude" }, { hasConversation: false })).toMatchObject({ engine: "codex", model: "gpt-x" });
    expect(r.apply("fix the bug", { engine: "claude" }, { hasConversation: true })).toBeNull();
    expect(r.apply("research competitors", { engine: "claude" }, { hasConversation: true })).toMatchObject({ engine: "claude", model: "opus", note: "Research: opus" });
  });

  test("a kind with no rule, or an agent that cannot answer, leaves the chat alone", () => {
    const r = new Router(); on(r);
    expect(r.apply("plan the architecture and design", { engine: "claude" }, { hasConversation: false })).toBeNull();
    expect(r.apply("fix the bug", { engine: "claude" }, { hasConversation: false, usable: (e) => e !== "codex" })).toBeNull();
    expect(r.preview("fix the bug", () => false).choice).toBeNull();
  });

  test("the policy is kept at 0600 and survives a restart; a damaged file is the default", () => {
    const f = join(mkdtempSync(join(tmpdir(), "router-")), "router.json");
    const a = new Router(f); on(a);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(new Router(f).get().rules.code).toEqual({ engine: "codex", model: "gpt-x" });
    require("node:fs").writeFileSync(f, "{nope");
    expect(new Router(f).get().enabled).toBe(false);
  });
});
