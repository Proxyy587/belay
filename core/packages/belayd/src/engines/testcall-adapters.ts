// Builds the real adapter a test call talks to: the same Claude, Codex, ACP and API-key adapters the chat uses, started in an empty
// folder, with subscription env (API keys removed), in plan mode where the agent has one, and with no Belay tools or connectors.
import { mkdirSync } from "node:fs";
import type { ProviderSetup } from "@belay/protocol";
import { AcpAdapter } from "../agents/acp";
import { ClaudeAdapter } from "../agents/claude";
import { CodexAdapter } from "../agents/codex";
import type { CustomAgents } from "../agents/custom";
import { OpenAiAdapter } from "../agents/openai";
import { realSpawn, type Adapter, type Sink, type Spawn } from "../agents/process";
import type { Providers } from "../providers/providers";
import { acpArgs } from "./catalog";
import { childPath, subscriptionEnv } from "./detect";

export interface TestAdapterCtx {
  env: Record<string, string | undefined>;
  home: string;
  spawn?: Spawn;
  /** An empty folder to run in. */
  dir: string;
  providers: Providers;
  custom: CustomAgents;
}

export function testAdapterFor(c: TestAdapterCtx) {
  return (s: ProviderSetup, model: string | null, sink: Sink): Adapter | null => {
    mkdirSync(c.dir, { recursive: true, mode: 0o700 });
    const spawn = c.spawn ?? realSpawn;
    if (s.kind === "api-key") {
      const p = c.providers.get(s.id);
      const m = model ?? p?.models[0];
      return p && m ? new OpenAiAdapter({ engine: s.id, baseUrl: p.baseUrl, apiKey: c.providers.keyOf(p.id), model: m, cwd: c.dir, sink, maxSteps: 1 }) : null;
    }
    if (s.kind === "acp-custom") {
      const a = c.custom.get(s.id);
      return a ? new AcpAdapter({ engine: s.id, command: a.command, cwd: c.dir, env: c.custom.env(a.command), spawn, sink }) : null;
    }
    if (!s.path) return null;
    const env = { ...subscriptionEnv(c.env), PATH: childPath(s.path, c.env, c.home) };
    if (s.id === "claude") return new ClaudeAdapter({ command: s.path, cwd: c.dir, env, spawn, sink, mode: "plan", model: model ?? undefined });
    if (s.id === "codex") return new CodexAdapter({ command: [s.path, "app-server"], cwd: c.dir, env, spawn, sink, model: model ?? undefined });
    const args = acpArgs(s.id);
    return args ? new AcpAdapter({ engine: s.id, command: [s.path, ...args], cwd: c.dir, env, spawn, sink }) : null;
  };
}
