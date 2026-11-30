// What an installed agent can do and how much of its plan is used, read by asking the vendor's own CLI (docs/agent-integration.md §8).
// Belay never opens a credential file (ADR 0004). Claude answers through the CLI's own control protocol; OpenCode through its
// `auth list` and `models` commands. An agent with no verified way to answer says `not-reported`, never a guess.
import { mkdirSync } from "node:fs";
import type { EngineInsight, EngineStatus, ModeOption, ModelOption, Reported, UsageWindow } from "@belay/protocol";
import { subscriptionEnv, searchDirs, type Deps } from "./detect";

/** Sends control requests to a CLI that speaks the stream-json control protocol and returns each answer by request id. */
export type ControlRunner = (
  cmd: string[],
  requests: { id: string; body: object }[],
  opts: { cwd: string; env: Record<string, string | undefined>; timeoutMs: number },
) => Promise<Map<string, unknown> | null>;

export interface InsightDeps extends Deps {
  control: ControlRunner;
  /** A folder with nothing in it, so the probe never loads a project's own settings or CLAUDE.md. */
  probeDir: string;
  now(): Date;
}

// ---- Modes: how each agent can be told to work. `verified` is true only where the id was checked on a real install or its types. ----

/** Checked against `claude --help` (2.1.326) and the Agent SDK types (0.3.332). `manual` is the CLI's name for "ask first". */
const CLAUDE_MODES: ModeOption[] = [
  { id: "manual", name: "Ask first", detail: "Asks before commands and edits. The safe default.", flag: "--permission-mode manual", verified: true },
  { id: "acceptEdits", name: "Auto-accept edits", detail: "Edits files without asking; other actions still ask.", flag: "--permission-mode acceptEdits", verified: true },
  { id: "plan", name: "Plan", detail: "Reads and thinks, writes a plan, changes nothing until you approve it.", flag: "--permission-mode plan", verified: true },
  { id: "auto", name: "Auto review", detail: "Claude's own review approves routine actions and asks about risky ones.", flag: "--permission-mode auto", verified: true },
  { id: "dontAsk", name: "Don't ask", detail: "Never asks: anything not already allowed is refused.", flag: "--permission-mode dontAsk", verified: true },
  { id: "bypassPermissions", name: "Full access", detail: "Runs everything without asking. Belay asks you to confirm first.", flag: "--permission-mode bypassPermissions", verified: true },
];

/** From T3 Code's mapping (MIT source, read 2026-11-30). UNVERIFIED: Codex is not installed on the dev Mac. */
const CODEX_MODES: ModeOption[] = [
  { id: "untrusted", name: "Ask first", detail: "Asks before commands; read-only sandbox.", flag: "--ask-for-approval untrusted", verified: false },
  { id: "on-request", name: "Auto-accept edits", detail: "Writes inside the workspace; asks for the rest.", flag: "--ask-for-approval on-request", verified: false },
  { id: "plan", name: "Plan", detail: "Plans first and waits for your go-ahead.", flag: null, verified: false },
  { id: "full", name: "Full access", detail: "No approvals, no sandbox. Belay asks you to confirm first.", flag: "--dangerously-bypass-approvals-and-sandbox", verified: false },
];

/** UNVERIFIED: Cursor's CLI modes are taken from its public docs, not run here. */
const CURSOR_MODES: ModeOption[] = [
  { id: "agent", name: "Agent", detail: "Edits and runs commands, asking first.", flag: null, verified: false },
  { id: "plan", name: "Plan", detail: "Plans and asks questions, changes nothing.", flag: "--mode plan", verified: false },
  { id: "ask", name: "Ask", detail: "Answers questions about the code, read-only.", flag: "--mode ask", verified: false },
];

/** OpenCode's two primary agents are `build` and `plan` (its docs). UNVERIFIED: this CLI has no command that lists them. */
const OPENCODE_MODES: ModeOption[] = [
  { id: "build", name: "Build", detail: "Edits and runs commands, asking first.", flag: null, verified: false },
  { id: "plan", name: "Plan", detail: "Plans without changing files.", flag: null, verified: false },
  { id: "auto", name: "Auto-approve", detail: "Approves anything not explicitly denied.", flag: "--auto", verified: true },
];

const ANTIGRAVITY_MODES: ModeOption[] = [
  { id: "ask", name: "Ask first", detail: "Asks before commands and edits.", flag: null, verified: false },
];

