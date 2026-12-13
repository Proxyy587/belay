import { describe, expect, test } from "bun:test";
import type { EngineRow, EngineStatus } from "@belay/protocol";
import { ProviderSetup } from "@belay/protocol";
import { ENGINES } from "./catalog";
import { connectPlan } from "./connect";
import { buildSetup, type SetupDeps } from "./setup";

const status = (id: string, over: Partial<EngineStatus> = {}): EngineStatus => {
  const d = ENGINES.find((e) => e.id === id)!;
  return { id: d.id, name: d.name, installed: false, path: null, version: null, auth: "unknown", method: null, plan: null, verified: d.verified, ...over };
};
const row = (s: EngineStatus): EngineRow => ({ status: s, step: connectPlan(s) });

/** Every engine missing, except what a test overrides. */
const engines = (over: Record<string, Partial<EngineStatus>> = {}) => async () => ENGINES.map((e) => row(status(e.id, over[e.id])));
const deps = (over: Partial<SetupDeps> = {}): SetupDeps => ({ engines: engines(), custom: () => [], providers: () => [], resolveCommand: () => null, probe: async () => ({ ok: false, why: "nothing answered at that address. Is the server running?" }), ...over });
const by = (list: ProviderSetup[], id: string) => list.find((p) => p.id === id)!;

describe("CLI providers", () => {
  test("signed in is ready, with version and no commands to run", async () => {
    const l = await buildSetup(deps({ engines: engines({ claude: { installed: true, path: "/bin/claude", version: "2.1.311", auth: "signed-in", method: "claude.ai", plan: "pro" } }) }));
    expect(by(l, "claude")).toMatchObject({ kind: "cli", state: "ready", version: "2.1.311", install: null, signin: null });
    expect(by(l, "claude").detail).toContain("claude.ai");
  });
  test("signed out needs sign-in and shows the vendor's exact command", async () => {
    const l = await buildSetup(deps({ engines: engines({ claude: { installed: true, path: "/bin/claude", auth: "signed-out" } }) }));
    expect(by(l, "claude")).toMatchObject({ state: "needs-signin", signin: { command: "/bin/claude auth login" }, install: null });
  });
  test("not installed shows the install command and link; Codex missing is the user's case", async () => {
    const c = by(await buildSetup(deps()), "codex");
    expect(c).toMatchObject({ state: "not-installed", path: null, version: null, signin: null });
    expect(c.install).toEqual({ command: "npm install -g @openai/codex", url: "https://developers.openai.com/codex" });
  });
  test("a CLI whose status command gave nothing readable is an error, not an accusation, and still offers the sign-in command", async () => {
    const c = by(await buildSetup(deps({ engines: engines({ codex: { installed: true, path: "/bin/codex", auth: "unknown" } }) })), "codex");
    expect(c.state).toBe("error");
    expect(c.detail).toMatch(/couldn't|could not/i);
    expect(c.signin?.command).toBe("/bin/codex login");
  });
  test("a CLI with no status command is ready when installed, and says a test call is the way to know", async () => {
    const c = by(await buildSetup(deps({ engines: engines({ gemini: { installed: true, path: "/bin/gemini", auth: "unknown" } }) })), "gemini");
    expect(c.state).toBe("ready");
    expect(c.detail).toMatch(/test/i);
  });
  test("every row parses against the protocol and every catalog engine is listed once", async () => {
    const l = await buildSetup(deps());
    for (const p of l) expect(() => ProviderSetup.parse(p)).not.toThrow();
    expect(l.filter((p) => p.kind === "cli").map((p) => p.id)).toEqual(ENGINES.map((e) => e.id));
  });
});

describe("agents the person added by command", () => {
  const agent = { id: "my-agent", name: "My agent", command: ["my-agent", "--acp"], resume: false, models: [], modes: [], checkedAt: "2026-12-12T00:00:00Z" };
  test("found on this machine is ready; missing says which command was not found", async () => {
    const ok = by(await buildSetup(deps({ custom: () => [agent as never], resolveCommand: (c) => (c === "my-agent" ? "/x/my-agent" : null) })), "my-agent");
    expect(ok).toMatchObject({ kind: "acp-custom", state: "ready", path: "/x/my-agent" });
    const gone = by(await buildSetup(deps({ custom: () => [agent as never] })), "my-agent");
    expect(gone).toMatchObject({ state: "not-installed", install: null });
    expect(gone.detail).toContain("my-agent");
  });
});

describe("API-key and local providers", () => {
  const p = { id: "p-ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", models: ["llama3"], hasKey: false, checkedAt: "x" };
  test("answers: ready. refused key: needs sign-in. nothing there: error", async () => {
    expect(by(await buildSetup(deps({ providers: () => [p], probe: async () => ({ ok: true, value: ["llama3"] }) })), "p-ollama")).toMatchObject({ kind: "api-key", state: "ready", install: null, signin: null });
    const refused = by(await buildSetup(deps({ providers: () => [p], probe: async () => ({ ok: false, why: "the endpoint refused the key" }) })), "p-ollama");
    expect(refused.state).toBe("needs-signin");
    expect(refused.signin).toBeNull(); // no command to run: the key is changed in Settings
    expect(refused.detail).toMatch(/key/i);
    const down = by(await buildSetup(deps({ providers: () => [p] })), "p-ollama");
    expect(down.state).toBe("error");
    expect(down.detail).toContain("Is the server running");
  });
  test("a key is never in the output", async () => {
    const l = await buildSetup(deps({ providers: () => [{ ...p, hasKey: true }], probe: async () => ({ ok: true, value: [] }) }));
    expect(JSON.stringify(l)).not.toMatch(/sk-|apiKey|authorization/i);
  });
});

describe("Belay never installs or signs in", () => {
  test("building the list only asks for status; no install or login command is run", async () => {
    const ran: string[][] = [];
    const { detectEngine, realDeps } = await import("./detect");
    const d = { ...realDeps(), isExecutable: (p: string) => p.endsWith("claude"), exec: async (c: string[]) => { ran.push(c); return { code: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: "" }; } };
    await detectEngine(ENGINES[0]!, d);
    for (const c of ran) expect(c.join(" ")).not.toMatch(/install|login/);
  });
});
