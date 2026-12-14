import { describe, expect, test } from "bun:test";
import type { AgentEvent, ProviderSetup } from "@belay/protocol";
import type { Adapter, Sink } from "../agents/process";
import type { TestDeps } from "../engines/testcall";
import type { Cand } from "./autoroute";
import { modelRouter, parseChoice } from "./model-route";

const setup = (id: string, state: ProviderSetup["state"], kind: ProviderSetup["kind"] = "cli"): ProviderSetup => ({ id, kind, name: id, state, version: null, path: null, install: null, signin: null, detail: null });
const cands: Cand[] = [{ buddy: "scout", name: "scout", job: "research", description: "", autonomy: "ask" }, { buddy: "sprout", name: "sprout", job: "code", description: "", autonomy: "ask" }];
const deps = (providers: ProviderSetup[], events: AgentEvent[], seen: { model?: string; prompt?: string; ids: string[] } = { ids: [] }): TestDeps => ({
  setup: async () => providers, models: async () => ["big-model", "tiny-mini"],
  adapter: (s: ProviderSetup, model: string | null, sink: Sink): Adapter => { seen.ids.push(s.id); return { sessionId: () => null, async prompt(t, o) { seen.prompt = t; seen.model = o.model ?? model ?? undefined; for (const e of events) sink(e); }, cancel() {}, resolveApproval: () => false, close() {} }; },
});

describe("parseChoice", () => {
  test("reads JSON even with chatter around it", () => expect(parseChoice('Sure! {"buddy":"scout","reason":"it researches"} done')).toEqual({ buddy: "scout", reason: "it researches" }));
  test("garbage is null", () => { expect(parseChoice("scout")).toBeNull(); expect(parseChoice('{"reason":"x"}')).toBeNull(); });
});

describe("modelRouter", () => {
  test("asks the cheapest model of the first Ready provider; the prompt lists the buddies", async () => {
    const seen: any = { ids: [] };
    const ask = modelRouter(deps([setup("codex", "needs-signin"), setup("p-local", "ready", "api-key")], [{ kind: "text", text: '{"buddy":"sprout","reason":"code work"}' }, { kind: "done", reason: "end", message: null }], seen));
    expect(await ask("fix the bug", cands)).toEqual({ buddy: "sprout", reason: "code work" });
    expect(seen.ids).toEqual(["p-local"]);
    expect(seen.model).toBe("tiny-mini");
    expect(seen.prompt).toContain("scout");
    expect(seen.prompt).toContain("fix the bug");
  });
  test("no Ready provider: null, nothing is started", async () => {
    const seen: any = { ids: [] };
    expect(await modelRouter(deps([setup("claude", "needs-signin")], [], seen))("x", cands)).toBeNull();
    expect(seen.ids).toEqual([]);
  });
  test("an error, an approval request or a timeout is null", async () => {
    expect(await modelRouter(deps([setup("claude", "ready")], [{ kind: "done", reason: "error", message: "limit" }]))("x", cands)).toBeNull();
    expect(await modelRouter(deps([setup("claude", "ready")], []), 20)("x", cands)).toBeNull();
  });
});