export const MODES: Record<EngineStatus["id"], ModeOption[]> = {
  claude: CLAUDE_MODES, codex: CODEX_MODES, cursor: CURSOR_MODES, opencode: OPENCODE_MODES, antigravity: ANTIGRAVITY_MODES,
};

// ---- Claude ----

const FIVE_HOUR = "5-hour";
const claudeWindowLabels: Record<string, string> = {
  five_hour: FIVE_HOUR, seven_day: "Weekly", seven_day_opus: "Weekly · Opus", seven_day_sonnet: "Weekly · Sonnet", seven_day_oauth_apps: "Weekly · apps",
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The usage windows out of a `get_usage` answer. Pure, so the shapes can be tested without Claude. */
export function parseClaudeUsage(resp: unknown): EngineInsight["usage"] {
  const r = rec(resp);
  if (r.rate_limits_available === false || !r.rate_limits) {
    return { state: "not-reported", windows: [], note: "This sign-in is billed per token, so there is no plan limit to show." };
  }
  const limits = rec(r.rate_limits);
  const windows: UsageWindow[] = [];
  for (const id of ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "seven_day_oauth_apps"]) {
    const w = limits[id];
    if (!w) continue;
    const o = rec(w);
    windows.push({ id, label: claudeWindowLabels[id]!, percent: num(o.utilization), resetsAt: str(o.resets_at, 40) });
  }
  if (Array.isArray(limits.model_scoped)) {
    for (const m of limits.model_scoped.slice(0, 8)) {
      const o = rec(m);
      const name = str(o.display_name, 64);
      if (name) windows.push({ id: `model:${name.toLowerCase()}`, label: `Weekly · ${name}`, percent: num(o.utilization), resetsAt: str(o.resets_at, 40) });
    }
  }
  return windows.length ? { state: "ok", windows, note: null } : { state: "not-reported", windows: [], note: "Claude Code reported no limits for this plan." };
}

export function parseClaudeModels(resp: unknown): ModelOption[] {
  const list = rec(resp).models;
  if (!Array.isArray(list)) return [];
  const out: ModelOption[] = [];
  for (const m of list.slice(0, 200)) {
    const o = rec(m);
    const id = str(o.value);
    if (!id) continue;
    const efforts = Array.isArray(o.supportedEffortLevels) ? o.supportedEffortLevels.filter((e): e is string => typeof e === "string" && e.length <= 16).slice(0, 8) : [];
    out.push({ id, name: str(o.displayName) ?? id, provider: null, efforts });
  }
  return out;
}

export function parseClaudeAgents(resp: unknown): string[] {
  const list = rec(resp).agents;
  return Array.isArray(list) ? list.map((a) => str(rec(a).name, 80)).filter((n): n is string => !!n).slice(0, 64) : [];
}

/** Arguments that make `claude` answer control requests without calling a model, running a hook or starting an MCP server. */
export const CLAUDE_PROBE_ARGS = [
  "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
  "--strict-mcp-config", "--settings", JSON.stringify({ disableAllHooks: true }), "--no-session-persistence",
];

async function claudeInsight(s: EngineStatus, deps: InsightDeps): Promise<Pick<EngineInsight, "usage" | "models" | "agents">> {
  const failed = (why: string) => ({
    usage: { state: "failed" as Reported, windows: [], note: why },
    models: { state: "failed" as Reported, items: [], note: why },
    agents: [],
  });
  if (s.auth === "signed-out") {
    const why = "Sign in to Claude Code to see this.";
    return { usage: { state: "not-reported", windows: [], note: why }, models: { state: "not-reported", items: [], note: why }, agents: [] };
  }
  mkdirSync(deps.probeDir, { recursive: true });
  const dir = s.path!.slice(0, s.path!.lastIndexOf("/"));
  const env = { ...subscriptionEnv(deps.env), PATH: [dir, ...searchDirs(deps.env, deps.home)].join(":") };
  const answers = await deps.control(
    [s.path!, ...CLAUDE_PROBE_ARGS],
    [
      { id: "init", body: { subtype: "initialize" } },
      { id: "usage", body: { subtype: "get_usage", skip_behaviors: true } },
    ],
    { cwd: deps.probeDir, env, timeoutMs: 15_000 },
  );
  if (!answers) return failed("Claude Code did not answer. Try Refresh.");
  const init = answers.get("init");
  const usage = answers.get("usage");
  const models = parseClaudeModels(init);
  return {
    usage: usage ? parseClaudeUsage(usage) : { state: "failed", windows: [], note: "Claude Code did not report usage." },
    models: models.length ? { state: "ok", items: models, note: null } : { state: "failed", items: [], note: "Claude Code listed no models." },
    agents: parseClaudeAgents(init),
  };
}

