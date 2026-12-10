import { describe, expect, test } from "bun:test";
import { EngineInsight, type EngineStatus } from "@belay/protocol";
import type { Deps } from "./detect";
import {
  CLAUDE_PROBE_ARGS, MODES, insightFor, parseClaudeAgents, parseClaudeModels, parseClaudeUsage,
  parseCodexUsage, parseOpenCodeModels, parseOpenCodeProviders, type ControlRunner, type InsightDeps,
} from "./insight";

// Shapes below are what Claude Code 2.1.326 answered on the dev Mac (2026-11-30), with the account details removed.
const init = {
  models: [
    { value: "default", displayName: "Default (recommended)", description: "x" },
    { value: "opus", displayName: "Opus 5.5", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
    { value: "claude-sonnet-4-6", displayName: "Sonnet 4.6" },
  ],
  agents: [{ name: "Explore" }, { name: "Plan" }, { name: "general-purpose" }],
  account: { email: "someone@example.com", organization: "Some Org", subscriptionType: "pro", apiProvider: "firstParty" },
};
const usage = {
  subscription_type: "pro",
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 14, resets_at: "2026-11-30T18:49:59+00:00", limit_dollars: null },
    seven_day: { utilization: 55, resets_at: "2026-12-02T13:59:59+00:00" },
    seven_day_opus: null,
    model_scoped: [{ display_name: "Fable", utilization: 3.5, resets_at: "2026-12-02T13:59:59+00:00" }],
  },
};

const status = (over: Partial<EngineStatus> = {}): EngineStatus => ({
  id: "claude", name: "Claude Code", installed: true, path: "/opt/homebrew/bin/claude", version: "2.1.326 (Claude Code)",
  auth: "signed-in", method: "claude.ai", plan: "pro", verified: true, ...over,
});

function deps(control: ControlRunner, over: Partial<InsightDeps> = {}): InsightDeps & { calls: Parameters<ControlRunner>[] } {
  const calls: Parameters<ControlRunner>[] = [];
  return {
    env: { PATH: "/usr/bin", HOME: "/Users/u", USER: "u", ANTHROPIC_API_KEY: "sk-secret" },
    home: "/Users/u", isExecutable: () => true, exec: async () => null,
    control: async (...a) => { calls.push(a); return control(...a); },
    probeDir: "/tmp/belay-test-probe", now: () => new Date("2026-11-30T12:00:00Z"),
    calls, ...over,
  } as InsightDeps & { calls: Parameters<ControlRunner>[] };
}

describe("claude usage", () => {
  test("windows carry percent and reset time, with Belay's own labels", () => {
    const u = parseClaudeUsage(usage);
    expect(u.state).toBe("ok");
    expect(u.windows.map((w) => [w.label, w.percent])).toEqual([["5-hour", 14], ["Weekly", 55], ["Weekly · Fable", 3.5]]);
    expect(u.windows[0]!.resetsAt).toBe("2026-11-30T18:49:59+00:00");
  });
  test("a per-token sign-in has no plan limits and says so", () => {
    const u = parseClaudeUsage({ rate_limits_available: false, rate_limits: null });
    expect(u.state).toBe("not-reported");
    expect(u.note).toContain("per token");
  });
  test("out-of-range and odd values are clamped or dropped, never trusted", () => {
    const u = parseClaudeUsage({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 140, resets_at: 5 }, seven_day: { utilization: "x" } } });
    expect(u.windows[0]).toMatchObject({ percent: 100, resetsAt: null });
    expect(u.windows[1]!.percent).toBeNull();
  });
  test("an empty answer is not-reported, not a crash", () => {
    expect(parseClaudeUsage({ rate_limits_available: true, rate_limits: {} }).state).toBe("not-reported");
    expect(parseClaudeUsage(undefined).state).toBe("not-reported");
  });
});

