// One agent session per workspace. The manager owns sessions, enforces the rules (one turn at a time per workspace, a cap on how many
// run at once, the engine must be installed and signed in), and turns an adapter's events into `agent.event` pushes. Approvals are
// settled only by `approve` (the user) or `stop` (which refuses them): nothing is ever allowed on a timer (ADR 0005).
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, ContextBreakdown, AgentId, Attachment, Effort, EngineId, EngineStatus, SessionRow, SlashCommand } from "@belay/protocol";
import { fromMeter, noContext } from "./context";
import { chmodSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { realControl, type ControlRunner } from "../engines/insight";
import { AcpAdapter } from "./acp";
import { ClaudeAdapter } from "./claude";
import { CodexAdapter } from "./codex";
import { OpenAiAdapter } from "./openai";
import type { Providers } from "../providers/providers";
import type { CustomAgents } from "./custom";
import type { Accounts } from "../accounts/accounts";
import { Transcripts } from "./transcript";
import { Subagents } from "./subagents";
import { Narrator } from "./narrate";
import { buildSwitchBriefing } from "./fork";
import type { RunLog } from "../runs/runs";
import type { Router } from "../router/router";
import { AlwaysRules, levelAllows, type Level } from "./rules";
import { floorHit } from "./floor";
import { claudeDenyRules, policyDeny, refusalLine } from "./policy";
import { Steering, type SteerRequest, type SteerResult } from "./steer";
import type { Adapter, Resolved, Sink, Spawn } from "./process";
import { realSpawn } from "./process";
import { childPath, subscriptionEnv } from "../engines/detect";
import { ENGINES } from "../engines/catalog";
import type { McpServerSpec } from "../connectors/connectors";
import { classifyError, type ErrorKind } from "./errors";
import type { Limits, FailoverPolicy, Held } from "./failover";
import type { Reach, ToolCtx } from "../tools/host";
import type { ToolServer } from "../tools/socket";
import { newTurnId } from "../workspaces/checkpoints";
import { friendlyError } from "./errors";
import { PROVIDER_PROMPT, TOOLS_PROMPT } from "../tools/prompt";

export interface ManagerDeps {
  /** Called for every tool use before it is decided, so the scope alarm (T-47) can see a read or write outside the workspace folder. */
  onScope?: (workspaceId: string, tool: string, input: Record<string, unknown>, cwd: string) => void;
  /** The thread's folder: a workspace's, or a buddy's own for a chat with the buddy; null when it does not exist or is archived. */
  workspacePath(id: string): string | null;
  /** The engine as detected right now. */
  engine(id: EngineId): Promise<EngineStatus>;
  /** The agents the user added by command. */
  custom?: CustomAgents;
  /** Models reached by address (Ollama, LM Studio, an OpenAI-compatible endpoint). */
  providers?: Providers;
  /** The logins of each agent (CLAUDE_CONFIG_DIR, CODEX_HOME). */
  accounts?: Accounts;
  /** Where each conversation's words are kept, so they survive a restart. */
  transcriptFile?: string;
  /** Where the sub-agent panel is kept between restarts (B-092). */
  subagentsFile?: string;
  /** The run inspector's record: each turn, its steps and timing. */
  runs?: RunLog;
  /** Model routing by kind of task: applied to a message sent with `auto`. */
  router?: Router;
  push(workspaceId: string, event: AgentEvent): void;
  /** Called before each message reaches the agent (a checkpoint is saved here). A failure is ignored: your message still goes. */
  beforeTurn?(workspaceId: string, turnId: string, text: string): Promise<void>;
  /** A turn ended and its slot is free again (a race starts its next queued contender here). */
  onTurnEnd?(workspaceId: string, turnId: string | null): void | Promise<void>;
  /** The turn is over and the slot is free: the place to send what was queued. */
  afterTurn?(workspaceId: string): void;
  /** A turn is about to run (its files are untouched so far): the place to snapshot the folder. Awaited, failures ignored. */
  onTurnStart?(workspaceId: string, turnId: string, prompt: string): Promise<void>;
  env: Record<string, string | undefined>;
  home: string;
  spawn?: Spawn;
  /** Where session ids are kept so a later run resumes the conversation. */
  stateFile?: string;
  /** How many turns may run at once (workspace-plan: default 6, to protect plan rate limits). */
  maxRunning?: number;
  /** The tools lent to each agent (docs/agent-integration.md §11): the socket they call, the command that starts the MCP shim, and the activity feed. */
  tools?: { server: ToolServer; command: string[]; socketPath: string; note(thread: string, kind: Reach, title: string, detail?: string): void };
  /** The connectors switched on for the buddy a thread belongs to (Settings, Connectors). They go to the agent beside Belay's own tools. */
  connectors?(thread: string): McpServerSpec[];
  /** The job description the buddy a thread belongs to was given (crew/persona.ts), or null. It goes to whichever agent answers, in that agent's own
   *  instructions channel, on every start of the session (T-05). */
  persona?(thread: string): string | null;
  /** A buddy's own choice of agent and model for its chat; wins over what the message asked for. Null: the message decides. */
  defaults?(thread: string): { engine: AgentId; model?: string } | null;
  /** Standing context for a thread (the buddy's notes). Put before the message when it is new or has changed. */
  context?(thread: string): string | null;
  /** Where pasted or dropped pictures are kept (default: none, so such attachments are refused). */
  attachDir?: string;
  /** Where "always allow" rules are kept (0600). Absent: nothing is remembered. */
  rulesFile?: string;
  /** Asks the CLI's control protocol things without a model call (default: really spawns it). Injected by tests. */
  control?: ControlRunner;
  /** How long a Belay card waits for you before it counts as "no" (default 10 minutes). Never "yes". */
  askTimeoutMs?: number;
  /** How much the buddy behind a thread may do without a card (crew autonomy). Absent: ask for everything. */
  levelOf?(thread: string): Level | undefined;
  /** Whether anyone can answer a card right now (an app window, a paired phone, a chat bridge). Absent: assumed yes. */
  canAnswer?(): boolean;
  /** How long cards wait with nobody able to answer before they count as "no" (default 30 s). */
  orphanMs?: number;
  /** How long an interrupt waits for the agent to confirm the cancel before the session is ended (default 8 s). */
  steerTimeoutMs?: number;
  /** Where small settings are kept (auto-resume). */
  prefsFile?: string;
  /** The load changed: a turn started or ended, or a message started or stopped waiting. */
  onLoad?(): void;
  /** The project's policy refused something an agent tried: the app shows one line on the notch. */
  onBlocked?(thread: string, rule: "read" | "command" | "branch" | "outside", line: string): void;
  /** Backup agents and limit tracking (T-13, T-14). Absent: a failed turn just fails. */
  failover?: { policy: FailoverPolicy; limits: Limits; heldFile?: string };
}

/** Modes that skip every question. A connector is outward by default, so it is never offered in them. */
const NO_ASK_MODES = new Set(["bypassPermissions", "dontAsk", "full", "yolo"]);

interface Session { /** The turn's wrap-up (diff recorded, slot freed). A send that arrives meanwhile waits for it instead of being refused. */ settling?: Promise<void>; /** True when it did not resume an earlier conversation, so it knows nothing of what came before. */ fresh: boolean; briefed: boolean; engine: AgentId; account: string | null; adapter: Adapter; running: boolean; /** The run record of the turn in flight (for a hard stop). */ turnId?: string | null; /** Set when Stop ended the turn by force: the adapter's own late wrap-up must not run again. */ hardStopped?: boolean; cwd: string; mode?: string; token?: string; mcpKey: string; /** The job description this session was started with. */ persona: string | null; ctx: string | null }
export type Settled = "idle" | "blocked" | "timeout";
export interface ThreadState { state: "idle" | "working" | "blocked"; /** What it is waiting for you to answer, in words. */ waiting: string | null; engine: AgentId | null }
export interface McpSpec { name: string; command: string; args: string[]; env: Record<string, string> }
const IMAGE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const MAX_IMAGE = 5_000_000;
const MAX_FILE = 100_000_000;
const SKIP_DIRS = new Set(["node_modules", ".git", ".build", "build", "dist", ".next", "target", "__pycache__", ".venv", "DerivedData"]);

/** Fuzzy match: the letters of the query in order. Lower is better; null is no match. */
export function fuzzyScore(path: string, query: string): number | null {
  if (!query) return path.split("/").length * 10 + path.length / 100;
  const p = path.toLowerCase(), q = query.toLowerCase();
  const base = p.slice(p.lastIndexOf("/") + 1);
  if (base.startsWith(q)) return base.length / 100;
  if (base.includes(q)) return 1 + base.length / 100;
  if (p.includes(q)) return 2 + p.length / 100;
  let i = 0, gap = 0;
  for (const ch of q) { const j = p.indexOf(ch, i); if (j < 0) return null; gap += j - i; i = j + 1; }
  return 3 + gap / 10 + p.length / 100;
}

/** Belay's own tool note and the buddy's job description, as one block for an agent's system prompt. */
export function joinPrompt(...parts: (string | null | undefined)[]): string | undefined {
  const out = parts.filter((p): p is string => !!p).join("\n\n");
  return out || undefined;
}

export type SendResult = { ok: true } | { ok: false; why: string; full?: boolean; /** Why the agent cannot answer, when that is the reason: the screen offers sign-in or install from it (T-05). */ errorKind?: ErrorKind };
type SendReq = { /** Interactive sends only: on sign-out or a limit, a backup agent may take the message (T-13). */ failover?: boolean; /** Agents already tried for this message. */ tried?: string[]; workspaceId: string; engine: AgentId; text: string; model?: string; mode?: string; effort?: Effort; account?: string; attachments?: Attachment[]; auto?: boolean; /** Put before the message for the agent only (the words you see are yours). */ preface?: string };
/** A turn a restart cut short, kept until it ends so the next start can pick it up. */
interface Inflight { engine: AgentId; account: string | null; text: string; model?: string; mode?: string; effort?: Effort; at: string }
const RESUME_MAX_AGE_MS = 24 * 3_600_000;
const RESUME_TEXT = "Belay was restarted while you were working on my last message. Carry on from where you stopped. Some steps may already be done, so check the files before repeating them.";

/** Engines that speak ACP, and the arguments that start it (engines/catalog.ts). Verified live: opencode. The rest are UNVERIFIED (not installed here). */
const ACP_ARGS: Partial<Record<EngineId, string[]>> = Object.fromEntries(ENGINES.filter((e) => e.acp).map((e) => [e.id, e.acp!]));

export class AgentManager {
  private sessions = new Map<string, Session>();
  /** The job description each chat last ran with, so an edit can be announced to the agent once. */
  private personaUsed = new Map<string, string | null>();
  private saved: Record<string, { engine: AgentId; sessionId: string; account?: string | null }> = {};
  readonly transcripts: Transcripts;
  readonly subagents: Subagents;
  private narrator: Narrator;
  private rules?: AlwaysRules;
  private spawn: Spawn;
  private max: number;
  /** Cards Belay itself raised for a tool (not the agent's own permission request), by approval id. */
  private brokered = new Map<string, { thread: string; title: string; resolve(allowed: boolean, optionId: string): void }>();
  /** The agent's own questions waiting on you, per thread, so "blocked" can be told from "working". */
  private asking = new Map<string, Map<string, string>>();
  /** The approval cards open now, whole, so a client that connects late can be shown them (agent.cards). */
  private openCards = new Map<string, { ws: string; event: Extract<AgentEvent, { kind: "approval" }> }>();
  /** Reaches you allowed for a whole chat ("Allow for this chat"). Gone when belayd restarts. */
  private grants = new Map<string, Set<string>>();
  private askN = 0;
  private log: Record<string, (SessionRow & { account: string | null })[]> = {};
  private lastUser = new Map<string, string>();
  /** Messages waiting for a free place, first in line first (one per thread). */
  private queue: SendReq[] = [];
  private draining = false;
  private inflight: Record<string, Inflight> = {};
  private closing = false;
  private autoResume = true;
  /** A briefing waiting for the first message of a forked thread. */
  private briefings: Record<string, string> = {};
  private fileCache = new Map<string, { at: number; files: string[] }>();
  private cmdCache = new Map<string, { at: number; items: SlashCommand[] }>();
  /** Called when a chat is stopped, so a tool can let go (a computer lease, a running command). */
  onStop: (thread: string) => void = () => {};
  /** What happens to a message sent while a turn runs (queue, or interrupt and send first). */
  readonly steering: Steering;
  /** How each thread's last turn ended, so the steering state machine can tell a normal end from Stop or a failure. */
  /** Adapters ended by force: anything they still say is ignored. */
  private muted = new WeakSet<Adapter>();
  private lastDone = new Map<string, "end" | "cancelled" | "error">();
  /** How a thread's last turn failed (for failover). */
  private lastErr = new Map<string, { kind: string; message: string }>();
  /** Messages held until their agent's limit resets, one per thread, and the timers that send them. */
  private held = new Map<string, Held>();
  private heldTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private d: ManagerDeps) {
    this.spawn = d.spawn ?? realSpawn;
    this.max = d.maxRunning ?? 6;
    this.transcripts = new Transcripts(d.transcriptFile);
    this.subagents = new Subagents(d.subagentsFile);
    this.narrator = new Narrator({ emit: (ws, text) => this.d.push(ws, { kind: "narration", text }) });
    this.steering = new Steering({
      running: (ws) => this.sessions.get(ws)?.running === true,
      cancel: (ws) => this.cancelTurn(ws),
      kill: (ws) => { const s = this.sessions.get(ws); if (s) this.drop(ws, s); },
      send: (r) => this.send(r),
      emit: (ws, e) => this.d.push(ws, e),
    }, { timeoutMs: d.steerTimeoutMs });
    if (d.stateFile) {
      const base = d.stateFile.replace(/\.json$/, "");
      try { this.inflight = JSON.parse(readFileSync(`${base}-inflight.json`, "utf8")); } catch { this.inflight = {}; }
      try { this.briefings = JSON.parse(readFileSync(`${base}-forks.json`, "utf8")); } catch { this.briefings = {}; }
    }
    if (d.prefsFile) { try { this.autoResume = JSON.parse(readFileSync(d.prefsFile, "utf8")).autoResume !== false; } catch { /* default on */ } }
    if (d.rulesFile) this.rules = new AlwaysRules(d.rulesFile);
    if (d.stateFile) { try { this.log = JSON.parse(readFileSync(d.stateFile.replace(/\.json$/, "") + "-log.json", "utf8")); } catch { this.log = {}; } }
    if (d.stateFile && existsSync(d.stateFile)) {
      try { this.saved = JSON.parse(readFileSync(d.stateFile, "utf8")); } catch { this.saved = {}; }
    }
  }

  /** Change how many turns may run at once. Turns already running are never cut short. */
  setMax(n: number) { this.max = Math.max(1, Math.floor(n)); void this.drain(); this.d.onLoad?.(); }
  limit(): number { return this.max; }

  /** Turns running, the limit, who waits (first in line first), and whether an interrupted turn is picked up again. */
  load() { return { running: this.running(), limit: this.max, queued: this.queue.map((q) => q.workspaceId), autoResume: this.autoResume, turns: this.turns() }; }

  /**
   * Each thread's newest turn from the run record (so it is right after any restart of the app), with `running` taken from the live
   * sessions: a shell that missed a "done" while it was away reads the truth here instead of keeping a Stop button for ever.
   */
  private turns(): { workspaceId: string; running: boolean; startedAt: string; endedAt: string | null }[] {
    const latest = new Map((this.d.runs?.latest() ?? []).map((r) => [r.thread, r]));
    const out: { workspaceId: string; running: boolean; startedAt: string; endedAt: string | null }[] = [];
    for (const [ws, s] of this.sessions) {
      if (!s.running) continue;
      const l = latest.get(ws);
      out.push({ workspaceId: ws, running: true, startedAt: l && l.outcome === "running" ? l.startedAt : (this.inflight[ws]?.at ?? new Date().toISOString()), endedAt: null });
      latest.delete(ws);
    }
    for (const [ws, l] of latest) out.push({ workspaceId: ws, running: false, startedAt: l.startedAt, endedAt: l.endedAt ?? l.startedAt });
    return out.slice(0, 300);
  }

  setAutoResume(on: boolean) {
    this.autoResume = on;
    if (this.d.prefsFile) { try { mkdirSync(dirname(this.d.prefsFile), { recursive: true, mode: 0o700 }); writeFileSync(this.d.prefsFile, JSON.stringify({ autoResume: on }), { mode: 0o600 }); } catch { /* a setting that did not save is back to default next time */ } }
    this.d.onLoad?.();
  }

  private saveSide(name: "inflight" | "forks", data: object) {
    if (!this.d.stateFile) return;
    try {
      const f = `${this.d.stateFile.replace(/\.json$/, "")}-${name}.json`;
      mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
      writeFileSync(`${f}.tmp`, JSON.stringify(data), { mode: 0o600 });
      renameSync(`${f}.tmp`, f);
    } catch { /* a lost note only costs the resume or the briefing */ }
  }

  /** A message that is over the limit waits here instead of being refused. */
  private enqueue(req: SendReq, hidden = false): SendResult {
    if (this.queue.some((q) => q.workspaceId === req.workspaceId)) return { ok: false, why: "a message is already waiting for a free place: stop it first" };
    if (hidden) this.hiddenQueued.add(req.workspaceId);
    this.queue.push(req);
    this.d.push(req.workspaceId, { kind: "queued", position: this.queue.length });
    this.d.onLoad?.();
    return { ok: true };
  }

  /** Start waiting messages while there is room. One at a time, so two cannot take the same place. */
  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length && this.running() < this.max && !this.closing) {
        const next = this.queue.shift()!;
        const ws = next.workspaceId;
        this.queue.forEach((q, i) => this.d.push(q.workspaceId, { kind: "queued", position: i + 1 }));
        const r = await this.send(next, { noQueue: true, hidden: this.hiddenQueued.has(ws) });
        if (!r.ok) {
          if (r.full) { this.queue.unshift(next); break; }
          this.hiddenQueued.delete(ws);
          this.d.push(ws, { kind: "done", reason: "error", message: r.why });
        } else { this.hiddenQueued.delete(ws); this.d.push(ws, { kind: "queued", position: 0 }); }
        this.d.onLoad?.();
      }
    } finally { this.draining = false; this.d.onLoad?.(); }
  }
  /** Queued messages that are Belay's own (a resume) and so are not shown as something you said. */
  private hiddenQueued = new Set<string>();

  /** Pick up turns a restart cut short. Only when switched on, only recent ones, and never one that ran in a mode that skips every question
   *  (resuming must not carry on unattended where nothing would ask). Returns the threads picked up. */
  async resumeInterrupted(now = Date.now()): Promise<string[]> {
    const picked: string[] = [];
    const entries = Object.entries(this.inflight);
    this.inflight = {};
    this.saveSide("inflight", this.inflight);
    if (!this.autoResume) return picked;
    for (const [ws, i] of entries) {
      if (now - Date.parse(i.at) > RESUME_MAX_AGE_MS) continue;
      if (i.mode && NO_ASK_MODES.has(i.mode)) continue;
      const hasSession = this.saved[ws]?.engine === i.engine && !!this.saved[ws]?.sessionId;
      const text = hasSession ? RESUME_TEXT : i.text;
      const r = await this.send({ workspaceId: ws, engine: i.engine, text, model: i.model, mode: i.mode, effort: i.effort, account: i.account ?? undefined }, { hidden: true });
      if (!r.ok) continue;
      picked.push(ws);
      this.note(ws, { kind: "resumed", message: hasSession ? "Belay restarted while this was working. It carried on from where it stopped." : "Belay restarted while this was working. It started the last message again." });
    }
    return picked;
  }

  /** A one-line notice (resumed, continued on a backup) that is also written to the history, so it is still there after a restart. */
  private note(ws: string, e: Extract<AgentEvent, { kind: "resumed" }>) { this.transcripts.event(ws, e); this.d.push(ws, e); }

  /** A forked thread: its words so far, and the briefing its first message will carry. */
  seedFork(thread: string, lines: import("@belay/protocol").TranscriptLine[], briefing: string) {
    this.transcripts.seed(thread, lines);
    this.briefings[thread] = briefing;
    this.saveSide("forks", this.briefings);
  }

  running(): number { return [...this.sessions.values()].filter((s) => s.running).length; }

  /** Remember that this session exists, what it was about, and when it was last used, so it can be picked later. */
  private remember(ws: string, engine: AgentId, id: string, account: string | null) {
    if (!this.d.stateFile) return;
    const list = (this.log[ws] ??= []);
    const at = new Date().toISOString();
    const hit = list.find((x) => x.id === id);
    if (hit) { hit.at = at; if (hit.title === "New session" && this.lastUser.get(ws)) hit.title = this.lastUser.get(ws)!; }
    else list.unshift({ id, title: this.lastUser.get(ws) ?? "New session", at, current: false, engine, account });
    this.log[ws] = list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    try {
      const f = this.d.stateFile.replace(/\.json$/, "") + "-log.json";
      writeFileSync(`${f}.tmp`, JSON.stringify(this.log), { mode: 0o600 });
      renameSync(`${f}.tmp`, f);
    } catch { /* the list is a convenience */ }
  }

  private persist(ws: string, engine: AgentId, sessionId: string | null, account: string | null = null) {
    if (!this.d.stateFile || !sessionId) return;
    this.saved[ws] = { engine, sessionId, account };
    this.remember(ws, engine, sessionId, account);
    try {
      mkdirSync(dirname(this.d.stateFile), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.stateFile}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.saved), { mode: 0o600 });
      renameSync(tmp, this.d.stateFile);
    } catch { /* a lost session id only costs the resume */ }
  }

  /** Whether this agent could answer a chat now: installed and not signed out, or one the user added. */
  private async canAnswer(engine: string): Promise<boolean> {
    if (engine.startsWith("x-")) return !!this.d.custom?.get(engine);
    if (engine.startsWith("p-")) { const p = this.d.providers?.get(engine); return !!p && !!p.models[0]; }
    if (engine !== "claude" && engine !== "codex" && !ACP_ARGS[engine as EngineId]) return false;
    const st = await this.d.engine(engine as EngineId);
    return st.installed && !!st.path && st.auth !== "signed-out";
  }

  /** `queue`: when every place is taken the message waits instead of being refused (the shell sets it; races, rooms and helpers keep the refusal).
   *  `hidden`: it is Belay's own words (a resume), so it is not shown or kept as something you said. */
  async send(req: SendReq, opts: { queue?: boolean; noQueue?: boolean; hidden?: boolean } = {}): Promise<SendResult> {
    const ws = req.workspaceId;
    // A buddy's own agent and model (its contact card) decide for its own chat.
    const own = this.d.defaults?.(ws);
    if (own) req = { ...req, engine: own.engine, model: own.model ?? (req.engine === own.engine ? req.model : undefined) };
    // Routing by kind of task (Settings, Model routing): only when asked for, and only if the chosen agent can really answer.
    let route: string | null = null;
    if (req.auto && this.d.router) {
      const cand = this.d.router.preview(req.text).choice;
      const ok = cand ? await this.canAnswer(cand.engine) : false;
      const r = this.d.router.apply(req.text, { engine: req.engine, model: req.model }, { hasConversation: this.engineFor(ws) !== null, usable: (e) => e !== cand?.engine || ok });
      if (r) { req = { ...req, engine: r.engine as AgentId, model: r.model ?? req.model }; route = r.note; }
    }
    const cwd = this.d.workspacePath(ws);
    if (!cwd || !existsSync(cwd)) return { ok: false, why: "that workspace is gone or archived" };
    let s = this.sessions.get(ws);
    // The last turn has ended but is still being wrapped up (its diff recorded): wait a moment rather than refuse a message sent right after "done".
    if (s?.settling) { await s.settling; s = this.sessions.get(ws); }
    if (s?.running) return { ok: false, why: "it is still working on the last message: stop it or wait" };
    const full = (): SendResult => ({ ok: false, why: `${this.max} agents are already working: wait for one to finish`, full: true });
    if (!opts.noQueue && this.queue.some((q) => q.workspaceId === ws)) return { ok: false, why: "a message is already waiting for a free place: stop it first" };
    if (this.running() >= this.max) return opts.queue && !opts.noQueue ? this.enqueue(req, opts.hidden) : full();

    const custom = req.engine.startsWith("x-") ? this.d.custom?.get(req.engine) : undefined;
    if (req.engine.startsWith("x-") && !custom) return { ok: false, why: "that agent was removed: pick another", errorKind: "not-started" };
    const provider = req.engine.startsWith("p-") ? this.d.providers?.get(req.engine) : undefined;
    if (req.engine.startsWith("p-") && !provider) return { ok: false, why: "that provider was removed: pick another", errorKind: "not-started" };
    if (provider && !(req.model || provider.models[0])) return { ok: false, why: `${provider.name} listed no models: check it in Settings, Agents, then pick one`, errorKind: "not-started" };
    const status = custom || provider ? undefined : await this.d.engine(req.engine as EngineId);
    // Signed out, not installed, or known to be at its limit: a backup takes the message (T-13). It starts in its own default mode, which asks.
    if (req.failover && this.d.failover) {
      const out = status ? !status.installed || !status.path || status.auth === "signed-out" : false;
      if (out || this.d.failover.limits.isLimited(req.engine)) {
        const tried = [...(req.tried ?? []), req.engine];
        const b = await this.pickBackup(req.engine, tried);
        if (b) {
          this.note(ws, { kind: "resumed", message: `${this.nameOf(req.engine)} ${out ? "is not available" : "is at its limit"}. Belay sent your message to ${this.nameOf(b)} instead.`, continuedOn: { engine: b as AgentId, name: this.nameOf(b) } });
          return this.send({ ...req, engine: b as AgentId, model: undefined, mode: undefined, effort: undefined, account: undefined, tried }, opts);
        }
      }
    }
    if (status) {
      if (!status.installed || !status.path) return { ok: false, why: `${status.name} is not installed`, errorKind: "not-started" };
      if (status.auth === "signed-out") return { ok: false, why: `${status.name} is not signed in: sign in from Settings, Agents`, errorKind: "login" };
      if (req.engine !== "claude" && req.engine !== "codex" && !ACP_ARGS[req.engine as EngineId]) return { ok: false, why: `${status.name} can't be used for chat yet${ENGINES.find((e) => e.id === req.engine)?.noChat ? `: ${ENGINES.find((e) => e.id === req.engine)!.noChat}` : ""}`, errorKind: "not-started" };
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
    // Connectors reach outside Belay: in a mode that never asks they are refused, not silently allowed (ADR 0005).
    const connectors = this.d.connectors?.(ws) ?? [];
    if (connectors.length && req.mode && NO_ASK_MODES.has(req.mode)) {
      return { ok: false, why: "connectors are switched on for this Crew buddy, and Full access would never ask before using them: pick another mode or switch them off" };
    }
    // A buddy with an approval level never runs in a mode that skips the asking: the level (and the safety floor under it) decides (T-07).
    if (this.d.levelOf?.(ws) && req.mode && NO_ASK_MODES.has(req.mode)) req = { ...req, mode: undefined };
    // Codex asks Belay about every command that is not plainly safe, so the level and the floor decide (never its own "on-request" sandbox rules).
    if (req.engine === "codex" && this.d.levelOf?.(ws) && req.mode !== "read-only") req = { ...req, mode: "untrusted" };
    const persona = this.d.persona?.(ws) ?? null;
    const mcpKey = JSON.stringify(connectors.map((x) => [x.name, x.transport, x.command, x.url, Object.keys(x.env).sort()]));
    // A new login is a new session: its history is not the other account's (Claude Code keeps conversations per config folder).
    // Changed connectors need a fresh start too: MCP servers are fixed when the agent starts (the session id still resumes the chat).
    let tokenOf: string | undefined;
    if (s && (s.engine !== req.engine || s.account !== account || s.mcpKey !== mcpKey || s.persona !== persona || s.cwd !== cwd)) { this.drop(ws, s); s = undefined; }
    if (!s) {
      const sink: Sink = (raw) => {
        if (adapter && this.muted.has(adapter)) return;
        const e = raw.kind === "done" && raw.reason === "error" && !raw.friendly ? { ...raw, friendly: friendlyError(raw.errorKind, raw.message) } : raw;
        if (e.kind === "approval") { this.track(ws).set(e.id, e.title); this.openCards.set(e.id, { ws, event: e }); this.arm(ws, e); }
        if (e.kind === "approval.resolved") { this.asking.get(ws)?.delete(e.id); this.openCards.delete(e.id); this.disarm(e.id); }
        if (e.kind === "started") this.persist(ws, req.engine, e.sessionId, account);
        if (e.kind === "done") { this.lastDone.set(ws, e.reason); if (e.reason === "error") this.lastErr.set(ws, { kind: e.errorKind ?? classifyError(e.message), message: e.message ?? "" }); else this.lastErr.delete(ws); }
        if (e.kind === "context") this.lastMeter.set(ws, { used: e.used, max: e.max, autoCompactAt: e.autoCompactAt });
        this.transcripts.event(ws, e);
        this.subagents.event(ws, e);
        this.narrator.event(ws, e);
        this.d.runs?.observe(ws, e);
        this.d.push(ws, e);
      };
      let mcp: McpSpec | undefined;
      if (this.d.tools) {
        const t = this.d.tools;
        const token = t.server.issue((): ToolCtx => ({
          thread: ws, engine: req.engine, mode: this.sessions.get(ws)?.mode,
          ask: (q) => this.ask(ws, q), askChoice: (q) => this.askChoice(ws, q), note: (k, title, detail) => t.note(ws, k, title, detail),
        }));
        tokenOf = token;
        mcp = { name: "belay", command: t.command[0]!, args: [...t.command.slice(1), "--mcp"], env: { BELAY_TOOL_TOKEN: token, BELAY_TOOLS_SOCKET: t.socketPath } };
      }
      const resume = this.saved[ws]?.engine === req.engine && (this.saved[ws]!.account ?? null) === account ? this.saved[ws]!.sessionId : null;
      // One decision for every driver: may this use go ahead with no card? Level and floor (floor.ts); a Claude "Always" rule is Claude-only.
      const auto = (tool: string, input: Record<string, unknown>, title?: string): boolean => {
        const level = this.d.levelOf?.(ws);
        const ok = levelAllows(level, tool, input, cwd);
        if (ok) this.d.runs?.decision(ws, { by: `level:${level}`, what: title ?? this.describe(tool, input), answer: "allowed" });
        return ok;
      };
      // The project's policy (T-40, ADR 0052): refused with no card, for every driver and every level. Logged like any decision.
      const deny = (tool: string, input: Record<string, unknown>): string | null => {
        // T-47: tell the user when this agent reaches outside its own folder (it never blocks; the policy below may).
        try { this.d.onScope?.(ws, tool, input, cwd); } catch { /* an alarm that fails must not stop the agent */ }
        const r = policyDeny(tool, input, cwd);
        if (r) { this.d.runs?.decision(ws, { by: `policy:${r.rule}`, what: this.describe(tool, input), answer: "denied" }); this.d.onBlocked?.(ws, r.rule, refusalLine(r)); }
        return r?.reason ?? null;
      };
      let adapter: Adapter;
      if (provider) {
        const model = (req.model || provider.models[0])!;
        const t = this.d.tools;
        adapter = new OpenAiAdapter({ engine: req.engine, baseUrl: provider.baseUrl, apiKey: this.d.providers!.keyOf(provider.id), model, cwd, sink, mode: req.mode, auto, deny, system: persona ? `${PROVIDER_PROMPT}\n\n${persona}` : PROVIDER_PROMPT,
          resume, historyDir: this.d.stateFile ? join(dirname(this.d.stateFile), "api-history") : undefined,
          tools: t && tokenOf ? { list: () => t.server.list(tokenOf!), invoke: (n, a) => t.server.invoke(tokenOf!, n, a) } : undefined });
      } else if (custom) {
        adapter = new AcpAdapter({ engine: req.engine, command: custom.command, cwd, env: this.d.custom!.env(custom.command), spawn: this.spawn, sink, resume, mcp, connectors, instructions: persona ?? undefined, auto, deny });
      } else {
        const path = status!.path!;
        // BELAY_MANAGED_SESSION: the hook shim ignores this session (it already reports through the engine, so no second row).
        const env = { ...subscriptionEnv(this.d.env), ...accountEnv, BELAY_MANAGED_SESSION: "1", PATH: childPath(path, this.d.env, this.d.home) };
        adapter = req.engine === "claude"
          ? new ClaudeAdapter({ command: path, cwd, env, deny, denyRules: claudeDenyRules(cwd), spawn: this.spawn, sink, resume, mode: req.mode, model: req.model, effort: req.effort, mcp, connectors, prompt: joinPrompt(mcp ? TOOLS_PROMPT : undefined, persona),
            // "covered" is the user's earlier choice: an Always rule, or the buddy's level. Both stop at the safety floor (rules.ts `ruleFor`).
            always: { covered: (t, i) => { if (this.rules?.covered(ws, cwd, t, i)) { this.d.runs?.decision(ws, { by: "always-rule", what: this.describe(t, i), answer: "allowed" }); return true; } return auto(t, i); }, offer: (t, i) => this.rules?.offer(cwd, t, i) ?? null, add: (t, i) => { if (!this.rules) return; this.rules.add(ws, cwd, t, i); this.d.push(ws, { kind: "rules", rules: this.rules.list(ws).map(({ id, label }) => ({ id, label })) }); } } })
          : req.engine === "codex"
            // Codex over its app-server RPC. Belay's tools and the buddy's connectors are lent through the thread's `config` (UNVERIFIED live).
            ? new CodexAdapter({ command: [path, "app-server"], cwd, env, spawn: this.spawn, sink, resume, mode: req.mode, model: req.model, mcp, connectors, instructions: joinPrompt(mcp ? TOOLS_PROMPT : undefined, persona), auto, deny })
            : new AcpAdapter({ engine: req.engine, command: [path, ...ACP_ARGS[req.engine as EngineId]!], cwd, env, spawn: this.spawn, sink, resume, mcp, connectors, instructions: persona ?? undefined, auto, deny });
      }
      s = { fresh: resume === null, briefed: false, engine: req.engine, account, adapter, running: false, cwd, token: tokenOf, mcpKey, persona, ctx: null };
      this.sessions.set(ws, s);
    }
    if (!opts.hidden && this.held.has(ws)) this.cancelHeld(ws);
    const att = this.resolve(ws, req.attachments ?? []);
    if (!att.ok) return { ok: false, why: att.why };
    const shown = att.value.length ? `${req.text}\n\n${att.value.map((a) => `📎 ${a.name}`).join("\n")}` : req.text;
    const turnId = newTurnId();
    // The engine check above awaited: the room may have been taken meanwhile, so the limit is checked again where it counts.
    if (this.running() >= this.max) return opts.queue && !opts.noQueue ? this.enqueue(req, opts.hidden) : full();
    if (!opts.hidden) { this.lastUser.set(ws, req.text.replace(/\s+/g, " ").trim().slice(0, 80)); this.transcripts.user(ws, shown, turnId); }
    const session = s;
    // Hold the slot while the checkpoint is saved, so a second message cannot slip in between.
    session.running = true;
    try { if (!opts.hidden) await this.d.beforeTurn?.(ws, turnId, req.text); } catch { /* no checkpoint is better than no message */ }
    if (req.mode) session.mode = req.mode;
    // The buddy's notes go in front of the message when this session has not seen them (or they changed). The words you see are yours.
    const ctx = this.d.context?.(ws) ?? null;
    let text = ctx && ctx !== session.ctx ? `${ctx}\n\n---\n${req.text}` : req.text;
    if (req.preface) text = `${req.preface}\n\n---\n${text}`;
    // The job description was edited since this chat last ran: the new session is told so, because the old answers in the history would otherwise be copied.
    const before = this.personaUsed.get(ws);
    if (before !== undefined && before !== persona && persona) text = `[Your job description was just changed. From now on follow this one instead of the earlier one; ignore the earlier habits.]\n${persona}\n\n---\n${text}`;
    this.personaUsed.set(ws, persona);
    // A forked thread's first message carries the briefing of where it came from, once.
    const brief = this.briefings[ws];
    if (brief) { text = `${brief}\n\n---\n${text}`; delete this.briefings[ws]; this.saveSide("forks", this.briefings); }
    session.ctx = ctx;
    // A new session knows nothing of this chat's earlier turns (a restart, a new login, another agent): once, give it Belay's own notes on them.
    if (session.fresh && !session.briefed) { const b = this.d.runs?.brief(ws); if (b) text = `${b}\n\n---\n${text}`; }
    session.briefed = true;
    const runTurnId = this.d.runs?.begin(ws, req.text, req.engine, req.model ?? null, route) ?? null;
    session.running = true;
    session.turnId = runTurnId;
    // Kept until the turn ends, so a restart in the middle can pick it up again (resumeInterrupted).
    this.inflight[ws] = { engine: req.engine, account, text: req.text, model: req.model, mode: req.mode ?? session.mode, effort: req.effort, at: new Date().toISOString() };
    this.saveSide("inflight", this.inflight);
    this.d.onLoad?.();
    if (runTurnId && this.d.onTurnStart) { try { await this.d.onTurnStart(ws, runTurnId, req.text); } catch { /* no snapshot: this turn just has no diff */ } }
    // The turn runs on its own: the request is answered now, the events follow.
    void session.adapter.prompt(text, { model: req.model, mode: req.mode, effort: req.effort, attachments: att.value }).finally(async () => {
      if (session.hardStopped) return; // Stop already wrapped this turn up
      this.d.runs?.settle(ws);
      this.persist(ws, session.engine, session.adapter.sessionId(), session.account);
      // The slot stays taken until the turn's diff is recorded, so a queued message never starts on a half-written record.
      session.settling = (async () => {
        try { await this.d.onTurnEnd?.(ws, runTurnId); } catch { /* a listener must not break the manager */ }
        session.running = false;
        try { this.d.afterTurn?.(ws); } catch { /* same */ }
      })();
      await session.settling;
      session.settling = undefined;
      // Only the live session's end counts: a session ended hard by a steer timeout has already been handled.
      // belayd quitting is not the end of the work: the entry stays so the next start can resume it.
      if (!this.closing) { delete this.inflight[ws]; this.saveSide("inflight", this.inflight); }
      this.d.onLoad?.();
      void this.drain();
      const reason = this.lastDone.get(ws) ?? "cancelled";
      this.lastDone.delete(ws);
      if (this.sessions.get(ws) === session) void this.steering.turnEnded(ws, reason);
      const err = this.lastErr.get(ws);
      this.lastErr.delete(ws);
      if (this.d.failover && !this.closing) {
        if (reason === "end") this.d.failover.limits.clear(req.engine);
        else if (err && req.failover && this.sessions.get(ws) === session) void this.recover(ws, req, err);
      }
    });
    return { ok: true };
  }

  /** Check each attachment and make it ready: a path must be a real file; bytes are saved in Belay's own folder; small pictures are sent as pictures. */
  private resolve(ws: string, atts: Attachment[]): { ok: true; value: Resolved[] } | { ok: false; why: string } {
    const out: Resolved[] = [];
    for (const a of atts) {
      let path = a.path && !a.path.startsWith("/") ? join(this.d.workspacePath(ws) ?? "", a.path) : a.path;
      const name = basename(a.name).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "file";
      if (!path && a.data) {
        if (!this.d.attachDir) return { ok: false, why: "pasted pictures can't be kept here" };
        const bytes = Buffer.from(a.data, "base64");
        if (bytes.length > 8_000_000) return { ok: false, why: `${name} is bigger than 8 MB` };
        const dir = join(this.d.attachDir, ws);
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        path = join(dir, `${Date.now().toString(36)}-${name}`);
        writeFileSync(path, bytes, { mode: 0o600 });
      }
      if (!path) return { ok: false, why: `${name} has no file` };
      let size = 0;
      try { const st = statSync(path); if (!st.isFile()) return { ok: false, why: `${name} is not a file` }; size = st.size; } catch { return { ok: false, why: `${name} is gone` }; }
      if (size > MAX_FILE) return { ok: false, why: `${name} is bigger than 100 MB` };
      const mime = IMAGE_MIME[extname(path).toLowerCase()] ?? a.mime;
      const r: Resolved = { path, name, mime };
      if (mime?.startsWith("image/") && size <= MAX_IMAGE) r.b64 = readFileSync(path).toString("base64");
      out.push(r);
    }
    return { ok: true, value: out };
  }

  /** Files in this thread's folder that match, best first (what the "@" menu shows). Git's own list when it is a repo; else a shallow walk. */
  async files(ws: string, query: string): Promise<{ path: string; dir: boolean }[]> {
    const cwd = this.d.workspacePath(ws);
    if (!cwd || !existsSync(cwd)) return [];
    let hit = this.fileCache.get(cwd);
    if (!hit || Date.now() - hit.at > 10_000) {
      let files: string[] = [];
      try {
        const p = Bun.spawn(["git", "-c", "core.quotePath=false", "ls-files", "-co", "--exclude-standard"], { cwd, stdout: "pipe", stderr: "ignore", stdin: "ignore" });
        const text = await new Response(p.stdout).text();
        if ((await p.exited) === 0) files = text.split("\n").filter(Boolean).slice(0, 20_000);
      } catch { /* not git */ }
      if (!files.length) {
        const walk = (dir: string, rel: string, depth: number) => {
          if (depth > 4 || files.length > 5000) return;
          let names: import("node:fs").Dirent[] = [];
          try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of names) {
            if (e.name.startsWith(".") && e.name !== ".github") continue;
            if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name), `${rel}${e.name}/`, depth + 1); }
            else files.push(rel + e.name);
          }
        };
        walk(cwd, "", 0);
      }
      hit = { at: Date.now(), files };
      this.fileCache.set(cwd, hit);
    }
    const dirs = new Set<string>();
    for (const f of hit.files) { const i = f.lastIndexOf("/"); if (i > 0) { let d = f.slice(0, i); while (d && !dirs.has(d)) { dirs.add(d); const j = d.lastIndexOf("/"); d = j > 0 ? d.slice(0, j) : ""; } } }
    const scored: { path: string; dir: boolean; s: number }[] = [];
    for (const f of hit.files) { const s = fuzzyScore(f, query); if (s !== null) scored.push({ path: f, dir: false, s }); }
    for (const d of dirs) { const s = fuzzyScore(d, query); if (s !== null) scored.push({ path: d + "/", dir: true, s: s + 0.5 }); }
    return scored.sort((a, b) => a.s - b.s).slice(0, 30).map(({ path, dir }) => ({ path, dir }));
  }

  /** The "/" menu: what the agent in this thread's folder answers to. Asked of Claude Code itself (no model call); other agents list none. */
  async commands(ws: string): Promise<SlashCommand[]> {
    const live = this.sessions.get(ws)?.adapter.commands?.();
    if (live?.length) return live;
    const cwd = this.d.workspacePath(ws);
    if (!cwd || !existsSync(cwd)) return [];
    const hit = this.cmdCache.get(cwd);
    if (hit && Date.now() - hit.at < 60_000) return hit.items;
    const status = await this.d.engine("claude").catch(() => null);
    if (!status?.installed || !status.path || status.auth === "signed-out") return [];
    const env = { ...subscriptionEnv(this.d.env), PATH: childPath(status.path, this.d.env, this.d.home) };
    const got = await (this.d.control ?? realControl)(
      [status.path, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}', "--no-session-persistence"],
      [{ id: "i", body: { subtype: "initialize" } }], { cwd, env, timeoutMs: 15_000 });
    const raw = (got?.get("i") as { commands?: { name?: string; description?: string; argumentHint?: string }[] } | undefined)?.commands ?? [];
    const items = raw.slice(0, 600).flatMap((c) => (c.name ? [{ name: c.name.slice(0, 120), description: (c.description ?? "").slice(0, 400), hint: c.argumentHint ? c.argumentHint.slice(0, 120) : null }] : []));
    this.cmdCache.set(cwd, { at: Date.now(), items });
    return items;
  }

  private lastMeter = new Map<string, { used: number; max: number; autoCompactAt: number | null }>();

  /** What fills this thread's context window: the agent's own breakdown, else the meter figures it last gave, else nothing. Never estimated. */
  async contextBreakdown(ws: string): Promise<ContextBreakdown> {
    const s = this.sessions.get(ws);
    const who = { id: ws, engine: s?.engine ?? this.saved[ws]?.engine ?? "claude" };
    const live = await s?.adapter.contextBreakdown?.(who);
    if (live) return live;
    const m = this.lastMeter.get(ws);
    return m ? fromMeter(m, who) : noContext(who);
  }

  /** The context meter, now. */
  async context(ws: string) { await this.sessions.get(ws)?.adapter.refreshContext?.(); }

  /** This thread's sessions, newest first, with the one in use marked. */
  sessionsOf(ws: string): SessionRow[] {
    const cur = this.saved[ws]?.sessionId;
    return (this.log[ws] ?? []).map(({ account: _a, ...r }) => ({ ...r, current: r.id === cur }));
  }

  /** Switch to an earlier session (its words come back), or with null start a fresh one. Refused while a turn runs. */
  useSession(ws: string, id: string | null): SendResult {
    const s = this.sessions.get(ws);
    if (s?.running) return { ok: false, why: "it is still working: stop it first" };
    const entry = id ? (this.log[ws] ?? []).find((x) => x.id === id) : null;
    if (id && !entry) return { ok: false, why: "that session is gone" };
    const from = this.saved[ws]?.sessionId ?? null;
    if (s) this.drop(ws, s);
    if (entry) this.saved[ws] = { engine: entry.engine as AgentId, sessionId: entry.id, account: entry.account };
    else delete this.saved[ws];
    this.transcripts.switchSession(ws, from, id);
    this.lastUser.delete(ws);
    if (this.d.stateFile) { try { writeFileSync(this.d.stateFile, JSON.stringify(this.saved), { mode: 0o600 }); } catch { /* resume is a convenience */ } }
    return { ok: true };
  }

  /**
   * Carry on this thread with another agent (B-092). The words stay on screen; the old session is kept in the session list (its words saved under
   * its id) so it can be reopened. The first message to the new agent carries a bounded summary marked as untrusted history. Refused while a turn runs.
   */
  async switchEngine(ws: string, engine: AgentId): Promise<{ ok: true; from: AgentId | null; summarised: number } | { ok: false; why: string }> {
    const s = this.sessions.get(ws);
    if (s?.running || s?.settling) return { ok: false, why: "it is still working: stop it first" };
    if (this.queue.some((q) => q.workspaceId === ws)) return { ok: false, why: "a message is waiting for a free place: stop it first" };
    const from = this.engineFor(ws);
    if (from === engine) return { ok: false, why: "that agent is already answering here" };
    if (!(await this.canAnswer(engine))) return { ok: false, why: "that agent is not ready to chat: check Settings, Agents" };
    const oldId = this.saved[ws]?.sessionId ?? null;
    if (oldId) this.transcripts.archive(ws, oldId);
    if (s) this.drop(ws, s);
    delete this.saved[ws];
    if (this.d.stateFile) { try { writeFileSync(this.d.stateFile, JSON.stringify(this.saved), { mode: 0o600 }); } catch { /* resume is a convenience */ } }
    this.lastUser.delete(ws);
    const b = buildSwitchBriefing(this.transcripts.lines(ws), { fromEngine: from ?? "another agent", toEngine: engine });
    this.briefings[ws] = b.text;
    this.saveSide("forks", this.briefings);
    return { ok: true, from, summarised: b.turns };
  }

  private track(ws: string): Map<string, string> {
    let m = this.asking.get(ws);
    if (!m) this.asking.set(ws, (m = new Map()));
    return m;
  }

  private drop(ws: string, s: Session) {
    if (s.token) this.d.tools?.server.revoke(s.token);
    s.adapter.close();
    this.sessions.delete(ws);
  }

  /** What the user said "always" to in this workspace, and taking one back. */
  private wakes = new Map<string, number[]>();
  /**
   * A background job spoke: start a turn for this thread with its text. Only a thread that already has a saved session and is idle may be woken,
   * at most 6 times an hour, in the permission mode it already had, so a wake never asks less than the chat did. Returns whether it went.
   */
  wake(ws: string, text: string): boolean {
    const saved = this.saved[ws];
    const s = this.sessions.get(ws);
    if (!saved || s?.running) return false;
    const now = Date.now();
    const recent = (this.wakes.get(ws) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= 6) return false;
    this.wakes.set(ws, [...recent, now]);
    void this.send({ workspaceId: ws, engine: saved.engine, text, mode: s?.mode }).catch(() => {});
    return true;
  }
  rulesOf(ws: string) { return (this.rules?.list(ws) ?? []).map(({ id, label }) => ({ id, label })); }
  addExactRule(ws: string, command: string): boolean { return !!this.rules?.addExact(ws, command); }
  removeRule(ws: string, id: string): boolean { return this.rules?.remove(ws, id) ?? false; }

  /** Say something to an agent that may be working (see steer.ts). */
  steer(req: SteerRequest): Promise<SteerResult> { return this.steering.steer(req); }
  /** Whether a turn is running in this thread right now. */
  isRunning(ws: string): boolean { return this.sessions.get(ws)?.running === true; }
  /** Resolves once the last turn is fully wrapped up (its diff recorded). Use before anything that reads or rewrites the worktree. */
  async whenIdle(ws: string): Promise<void> { await this.sessions.get(ws)?.settling; }

  stop(ws: string): boolean {
    // Whatever was waiting to be sent is handed back, never sent behind your back.
    this.steering.stopped(ws);
    const s = this.sessions.get(ws);
    const was = s?.running === true;
    const ok = this.cancelTurn(ws);
    if (ok && was && s) this.armHardStop(ws, s);
    return ok;
  }

  /**
   * An agent may ignore the cancel. If the turn has not ended `steerTimeoutMs` (8 s) after Stop, the session is ended by force, the turn is
   * closed as cancelled in the history, and the place is freed, so a chat is never left "working" forever. The resume id is kept.
   */
  private armHardStop(ws: string, s: Session) {
    const timer = setTimeout(() => {
      if (this.sessions.get(ws) !== s || !s.running || s.hardStopped) return;
      void this.hardStop(ws, s);
    }, this.d.steerTimeoutMs ?? 8000);
    (timer as { unref?: () => void }).unref?.();
  }

  private async hardStop(ws: string, s: Session) {
    s.hardStopped = true;
    this.muted.add(s.adapter);
    this.lastDone.delete(ws);
    this.lastErr.delete(ws);
    try { this.drop(ws, s); } catch { /* it is going away anyway */ }
    // The dead session may still say "done" a moment later: its events are muted, so the turn ends exactly once, here.
    const done: AgentEvent = { kind: "done", reason: "cancelled", message: null };
    this.transcripts.event(ws, done);
    this.d.runs?.observe(ws, done);
    this.d.push(ws, done);
    this.d.runs?.settle(ws);
    try { await this.d.onTurnEnd?.(ws, s.turnId ?? null); } catch { /* a listener must not break the manager */ }
    s.running = false;
    try { this.d.afterTurn?.(ws); } catch { /* same */ }
    if (!this.closing) { delete this.inflight[ws]; this.saveSide("inflight", this.inflight); }
    this.d.onLoad?.();
    void this.drain();
    void this.steering.turnEnded(ws, "cancelled");
  }

  /** Cancel the running turn: every card Belay raised and every card the agent asked is refused, never allowed. */
  private cancelTurn(ws: string): boolean {
    // Every card Belay itself raised for this chat is refused first: stopping never leaves a tool hanging, and never allows one.
    for (const [id, b] of [...this.brokered]) if (b.thread === ws) { this.brokered.delete(id); this.mark(id, "agent-stopped"); b.resolve(false, "deny"); }
    this.onStop(ws);
    // A message still waiting for a place is simply taken back.
    const at = this.queue.findIndex((q) => q.workspaceId === ws);
    if (at >= 0) {
      this.queue.splice(at, 1);
      this.hiddenQueued.delete(ws);
      this.queue.forEach((q, i) => this.d.push(q.workspaceId, { kind: "queued", position: i + 1 }));
      this.d.push(ws, { kind: "done", reason: "cancelled", message: null });
      this.d.onLoad?.();
      return true;
    }
    const s = this.sessions.get(ws);
    if (!s?.running) return false;
    s.adapter.cancel();
    return true;
  }

  /**
   * Emergency stop. Every running turn is cancelled, every card Belay itself raised is refused (never allowed), and each thread's computer
   * lease ends. Sessions stay, so a chat can carry on afterwards. Returns how many turns were running.
   */
  stopEverything(): number {
    const running = [...this.sessions.entries()].filter(([, s]) => s.running).map(([ws]) => ws);
    // Messages waiting for a place are taken back too: an emergency stop must not let them start as places free up.
    const threads = new Set([...running, ...this.queue.map((q) => q.workspaceId), ...[...this.brokered.values()].map((b) => b.thread)]);
    for (const ws of threads) this.stop(ws);
    return running.length;
  }

  /** End a thread's session for good (its folder is about to go): cancels a running turn and closes the process. Resume ids are kept. */
  release(ws: string) {
    this.steering.close(ws);
    this.queue = this.queue.filter((q) => q.workspaceId !== ws);
    this.hiddenQueued.delete(ws);
    delete this.inflight[ws];
    const s = this.sessions.get(ws);
    if (!s) return;
    try { if (s.running) s.adapter.cancel(); } catch { /* closing */ }
    s.adapter.close();
    this.sessions.delete(ws);
  }

  /** A tool use in words, for the run log. */
  private describe(tool: string, input: Record<string, unknown>): string {
    const detail = typeof input.command === "string" ? input.command : typeof (input.file_path ?? input.path) === "string" ? String(input.file_path ?? input.path) : "";
    return `${tool}${detail ? `: ${detail}` : ""}`.slice(0, 300);
  }

  /** Cards the agent raised, waiting on you. Each one is refused (never allowed) when it times out or nobody is left to answer. */
  private waiting = new Map<string, { ws: string; deny: string; timer: ReturnType<typeof setTimeout> }>();
  private orphan?: ReturnType<typeof setTimeout>;

  private arm(ws: string, e: Extract<AgentEvent, { kind: "approval" }>) {
    const deny = e.options.find((o) => !o.allow)?.id;
    if (!deny || this.waiting.has(e.id)) return;
    const timer = setTimeout(() => this.refuse(e.id), this.d.askTimeoutMs ?? 600_000);
    timer.unref?.();
    this.waiting.set(e.id, { ws, deny, timer });
    this.checkOrphans();
  }
  private disarm(id: string) {
    const w = this.waiting.get(id);
    if (w) { clearTimeout(w.timer); this.waiting.delete(id); }
    if (!this.waiting.size && this.orphan) { clearTimeout(this.orphan); this.orphan = undefined; }
  }
  /** Say no to a waiting card. Goes through the adapter, so the agent is told and the card resolves as refused. */
  private refuse(id: string, by = "timeout") {
    const w = this.waiting.get(id);
    if (!w) return;
    this.disarm(id);
    this.mark(id, by);
    this.sessions.get(w.ws)?.adapter.resolveApproval(id, w.deny);
  }
  /** The app, or whoever could answer, went away (or never was there): after a short grace every waiting card is refused. */
  checkOrphans() {
    const nobody = this.d.canAnswer ? !this.d.canAnswer() : false;
    if (!nobody) { if (this.orphan) { clearTimeout(this.orphan); this.orphan = undefined; } return; }
    if (this.orphan || (!this.waiting.size && !this.brokered.size)) return;
    this.orphan = setTimeout(() => {
      this.orphan = undefined;
      if (this.d.canAnswer?.() !== false) return;
      for (const id of [...this.waiting.keys()]) this.refuse(id, "nobody-there");
      for (const [id, b] of [...this.brokered]) { this.brokered.delete(id); this.mark(id, "nobody-there"); b.resolve(false, "deny"); }
    }, this.d.orphanMs ?? 30_000);
    this.orphan.unref?.();
  }

  approve(ws: string, approvalId: string, optionId: string): boolean {
    const b = this.brokered.get(approvalId);
    if (b && b.thread === ws) {
      this.brokered.delete(approvalId);
      this.mark(approvalId, "you");
      b.resolve(optionId !== "deny", optionId);
      return true;
    }
    this.mark(approvalId, "you");
    return this.sessions.get(ws)?.adapter.resolveApproval(approvalId, optionId) ?? false;
  }

  /** Who is answering this card, for the run log. Set just before the answer is sent. */
  private why = new Map<string, string>();
  private mark(id: string, by: string) { this.why.set(id, by); this.d.runs?.hint(id, by); }

  /** A card raised by a Belay tool. Resolves true only when you chose to allow it; stop, a timeout or "Don't allow" resolve false. */
  ask(ws: string, q: { title: string; detail?: string; grant?: string; always?: boolean }): Promise<boolean> {
    return this.askChoice(ws, q).then((o) => o !== null);
  }

  /** `ask` with one optional extra button. Resolves to the id of the allowing option chosen ("once", "chat" or the extra's), or null when refused. */
  askChoice(ws: string, q: { title: string; detail?: string; grant?: string; always?: boolean; extra?: { id: string; label: string } }): Promise<string | null> {
    if (q.grant && !q.always && this.grants.get(ws)?.has(q.grant)) return Promise.resolve("once");
    const id = `bt-${++this.askN}`;
    const options = [
      { id: "once", label: "Allow", allow: true },
      ...(q.extra ? [{ id: q.extra.id, label: q.extra.label, allow: true }] : []),
      ...(q.grant && !q.always ? [{ id: "chat", label: "Allow for this chat", allow: true }] : []),
      { id: "deny", label: "Don't allow", allow: false },
    ];
    return new Promise<string | null>((resolve) => {
      let done = false;
      const finish = (allowedIn: boolean, optionId: string) => {
        if (done) return;
        done = true;
        // Fail closed: only an option this card actually offered, and that allows, counts as a yes.
        const allowed = allowedIn && options.some((o) => o.id === optionId && o.allow);
        clearTimeout(timer);
        this.asking.get(ws)?.delete(id);
        this.openCards.delete(id);
        if (allowed && optionId === "chat" && q.grant) { let g = this.grants.get(ws); if (!g) this.grants.set(ws, (g = new Set())); g.add(q.grant); }
        const resolved: AgentEvent = { kind: "approval.resolved", id, allowed };
        this.d.runs?.observe(ws, resolved);
        this.why.delete(id);
        this.d.push(ws, resolved);
        resolve(allowed ? optionId : null);
      };
      const timer = setTimeout(() => { this.brokered.delete(id); this.mark(id, "timeout"); finish(false, "deny"); }, this.d.askTimeoutMs ?? 600_000);
      timer.unref?.();
      this.brokered.set(id, { thread: ws, title: q.title, resolve: finish });
      this.track(ws).set(id, q.title);
      this.checkOrphans();
      const card = { kind: "approval" as const, id, title: q.title.slice(0, 300), detail: q.detail?.slice(0, 600) ?? null, options };
      this.openCards.set(id, { ws, event: card });
      this.d.runs?.observe(ws, card);
      this.d.push(ws, card);
    });
  }

  /** Forget what you allowed for a whole chat. */
  revokeGrants(ws: string) { this.grants.delete(ws); }

  /** Every approval card still waiting for an answer. */
  cards(): { workspaceId: string; event: Extract<AgentEvent, { kind: "approval" }> }[] { return [...this.openCards.entries()].filter(([id, c]) => { const live = this.asking.get(c.ws)?.has(id) ?? false; if (!live) this.openCards.delete(id); return live; }).map(([, c]) => c).map((c) => ({ workspaceId: c.ws, event: c.event })); }

  /** Where a thread stands: working, waiting for your answer, or idle. */
  state(ws: string): ThreadState {
    const s = this.sessions.get(ws);
    const q = this.asking.get(ws);
    const waiting = q && q.size ? [...q.values()][0]! : null;
    return { state: waiting ? "blocked" : s?.running ? "working" : "idle", waiting, engine: s?.engine ?? null };
  }

  /** The agent this thread last used (live session, else the saved one), or null if it never ran. */
  /** The agent session this thread is on now, or null. */
  sessionIdOf(ws: string): string | null { return this.sessions.get(ws)?.adapter.sessionId() ?? this.saved[ws]?.sessionId ?? null; }
  /** A turn is running in this thread. */
  isRunning(ws: string): boolean { return this.sessions.get(ws)?.running === true; }

  /** Whether the agent of this thread can pick its conversation up again (it has a session id and is not a bare model endpoint). */
  canResume(ws: string): boolean {
    const engine = this.engineFor(ws);
    return !!engine && !engine.startsWith("p-") && !!(this.sessions.get(ws)?.adapter.sessionId() ?? this.saved[ws]?.sessionId);
  }

  /** Forget the agent's side of this thread (the next message starts a new session). The words you see stay. */
  startClean(ws: string) {
    const s = this.sessions.get(ws);
    if (s) this.drop(ws, s);
    delete this.saved[ws];
    if (this.d.stateFile) { try { writeFileSync(this.d.stateFile, JSON.stringify(this.saved), { mode: 0o600 }); } catch { /* resume is a convenience */ } }
  }

  engineFor(ws: string): AgentId | null { return this.sessions.get(ws)?.engine ?? this.saved[ws]?.engine ?? null; }

  /** The agent's last answer in this thread (what a coordinator reads when a helper finishes). */
  lastReply(ws: string, max = 6000): string {
    const lines = this.transcripts.lines(ws);
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.role === "agent" && lines[i]!.text.trim()) return lines[i]!.text.slice(-max);
    return "";
  }

  /** Wait until the thread has finished its turn or is waiting for you. Never answers the question for you. */
  async settled(ws: string, timeoutMs: number, signal?: AbortSignal): Promise<Settled> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const st = this.state(ws).state;
      if (st !== "working") return st;
      if (Date.now() >= end || signal?.aborted) return "timeout";
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private nameOf(engine: string): string {
    return this.d.custom?.get(engine)?.name ?? this.d.providers?.get(engine)?.name ?? ENGINES.find((e) => e.id === engine)?.name ?? engine;
  }

  /** The first backup of `engine` (in the user's order) that was not tried, is signed in and is not at its limit. */
  private async pickBackup(engine: string, tried: string[]): Promise<string | null> {
    const f = this.d.failover!;
    const ok = new Set<string>();
    for (const b of f.policy.get().backups[engine] ?? []) if (!f.limits.isLimited(b) && (await this.canAnswer(b))) ok.add(b);
    return f.policy.pick(engine, tried, (e) => ok.has(e));
  }

  /** A failed turn: if the agent was signed out or at its limit, hand the message to a backup, or hold it until the limit resets. Anything else stays a plain error. */
  private async recover(ws: string, req: SendReq, err: { kind: string; message: string }) {
    const f = this.d.failover!;
    if (err.kind !== "login" && err.kind !== "usage-limit") return;
    const resumeAt = err.kind === "usage-limit" ? f.limits.mark(req.engine, err.message) : null;
    const tried = [...(req.tried ?? []), req.engine];
    const b = await this.pickBackup(req.engine, tried);
    if (b) {
      this.note(ws, { kind: "resumed", message: `${this.nameOf(req.engine)} ${err.kind === "login" ? "is signed out" : "is at its limit"}. Belay sent your message to ${this.nameOf(b)} instead.`, continuedOn: { engine: b as AgentId, name: this.nameOf(b) } });
      const r = await this.send({ ...req, engine: b as AgentId, model: undefined, mode: undefined, effort: undefined, account: undefined, tried }, { hidden: true, queue: true });
      if (!r.ok) this.d.push(ws, { kind: "done", reason: "error", message: `${this.nameOf(b)} could not take it: ${r.why}`, errorKind: "other" });
      return;
    }
    // No backup. At a limit with a known reset, hold the message and send it again then. Never in a mode that skips every question: nobody is there to answer.
    if (err.kind === "usage-limit" && resumeAt && f.policy.get().pauseAtLimit && !(req.mode && NO_ASK_MODES.has(req.mode))) {
      this.hold({ workspaceId: ws, engine: req.engine, text: req.text, model: req.model, mode: req.mode, effort: req.effort, account: req.account, resumeAt: resumeAt.getTime() });
      this.note(ws, { kind: "resumed", message: `${this.nameOf(req.engine)} is at its limit. Belay will send your message again at ${resumeAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` });
    }
  }

  private hold(h: Held) {
    this.held.set(h.workspaceId, h);
    this.saveHeld();
    this.armHeld(h);
    this.d.onLoad?.();
  }

  private armHeld(h: Held) {
    clearTimeout(this.heldTimers.get(h.workspaceId));
    const t = setTimeout(() => void this.releaseHeld(h.workspaceId), Math.max(0, Math.min(h.resumeAt - Date.now(), 2_000_000_000)));
    t.unref?.();
    this.heldTimers.set(h.workspaceId, t);
  }

  private async releaseHeld(ws: string) {
    const h = this.held.get(ws);
    if (!h) return;
    if (h.resumeAt - Date.now() > 1000) { this.armHeld(h); return; }
    this.held.delete(ws); this.heldTimers.delete(ws); this.saveHeld();
    this.d.onLoad?.();
    const r = await this.send({ workspaceId: ws, engine: h.engine as AgentId, text: h.text, model: h.model, mode: h.mode, effort: h.effort as Effort | undefined, account: h.account, failover: true }, { hidden: true, queue: true });
    if (r.ok) this.note(ws, { kind: "resumed", message: `${this.nameOf(h.engine)} limit has reset. Belay sent your message again.` });
    else this.d.push(ws, { kind: "done", reason: "error", message: `Could not send the held message: ${r.why}`, errorKind: "other" });
  }

  /** Drop a held message (you said stop waiting, or sent something else). */
  cancelHeld(ws: string): boolean {
    clearTimeout(this.heldTimers.get(ws)); this.heldTimers.delete(ws);
    const had = this.held.delete(ws);
    if (had) { this.saveHeld(); this.d.onLoad?.(); }
    return had;
  }
  heldList(): Held[] { return [...this.held.values()]; }
  private saveHeld() {
    const f = this.d.failover?.heldFile;
    if (!f) return;
    try { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(`${f}.tmp`, JSON.stringify([...this.held.values()]), { mode: 0o600 }); renameSync(`${f}.tmp`, f); } catch { /* held messages then do not survive a restart */ }
  }
  /** After a restart: load held messages and set their timers (a past time sends at once). */
  restoreHeld() {
    const f = this.d.failover?.heldFile;
    if (!f || !existsSync(f)) return;
    try { for (const h of JSON.parse(readFileSync(f, "utf8")) as Held[]) if (h && typeof h.workspaceId === "string" && typeof h.text === "string" && typeof h.resumeAt === "number" && !this.held.has(h.workspaceId)) { this.held.set(h.workspaceId, h); this.armHeld(h); } } catch { /* ignore a damaged file */ }
  }

  /** Close every session (belayd is quitting). A waiting approval is refused by the adapter. */
  closeAll() {
    this.narrator.close();
    this.steering.close();
    this.closing = true;
    this.queue = [];
    for (const w of this.waiting.values()) clearTimeout(w.timer);
    this.waiting.clear();
    if (this.orphan) clearTimeout(this.orphan);
    for (const t of this.heldTimers.values()) clearTimeout(t);
    this.heldTimers.clear();
    for (const [id, b] of [...this.brokered]) { this.brokered.delete(id); this.mark(id, "belayd-closing"); b.resolve(false, "deny"); }
    for (const [ws, s] of [...this.sessions]) { try { s.adapter.cancel(); } catch { /* closing */ } this.drop(ws, s); }
  }
}
