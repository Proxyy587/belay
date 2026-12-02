// One agent session per workspace. The manager owns sessions, enforces the rules (one turn at a time per workspace, a cap on how many
// run at once, the engine must be installed and signed in), and turns an adapter's events into `agent.event` pushes. Approvals are
// settled only by `approve` (the user) or `stop` (which refuses them): nothing is ever allowed on a timer (ADR 0005).
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, AgentId, Effort, EngineId, EngineStatus } from "@belay/protocol";
import { AcpAdapter } from "./acp";
import { ClaudeAdapter } from "./claude";
import type { CustomAgents } from "./custom";
import type { Accounts } from "../accounts/accounts";
import { Transcripts } from "./transcript";
import type { Adapter, Sink, Spawn } from "./process";
import { realSpawn } from "./process";
import { searchDirs, subscriptionEnv } from "../engines/detect";
import { acpMcpServers, claudeMcpConfig, type McpServerSpec } from "../connectors/connectors";

export interface ManagerDeps {
  /** The thread's folder: a workspace's, or a buddy's own for a chat with the buddy; null when it does not exist or is archived. */
  workspacePath(id: string): string | null;
  /** The engine as detected right now. */
  engine(id: EngineId): Promise<EngineStatus>;
  /** The agents the user added by command. */
  custom?: CustomAgents;
  /** The logins of each agent (CLAUDE_CONFIG_DIR, CODEX_HOME). */
  accounts?: Accounts;
  /** Where each conversation's words are kept, so they survive a restart. */
  transcriptFile?: string;
  push(workspaceId: string, event: AgentEvent): void;
  env: Record<string, string | undefined>;
  home: string;
  spawn?: Spawn;
  /** Where session ids are kept so a later run resumes the conversation. */
  stateFile?: string;
  /** How many turns may run at once (workspace-plan: default 6, to protect plan rate limits). */
  maxRunning?: number;
  /** The MCP servers a thread's agent is given: Belay's own and the connectors switched on for its buddy. Null: none. */
  mcp?(thread: string): { own: { command: string[]; env: Record<string, string> } | null; servers: McpServerSpec[] } | null;
  /** Standing context for a thread (the buddy's notes). Put before the message when it is new or has changed. */
  context?(thread: string): string | null;
}

/** Modes that skip every question. A connector is outward by default, so it is never offered in them. */
const NO_ASK_MODES = new Set(["bypassPermissions", "full", "yolo"]);

interface Session { engine: AgentId; account: string | null; adapter: Adapter; running: boolean; cwd: string; mcpKey: string; ctx: string | null }
export type SendResult = { ok: true } | { ok: false; why: string };

/** Engines that speak ACP through a subcommand, and the subcommand. Verified: opencode. The others are UNVERIFIED and not offered yet. */
const ACP_ARGS: Partial<Record<EngineId, string[]>> = { opencode: ["acp"] };

export class AgentManager {
  private sessions = new Map<string, Session>();
  private saved: Record<string, { engine: AgentId; sessionId: string; account?: string | null }> = {};
  readonly transcripts: Transcripts;
  private spawn: Spawn;
  private max: number;

  constructor(private d: ManagerDeps) {
    this.spawn = d.spawn ?? realSpawn;
    this.max = d.maxRunning ?? 6;
    this.transcripts = new Transcripts(d.transcriptFile);
    if (d.stateFile && existsSync(d.stateFile)) {
      try { this.saved = JSON.parse(readFileSync(d.stateFile, "utf8")); } catch { this.saved = {}; }
    }
  }

  /** Change how many turns may run at once. Turns already running are never cut short. */
  setMax(n: number) { this.max = Math.max(1, Math.min(16, Math.floor(n))); }
  limit(): number { return this.max; }

  running(): number { return [...this.sessions.values()].filter((s) => s.running).length; }