// ---- OpenCode ----

/** Provider names from `opencode auth list` (first column of each line). Names only: the account label and the key never leave. */
export function parseOpenCodeProviders(out: string): string[] {
  const names = out.replace(/\x1b\[[0-9;]*m/g, "").split("\n")
    .map((l) => l.trim().split(/\s{2,}/)[0] ?? "")
    .filter((n) => n && n.length <= 80 && !/^(credentials|environment|no |[┌└│├●○◇─\-])/i.test(n));
  return [...new Set(names)].slice(0, 64);
}

/** `provider/model` lines from `opencode models`. */
export function parseOpenCodeModels(out: string): ModelOption[] {
  const seen = new Set<string>();
  const items: ModelOption[] = [];
  for (const line of out.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const id = line.trim();
    if (!/^[\w.-]+\/\S+$/.test(id) || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    const slash = id.indexOf("/");
    items.push({ id, name: id.slice(slash + 1), provider: id.slice(0, slash), efforts: [] });
    if (items.length >= 400) break;
  }
  return items;
}

async function openCodeInsight(s: EngineStatus, deps: InsightDeps): Promise<Pick<EngineInsight, "models" | "providers">> {
  const dir = s.path!.slice(0, s.path!.lastIndexOf("/"));
  const env = { ...subscriptionEnv(deps.env), PATH: [dir, ...searchDirs(deps.env, deps.home)].join(":") };
  const [auth, models] = await Promise.all([
    deps.exec([s.path!, "auth", "list"], { timeoutMs: 8000, env }),
    deps.exec([s.path!, "models"], { timeoutMs: 15_000, env }),
  ]);
  const items = models && models.code === 0 ? parseOpenCodeModels(models.stdout) : [];
  return {
    providers: auth && auth.code === 0 ? parseOpenCodeProviders(auth.stdout) : [],
    models: items.length ? { state: "ok", items, note: null } : { state: "failed", items: [], note: "OpenCode listed no models. Try Refresh." },
  };
}

// ---- One answer per agent ----

const none = (note: string): { state: Reported; note: string } => ({ state: "not-reported", note });

export async function insightFor(s: EngineStatus, deps: InsightDeps): Promise<EngineInsight> {
  const base: EngineInsight = {
    id: s.id,
    fetchedAt: deps.now().toISOString(),
    usage: { ...none("This agent doesn't report plan limits."), windows: [] },
    models: { ...none("Belay can't list this agent's models yet."), items: [] },
    modes: MODES[s.id],
    agents: [],
    providers: [],
  };
  if (!s.installed || !s.path) {
    return { ...base, usage: { ...none("Not installed."), windows: [] }, models: { ...none("Not installed."), items: [] } };
  }
  if (s.id === "claude") return { ...base, ...(await claudeInsight(s, deps)) };
  if (s.id === "opencode") return { ...base, ...(await openCodeInsight(s, deps)) };
  return base;
}

/** The real runner: spawns the CLI, writes the requests to stdin, collects `control_response` lines, then stops it. */
export const realControl: ControlRunner = async (cmd, requests, { cwd, env, timeoutMs }) => {
  try {
    const proc = Bun.spawn(cmd, { cwd, env: env as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    for (const r of requests) proc.stdin.write(JSON.stringify({ type: "control_request", request_id: r.id, request: r.body }) + "\n");
    proc.stdin.flush();
    const answers = new Map<string, unknown>();
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    const dec = new TextDecoder();
    let buf = "";
    outer: for await (const chunk of proc.stdout) {
      buf += dec.decode(chunk);
      if (buf.length > 4_000_000) break;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let d: { type?: string; response?: { request_id?: string; subtype?: string; response?: unknown } };
        try { d = JSON.parse(line); } catch { continue; }
        if (d.type !== "control_response" || !d.response?.request_id) continue;
        if (d.response.subtype === "success") answers.set(d.response.request_id, d.response.response);
        if (d.response.subtype === "error") answers.set(d.response.request_id, undefined);
        if (answers.size >= requests.length) break outer;
      }
    }
    clearTimeout(timer);
    try { proc.stdin.end(); } catch { /* already closed */ }
    proc.kill();
    for (const [k, v] of answers) if (v === undefined) answers.delete(k);
    return answers.size ? answers : null;
  } catch {
    return null;
  }
};
