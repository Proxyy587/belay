import { describe, expect, test } from "bun:test";
import type { AgentEvent, ProviderSetup } from "@belay/protocol";
import type { Adapter, Sink } from "../agents/process";
import { cheapestModel, runTest, type TestDeps } from "./testcall";

const setup = (id: string, state: ProviderSetup["state"] = "ready", kind: ProviderSetup["kind"] = "cli"): ProviderSetup =>
  ({ id, kind, name: id, state, version: null, path: "/bin/" + id, install: null, signin: null, detail: null });

/** An adapter that plays back events when it is prompted. */
const fake = (events: AgentEvent[], seen: { text?: string; model?: string; spawned?: boolean } = {}) => (s: ProviderSetup, model: string | null, sink: Sink): Adapter => {
  seen.spawned = true;
  return {
    sessionId: () => null,
    async prompt(text, opts) { seen.text = text; seen.model = opts.model ?? model ?? undefined; for (const e of events) sink(e); },
    cancel() {}, resolveApproval: () => false, close() {},
  };
};
const deps = (over: Partial<TestDeps> = {}): TestDeps => ({
  setup: async () => [setup("claude"), setup("codex", "not-installed")],
  models: async () => [],
  adapter: fake([{ kind: "text", text: "OK" }, { kind: "done", reason: "end", message: null }]),
  ...over,
});

describe("cheapest model", () => {
  test("Claude: the haiku alias", () => expect(cheapestModel(setup("claude"), ["claude-opus", "claude-haiku"])).toBe("haiku"));
  test("others: a small-looking name wins, else the first listed, else none", () => {
    expect(cheapestModel(setup("codex"), ["gpt-5", "gpt-5-mini", "gpt-5-nano"])).toBe("gpt-5-mini");
    expect(cheapestModel(setup("p-x", "ready", "api-key"), ["llama3:70b", "qwen2.5:7b"])).toBe("qwen2.5:7b");
    expect(cheapestModel(setup("p-x", "ready", "api-key"), ["a", "b"])).toBe("a");
    expect(cheapestModel(setup("opencode"), [])).toBeNull();
  });
});

describe("test call", () => {
  test("ok: one tiny prompt, the cheap model, a plain message", async () => {
    const seen: { text?: string; model?: string } = {};
    const r = await runTest("claude", deps({ adapter: fake([{ kind: "text", text: "OK" }, { kind: "done", reason: "end", message: null }], seen) }));
    expect(r).toMatchObject({ id: "claude", ok: true, errorKind: null, model: "haiku" });
    expect(r.message).toContain("claude");
    expect(seen.text!.length).toBeLessThan(80);
    expect(seen.model).toBe("haiku");
  });
  test("signed out: errorKind login with the plain sentence", async () => {
    const r = await runTest("claude", deps({ adapter: fake([{ kind: "done", reason: "error", message: "Not logged in · Please run /login" }]) }));
    expect(r).toMatchObject({ ok: false, errorKind: "login" });
    expect(r.message).toMatch(/not signed in/i);
  });
  test("usage limit is told apart from login", async () => {
    const r = await runTest("claude", deps({ adapter: fake([{ kind: "done", reason: "error", message: "You've hit your usage limit" }]) }));
    expect(r.errorKind).toBe("usage-limit");
  });
  test("not installed: not-started, and nothing is spawned", async () => {
    const seen: { spawned?: boolean } = {};
    const r = await runTest("codex", deps({ adapter: fake([], seen) }));
    expect(r).toMatchObject({ ok: false, errorKind: "not-started" });
    expect(seen.spawned).toBeUndefined();
  });
  test("unknown id", async () => {
    expect(await runTest("nope", deps())).toMatchObject({ ok: false, errorKind: "other" });
  });
  test("a hang is cut off at the deadline", async () => {
    const hang = (): Adapter => ({ sessionId: () => null, prompt: () => new Promise(() => {}), cancel() { cancelled = true; }, resolveApproval: () => false, close() {} });
    let cancelled = false;
    const r = await runTest("claude", deps({ adapter: hang, timeoutMs: 30 }));
    expect(r).toMatchObject({ ok: false, errorKind: "other" });
    expect(r.message).toMatch(/too long|did not answer/i);
    expect(cancelled).toBe(true);
  });
  test("an agent that asks permission is stopped, not answered", async () => {
    const r = await runTest("claude", deps({ adapter: fake([{ kind: "approval", id: "a", title: "Run ls", detail: null, options: [] } as never]) }));
    expect(r.ok).toBe(false);
  });
  test("an adapter that throws is reported, never thrown", async () => {
    const r = await runTest("claude", deps({ adapter: () => { throw new Error("boom"); } }));
    expect(r).toMatchObject({ ok: false, errorKind: "not-started" });
  });
});
