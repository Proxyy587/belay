// Protocol v1, engines subset (ADR 0025). Additive within v1.
import { z } from "zod";

export const EngineId = z.enum(["claude", "codex", "cursor", "antigravity", "opencode", "gemini", "copilot", "amp", "grok"]);
export type EngineId = z.infer<typeof EngineId>;

/** `unknown` means Belay has no verified way to tell; it is never a guess. */
export const AuthState = z.enum(["signed-in", "signed-out", "unknown"]);
export type AuthState = z.infer<typeof AuthState>;

export const EngineStatus = z.object({
  id: EngineId,
  name: z.string(),
  installed: z.boolean(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  auth: AuthState,
  /** How the CLI says it is signed in ("claude.ai"), and the plan if it says ("pro"). No emails, no org names. */
  method: z.string().nullable(),
  plan: z.string().nullable(),
  /** False when the status or login command has not been run on a real install. */
  verified: z.boolean(),
});
export type EngineStatus = z.infer<typeof EngineStatus>;

export const ConnectStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready") }),
  /** Shown to the user with a copy button. Belay never runs it. */
  z.object({ kind: z.literal("install"), command: z.string(), url: z.string() }),
  /** The vendor's own sign-in, to run in a visible Terminal window. */
  z.object({ kind: z.literal("signin"), command: z.string(), certain: z.boolean() }),
]);
export type ConnectStep = z.infer<typeof ConnectStep>;

// ---- Insight: what an installed agent can do, and how much of its plan is used (Phase 1 of the agent layer) ----
// Everything here is read by asking the vendor's own CLI (docs/agent-integration.md §8). No emails, no org names, no tokens.

/** One usage window the CLI reports, such as the 5-hour or the weekly limit. */
export const UsageWindow = z.object({
  id: z.string().max(64),
  label: z.string().max(64),
  /** 0 to 100, how much of the window is used. null: the CLI did not say. */
  percent: z.number().min(0).max(100).nullable(),
  /** ISO 8601 time the window resets, if the CLI said. */
  resetsAt: z.string().max(40).nullable(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;

/** `ok`: windows are real. `not-reported`: this agent or sign-in has no limit to show. `failed`: asking the CLI failed. */
export const Reported = z.enum(["ok", "not-reported", "failed"]);
export type Reported = z.infer<typeof Reported>;

export const ModelOption = z.object({
  id: z.string().max(200),
  name: z.string().max(200),
  /** Who serves it, when the agent talks to several (OpenCode: "opencode", "anthropic"). */
  provider: z.string().max(80).nullable(),
  /** Thinking effort levels the model accepts, as the CLI lists them. */
  efforts: z.array(z.string().max(16)).max(8),
});
export type ModelOption = z.infer<typeof ModelOption>;

/** One way the agent can be told to work: ask first, plan only, auto-accept edits, full access. */
export const ModeOption = z.object({
  id: z.string().max(64),
  name: z.string().max(64),
  detail: z.string().max(200),
  /** The flag or setting that selects it, shown so nothing is hidden. */
  flag: z.string().max(80).nullable(),
  /** True once the id was checked against the installed CLI or its published types. */
  verified: z.boolean(),
});
export type ModeOption = z.infer<typeof ModeOption>;

export const EngineInsight = z.object({
  id: EngineId,
  /** ISO 8601 time the CLI was asked. */
  fetchedAt: z.string().max(40),
  usage: z.object({ state: Reported, windows: z.array(UsageWindow).max(16), note: z.string().max(240).nullable() }),
  models: z.object({ state: Reported, items: z.array(ModelOption).max(400), note: z.string().max(240).nullable() }),
  modes: z.array(ModeOption).max(16),
  /** Names of the sub-agents the CLI offers (Claude's Explore, Plan, ...). Names only. */
  agents: z.array(z.string().max(80)).max(64),
  /** Names of the providers the agent is signed in to (OpenCode). Names only, never keys. */
  providers: z.array(z.string().max(80)).max(64),
});
export type EngineInsight = z.infer<typeof EngineInsight>;