describe("claude models and agents", () => {
  test("models keep id, name and effort levels", () => {
    const m = parseClaudeModels(init);
    expect(m.map((x) => x.id)).toEqual(["default", "opus", "claude-sonnet-4-6"]);
    expect(m[1]!.efforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(m[2]!.name).toBe("Sonnet 4.6");
  });
  test("agent names only", () => {
    expect(parseClaudeAgents(init)).toEqual(["Explore", "Plan", "general-purpose"]);
    expect(parseClaudeAgents({})).toEqual([]);
  });
});

describe("opencode", () => {
  test("providers are names only, from the first column", () => {
    expect(parseOpenCodeProviders("OpenCode  Personal                    stored\n")).toEqual(["OpenCode"]);
    expect(parseOpenCodeProviders("\x1b[1mOpenCode\x1b[0m  Personal  stored\nAnthropic  Work  env\n\n")).toEqual(["OpenCode", "Anthropic"]);
    expect(parseOpenCodeProviders("")).toEqual([]);
  });
  test("models split into provider and name, junk lines are ignored", () => {
    const m = parseOpenCodeModels("opencode/big-pickle\nanthropic/claude-opus-5-5\nnot a model\n\nopencode/big-pickle\n");
    expect(m).toEqual([
      { id: "opencode/big-pickle", name: "big-pickle", provider: "opencode", efforts: [] },
      { id: "anthropic/claude-opus-5-5", name: "claude-opus-5-5", provider: "anthropic", efforts: [] },
    ]);
  });
});

describe("insightFor", () => {
  test("claude: asks the CLI passively, in an empty folder, with API keys removed", async () => {
    const d = deps(async () => new Map<string, unknown>([["init", init], ["usage", usage]]));
    const i = await insightFor(status(), d);
    const [cmd, reqs, opts] = d.calls[0]!;
    expect(cmd.slice(1)).toEqual(CLAUDE_PROBE_ARGS);
    expect(cmd).toContain("--strict-mcp-config");
    expect(cmd.join(" ")).toContain("disableAllHooks");
    expect(reqs.map((r) => (r.body as { subtype: string }).subtype)).toEqual(["initialize", "get_usage"]);
    expect(opts.cwd).toBe("/tmp/belay-test-probe");
    expect(opts.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(i.usage.state).toBe("ok");
    expect(i.models.items.length).toBe(3);
    expect(i.modes.map((m) => m.id)).toContain("plan");
    expect(i.fetchedAt).toBe("2026-11-30T12:00:00.000Z");
  });
  test("claude: the result is valid protocol and never carries the email or org", async () => {
    const i = await insightFor(status(), deps(async () => new Map<string, unknown>([["init", init], ["usage", usage]])));
    expect(EngineInsight.safeParse(i).success).toBe(true);
    const text = JSON.stringify(i);
    expect(text).not.toContain("someone@example.com");
    expect(text).not.toContain("Some Org");
  });
  test("claude signed out: no process is started", async () => {
    const d = deps(async () => null);
    const i = await insightFor(status({ auth: "signed-out" }), d);
    expect(d.calls.length).toBe(0);
    expect(i.usage.state).toBe("not-reported");
  });
  test("not installed: nothing is started and the notes say so", async () => {
    const d = deps(async () => null);
    const i = await insightFor(status({ installed: false, path: null, version: null, auth: "unknown" }), d);
    expect(d.calls.length).toBe(0);
    expect(i.usage.note).toBe("Not installed.");
    expect(i.models.note).toBe("Not installed.");
  });
  test("claude that does not answer is `failed`, with a retry hint", async () => {
    const i = await insightFor(status(), deps(async () => null));
    expect(i.usage.state).toBe("failed");
    expect(i.models.state).toBe("failed");
    expect(i.usage.note).toContain("Refresh");
  });
  test("claude that answers only the first question still shows its models", async () => {
    const i = await insightFor(status(), deps(async () => new Map<string, unknown>([["init", init]])));
    expect(i.models.state).toBe("ok");
    expect(i.usage.state).toBe("failed");
  });
  test("opencode: providers and models come from its own commands", async () => {
    const d = deps(async () => null, {
      exec: async (cmd) => cmd[1] === "auth" ? { code: 0, stdout: "OpenCode  Personal  stored\n", stderr: "" }
        : { code: 0, stdout: "opencode/big-pickle\nopencode/gpt-5.5\n", stderr: "" },
    });
    const i = await insightFor(status({ id: "opencode", name: "OpenCode", path: "/opt/homebrew/bin/opencode", plan: null }), d);
    expect(i.providers).toEqual(["OpenCode"]);
    expect(i.models.items.map((m) => m.id)).toEqual(["opencode/big-pickle", "opencode/gpt-5.5"]);
    expect(i.usage.state).toBe("not-reported");
    expect(d.calls.length).toBe(0);
  });
  test("an agent that cannot be asked says not-reported instead of guessing", async () => {
    const i = await insightFor(status({ id: "amp", name: "Amp", path: "/usr/local/bin/amp" }), deps(async () => null));
    expect(i.usage.state).toBe("not-reported");
    expect(i.models.state).toBe("not-reported");
    expect(i.models.note).toContain("no ACP mode");
    expect(i.modes.every((m) => !m.verified)).toBe(true);
  });
  test("an ACP agent lists its own models and modes; usage stays not-reported with a reason", async () => {
    const calls: string[][] = [];
    const d = deps(async () => null, { acpProbe: async (cmd) => { calls.push(cmd); return { models: [{ id: "auto", name: "Auto" }, { id: "sonnet", name: "Sonnet" }], modes: [{ id: "agent", name: "Agent" }, { id: "plan", name: "Plan" }] }; } });
    const i = await insightFor(status({ id: "cursor", name: "Cursor", path: "/usr/local/bin/cursor-agent", auth: "unknown" }), d);
    expect(calls).toEqual([["/usr/local/bin/cursor-agent", "acp"]]);
    expect(i.models.items.map((m) => m.id)).toEqual(["auto", "sonnet"]);
    expect(i.modes.map((m) => [m.id, m.verified])).toEqual([["agent", true], ["plan", true]]);
    expect(i.usage.state).toBe("not-reported");
    expect(i.usage.note).toContain("Cursor");
  });
  test("an ACP agent that does not answer is failed with a plain sentence, and keeps the documented modes", async () => {
    const i = await insightFor(status({ id: "gemini", name: "Gemini CLI", path: "/usr/local/bin/gemini", auth: "unknown" }), deps(async () => null, { acpProbe: async () => null }));
    expect(i.models.state).toBe("failed");
    expect(i.models.note).toContain("Gemini CLI did not answer over ACP");
    expect(i.modes.map((m) => m.id)).toEqual(["default", "auto_edit", "plan"]);
  });
  test("a signed-out ACP agent is not started", async () => {
    let started = false;
    const i = await insightFor(status({ id: "grok", name: "Grok Build", path: "/usr/local/bin/grok", auth: "signed-out" }), deps(async () => null, { acpProbe: async () => { started = true; return null; } }));
    expect(started).toBe(false);
    expect(i.models.state).toBe("not-reported");
  });
});

describe("codex usage", () => {
  test("primary and secondary windows get plain labels; odd values are clamped or dropped", () => {
    const u = parseCodexUsage({ rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1796000000 }, secondary: { usedPercent: 120, windowDurationMins: 10080, resetsAt: "x" } } });
    expect(u.state).toBe("ok");
    expect(u.windows.map((w) => [w.label, w.percent])).toEqual([["5-hour", 40], ["Weekly", 100]]);
    expect(u.windows[0]!.resetsAt).toBe(new Date(1796000000 * 1000).toISOString());
    expect(u.windows[1]!.resetsAt).toBeNull();
  });
  test("no windows is not-reported, and the insight asks Codex through the injected reader", async () => {
    expect(parseCodexUsage({ rateLimits: {} }).state).toBe("not-reported");
    const i = await insightFor(status({ id: "codex", name: "Codex", path: "/opt/bin/codex" }), deps(async () => null, {
      codexModels: async () => [], codexUsage: async (cmd) => (cmd[1] === "app-server" ? { rateLimits: { primary: { usedPercent: 7, windowDurationMins: 300 } } } : null),
    }));
    expect(i.usage.windows[0]).toMatchObject({ label: "5-hour", percent: 7 });
  });
});

describe("modes", () => {
  test("every agent has modes with unique ids, and Claude's are all verified", () => {
    for (const [id, list] of Object.entries(MODES)) {
      expect(list.length).toBeGreaterThan(0);
      expect(new Set(list.map((m) => m.id)).size).toBe(list.length);
      expect(id).toBeTruthy();
    }
    expect(MODES.claude.every((m) => m.verified)).toBe(true);
    expect(MODES.claude.map((m) => m.id)).toEqual(["manual", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"]);
  });
});

describe("the Deps type stays the same shape", () => {
  test("InsightDeps extends Deps", () => {
    const d: Deps = deps(async () => null);
    expect(d.home).toBe("/Users/u");
  });
});
