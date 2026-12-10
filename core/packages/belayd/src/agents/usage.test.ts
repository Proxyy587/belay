import { describe, expect, test } from "bun:test";
import type { Run } from "@belay/protocol";
import { aggregate, type ModelUse } from "./usage";

const NOW = new Date("2026-12-10T12:00:00");
const day = (n: number, h = 10) => { const d = new Date(NOW); d.setDate(d.getDate() - n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
type Rec = { id: string; thread?: string; title?: string; project?: string; engine?: string; startedAt?: string; models: ModelUse[] };
const INFO: Record<string, { title: string; project: string }> = { "ws-aaaaaa": { title: "Fix login", project: "app" }, "ws-bbbbbb": { title: "Docs", project: "site" } };
/** A run as the inspector records it, with usage when the agent reported any. */
const run = (o: Partial<Rec> & { id: string }): Run => {
  const models = o.models ?? [{ model: "claude-opus", inputTokens: 100, outputTokens: 50, cacheReadTokens: 1000, cacheWriteTokens: 10, costUsd: 0.5 }];
  const sum = (k: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens") => models.reduce((a, m) => a + m[k], 0);
  const costs = models.filter((m) => m.costUsd !== null);
  return {
    id: `run-${o.id.padEnd(6, "x")}`, thread: o.thread ?? "ws-aaaaaa", engine: o.engine ?? "claude", model: models[0]?.model ?? null, prompt: "p", startedAt: o.startedAt ?? day(0), endedAt: o.startedAt ?? day(0),
    outcome: "done", message: null, cost: null, words: 0, steps: [],
    ...(models.length ? { usage: { inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), cacheReadTokens: sum("cacheReadTokens"), cacheWriteTokens: sum("cacheWriteTokens"), costUsd: costs.length ? costs.reduce((a, m) => a + m.costUsd!, 0) : null, models: models.length > 1 ? models.map((m) => ({ ...m, model: m.model! })) : [] } } : {}),
  } as Run;
};
const info = (t: string) => INFO[t] ?? { title: t, project: "" };

describe("aggregate", () => {
  const runs = [
    run({ id: "1" }),
    run({ id: "2", startedAt: day(3), thread: "ws-bbbbbb",
      models: [{ model: "claude-opus", inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.25 }, { model: "claude-haiku", inputTokens: 4, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.01 }] }),
    run({ id: "3", engine: "codex", startedAt: day(10), models: [{ model: "gpt", inputTokens: 7, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 0, costUsd: null }] }),
    run({ id: "old", startedAt: day(100) }),
    run({ id: "none", engine: "opencode", startedAt: day(1), models: [] }),
  ];
  const r = aggregate(runs, 90, NOW, info);

  test("leaves out runs older than the window", () => { expect(r.totals.runs).toBe(4); });
  test("totals equal the sum of the agents' own numbers", () => {
    expect(r.totals.inputTokens).toBe(100 + 10 + 4 + 7);
    expect(r.totals.outputTokens).toBe(50 + 5 + 2 + 3);
    expect(r.totals.cacheReadTokens).toBe(1000 + 2);
    expect(r.totals.costUsd).toBeCloseTo(0.5 + 0.25 + 0.01, 10);
  });
  test("missing costs are counted, never made up", () => {
    expect(r.totals.costUnreported).toBe(2); // codex (no cost) and the run that reported nothing
  });
  test("per model, per workspace and per day each add up to the totals", () => {
    for (const rows of [r.byModel, r.byWorkspace, r.byDay]) {
      expect(rows.reduce((a, x) => a + x.inputTokens, 0)).toBe(r.totals.inputTokens);
      expect(rows.reduce((a, x) => a + x.outputTokens, 0)).toBe(r.totals.outputTokens);
      expect(rows.reduce((a, x) => a + (x.costUsd ?? 0), 0)).toBeCloseTo(r.totals.costUsd ?? 0, 10);
    }
  });
  test("models are split per model and sorted by cost", () => {
    expect(r.byModel[0]!.model).toBe("claude-opus");
    expect(r.byModel.find((m) => m.model === "claude-haiku")!.runs).toBe(1);
    expect(r.byModel.find((m) => m.model === "gpt")!.costUsd).toBeNull();
  });
  test("one row per day in the window, oldest first", () => {
    expect(r.byDay.length).toBe(90);
    expect(r.byDay.at(-1)!.day).toBe("2026-12-10");
    expect(r.byDay.at(-1)!.runs).toBe(1);
    expect(r.byDay.at(-4)!.day).toBe("2026-12-07");
  });
  test("workspaces keep the title and project they had", () => {
    expect(r.byWorkspace.map((w) => w.title).sort()).toEqual(["Docs", "Fix login"]);
  });
  test("a shorter window drops older days", () => {
    expect(aggregate(runs, 7, NOW, info).totals.runs).toBe(3);
    expect(aggregate(runs, 7, NOW, info).byDay.length).toBe(7);
  });
  test("nothing recorded: zeros and a null cost", () => {
    const e = aggregate([], 30, NOW);
    expect(e.totals.runs).toBe(0);
    expect(e.totals.costUsd).toBeNull();
  });
});