  private persist(ws: string, engine: AgentId, sessionId: string | null, account: string | null = null) {
    if (!this.d.stateFile || !sessionId) return;
    this.saved[ws] = { engine, sessionId, account };
    try {
      mkdirSync(dirname(this.d.stateFile), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.stateFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.saved), { mode: 0o600 });
      renameSync(tmp, this.d.stateFile);
    } catch { /* a lost session id only costs the resume */ }
  }

  async send(req: { workspaceId: string; engine: AgentId; text: string; model?: string; mode?: string; effort?: Effort; account?: string }): Promise<SendResult> {
    const ws = req.workspaceId;
    const cwd = this.d.workspacePath(ws);
    if (!cwd || !existsSync(cwd)) return { ok: false, why: "that workspace is gone or archived" };
    let s = this.sessions.get(ws);
    if (s?.running) return { ok: false, why: "it is still working on the last message: stop it or wait" };
    if (this.running() >= this.max) return { ok: false, why: `${this.max} agents are already working: wait for one to finish` };

    const custom = req.engine.startsWith("x-") ? this.d.custom?.get(req.engine) : undefined;
    if (req.engine.startsWith("x-") && !custom) return { ok: false, why: "that agent was removed: pick another" };
    const status = custom ? undefined : await this.d.engine(req.engine as EngineId);
    if (status) {
      if (!status.installed || !status.path) return { ok: false, why: `${status.name} is not installed` };
      if (status.auth === "signed-out") return { ok: false, why: `${status.name} is not signed in: sign in from Settings, Agents` };
      if (req.engine !== "claude" && !ACP_ARGS[req.engine as EngineId]) return { ok: false, why: `${status.name} can't be used for chat yet` };
    }

    // Which login answers: the one asked for, else the agent's default. Only Claude Code and Codex have accounts.
    let account: string | null = null;
    let accountEnv: Record<string, string> = {};
    if ((req.engine === "claude" || req.engine === "codex") && this.d.accounts) {
      account = req.account ?? this.d.accounts.defaultFor(req.engine);
      const e = this.d.accounts.env(account);
      if (!e.ok) return { ok: false, why: e.why };
      if (this.d.accounts.agentOf(account) !== req.engine) return { ok: false, why: "that account belongs to another agent" };
      accountEnv = e.value;
    }
    // Which MCP servers this thread's agent gets. A connector reaches outside Belay, so in a mode that never asks it is refused, not
    // silently allowed (ADR 0005).
    const mcp = this.d.mcp?.(ws) ?? null;
    if (mcp?.servers.length && req.mode && NO_ASK_MODES.has(req.mode)) {
      return { ok: false, why: "connectors are switched on for this buddy, and Full access would never ask before using them: pick another mode or switch them off" };
    }
    const mcpKey = mcp ? JSON.stringify([mcp.own?.command, mcp.servers.map((x) => [x.name, x.transport, x.command, x.url, Object.keys(x.env).sort()])]) : "";
    // A new login is a new session: its history is not the other account's (Claude Code keeps conversations per config folder).
    // Changed connectors need a fresh start too: MCP servers are fixed when the agent starts (the session id still resumes the chat).
    if (s && (s.engine !== req.engine || s.account !== account || s.mcpKey !== mcpKey)) { s.adapter.close(); this.sessions.delete(ws); s = undefined; }
    if (!s) {
      const sink: Sink = (e) => {
        if (e.kind === "started") this.persist(ws, req.engine, e.sessionId, account);
        this.transcripts.event(ws, e);
        this.d.push(ws, e);
      };
      const resume = this.saved[ws]?.engine === req.engine && (this.saved[ws]!.account ?? null) === account ? this.saved[ws]!.sessionId : null;
      let adapter: Adapter;
      if (custom) {
        adapter = new AcpAdapter({ engine: req.engine, command: custom.command, cwd, env: this.d.custom!.env(custom.command), spawn: this.spawn, sink, resume, mcpServers: mcp ? acpMcpServers(mcp.own, mcp.servers) : undefined });
      } else {
        const path = status!.path!;
        const dir = path.slice(0, path.lastIndexOf("/"));
        const env = { ...subscriptionEnv(this.d.env), ...accountEnv, PATH: [dir, ...searchDirs(this.d.env, this.d.home)].join(":") };
        adapter = req.engine === "claude"
          ? new ClaudeAdapter({ command: path, cwd, env, spawn: this.spawn, sink, resume, mode: req.mode, model: req.model, effort: req.effort, mcpConfig: mcp ? claudeMcpConfig(mcp.own, mcp.servers) : null })
          : new AcpAdapter({ engine: req.engine, command: [path, ...ACP_ARGS[req.engine as EngineId]!], cwd, env, spawn: this.spawn, sink, resume, mcpServers: mcp ? acpMcpServers(mcp.own, mcp.servers) : undefined });
      }
      s = { engine: req.engine, account, adapter, running: false, cwd, mcpKey, ctx: null };
      this.sessions.set(ws, s);
    }
    this.transcripts.user(ws, req.text);
    const session = s;
    // The buddy's notes go in front of the message when this session has not seen them (or they changed). The words you see are yours.
    const ctx = this.d.context?.(ws) ?? null;
    let text = req.text;
    if (ctx && ctx !== session.ctx) text = `${ctx}\n\n---\n${req.text}`;
    session.ctx = ctx;
    session.running = true;
    // The turn runs on its own: the request is answered now, the events follow.
    void session.adapter.prompt(text, { model: req.model, mode: req.mode, effort: req.effort }).finally(() => {
      session.running = false;
      this.persist(ws, session.engine, session.adapter.sessionId(), session.account);
    });
    return { ok: true };
  }

  stop(ws: string): boolean {
    const s = this.sessions.get(ws);
    if (!s?.running) return false;
    s.adapter.cancel();
    return true;
  }

  approve(ws: string, approvalId: string, optionId: string): boolean {
    return this.sessions.get(ws)?.adapter.resolveApproval(approvalId, optionId) ?? false;
  }

  /** Close every session (belayd is quitting). A waiting approval is refused by the adapter. */
  closeAll() {
    for (const s of this.sessions.values()) { try { s.adapter.cancel(); } catch { /* closing */ } s.adapter.close(); }
    this.sessions.clear();
  }
}
