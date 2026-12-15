// The context breakdown (protocol context.ts): the agent's own get_context_usage answer, read defensively. Only reported numbers appear.
import { describe, expect, test } from "bun:test";
import { ContextBreakdown } from "@belay/protocol";
import { fromMeter, noContext, parseClaudeContext } from "./context";

const real = {
  model: "claude-opus-5", totalTokens: 52_000, maxTokens: 200_000, percentage: 26, isAutoCompactEnabled: true, autoCompactThreshold: 167_000,
  categories: [
    { name: "System prompt", tokens: 3_100, color: "x" }, { name: "System tools", tokens: 9_800, color: "x" }, { name: "MCP tools", tokens: 4_200, color: "x" },
    { name: "Custom agents", tokens: 400, color: "x" }, { name: "Memory files", tokens: 2_300, color: "x" }, { name: "Skills", tokens: 700, color: "x" },
    { name: "Messages", tokens: 31_500, color: "x" }, { name: "Free space", tokens: 113_000, color: "x" }, { name: "Autocompact buffer", tokens: 35_000, color: "x" },
  ],
  mcpTools: [{ name: "screenshot", serverName: "browser", tokens: 640 }, { name: "click", serverName: "browser", tokens: 310 }],
  memoryFiles: [{ path: "/w/CLAUDE.md", type: "Project", tokens: 1_900 }],
  agents: [{ agentType: "reviewer", source: "project", tokens: 220 }],
  skills: { totalSkills: 2, includedSkills: 2, tokens: 700, skillFrontmatter: [{ name: "belay", source: "project", tokens: 400 }, { name: "work-habits", source: "user", tokens: 300 }] },
};

describe("parseClaudeContext", () => {
  test("maps the agent's own categories and lists", () => {
    const b = parseClaudeContext(real, { id: "ws-1", engine: "claude" });
    expect(ContextBreakdown.safeParse(b).success).toBe(true);
    expect(b.source).toBe("agent");
    expect(b.windowTokens).toBe(200_000); expect(b.usedTokens).toBe(52_000); expect(b.percent).toBe(26);
    expect(b.autoCompact).toEqual({ enabled: true, atTokens: 167_000 });
    expect(b.categories.map((c) => [c.id, c.tokens])).toEqual([
      ["systemPrompt", 3_100], ["systemTools", 9_800], ["mcpTools", 4_200], ["customAgents", 400], ["memoryFiles", 2_300], ["skills", 700], ["messages", 31_500], ["free", 113_000], ["buffer", 35_000],
    ]);
    expect(b.mcpTools).toEqual([{ name: "screenshot", detail: "browser", tokens: 640 }, { name: "click", detail: "browser", tokens: 310 }]);
    expect(b.memoryFiles[0]).toEqual({ name: "/w/CLAUDE.md", detail: "Project", tokens: 1_900 });
    expect(b.customAgents[0]).toEqual({ name: "reviewer", detail: "project", tokens: 220 });
    expect(b.skills.map((s) => s.name)).toEqual(["belay", "work-habits"]);
  });

  test("a missing or malformed field is null or left out, never invented", () => {
    const b = parseClaudeContext({ totalTokens: "lots", maxTokens: 200_000, categories: [{ name: "Messages" }, { name: "Mystery", tokens: 5 }, 7, { tokens: 3 }], mcpTools: [{ tokens: 1 }, null] }, { id: "ws-1", engine: "claude" });
    expect(ContextBreakdown.safeParse(b).success).toBe(true);
    expect(b.usedTokens).toBeNull(); expect(b.percent).toBeNull();
    expect(b.windowTokens).toBe(200_000);
    expect(b.categories).toEqual([{ id: "messages", label: null, tokens: null }, { id: "other", label: "Mystery", tokens: 5 }]);
    expect(b.autoCompact).toEqual({ enabled: null, atTokens: null });
    expect(b.mcpTools).toEqual([]); expect(b.skills).toEqual([]);
  });

  test("huge or hostile input stays inside the schema", () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ name: "t".repeat(1000) + i, serverName: "s", tokens: i }));
    const b = parseClaudeContext({ totalTokens: 1, maxTokens: 2, mcpTools: many, categories: many }, { id: "ws-1", engine: "claude" });
    expect(ContextBreakdown.safeParse(b).success).toBe(true);
    expect(b.mcpTools.length).toBeLessThanOrEqual(400);
  });

  test("used above the window is clamped to 100 percent", () => {
    expect(parseClaudeContext({ totalTokens: 300, maxTokens: 200 }, { id: "ws-1", engine: "claude" }).percent).toBe(100);
  });
});

describe("meter and none", () => {
  test("a driver that only reports used and window gives those and no categories", () => {
    const b = fromMeter({ used: 40_000, max: 400_000, autoCompactAt: null }, { id: "ws-2", engine: "codex", model: "gpt-x" });
    expect(ContextBreakdown.safeParse(b).success).toBe(true);
    expect(b.source).toBe("meter"); expect(b.percent).toBe(10); expect(b.categories).toEqual([]);
    expect(b.autoCompact).toEqual({ enabled: null, atTokens: null });
  });
  test("nothing reported yet is all null", () => {
    const b = noContext({ id: "ws-3", engine: "claude" });
    expect(ContextBreakdown.safeParse(b).success).toBe(true);
    expect(b.source).toBe("none"); expect(b.usedTokens).toBeNull(); expect(b.windowTokens).toBeNull();
  });
});
