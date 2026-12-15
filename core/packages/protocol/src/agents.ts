// Protocol v1, agents subset: talking to a coding agent inside a workspace (docs/agent-integration.md, phase A2). Additive within v1.
import { z } from "zod";
import { Workspace } from "./workspaces";

/** Who answers: one of Belay's known agents, or one the user added by command (`x-` and a name, ADR 0030). */
export const AgentId = z.string().regex(/^(claude|codex|cursor|antigravity|opencode|gemini|copilot|amp|grok|x-[a-z0-9][a-z0-9-]{0,39}|p-[a-z0-9][a-z0-9-]{0,39})$/);
export type AgentId = z.infer<typeof AgentId>;
/** What a conversation is called to the engine: a workspace's id, or a buddy's id for a chat with the buddy itself. */
export const ThreadKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
export const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type Effort = z.infer<typeof Effort>;

/** A sub-agent's state: `waiting` means it asked for your permission. */
export const SubagentState = z.enum(["running", "waiting", "done", "failed", "stopped"]);
export type SubagentState = z.infer<typeof SubagentState>;
/** What belayd saw of one sub-agent, for its detail pane. Everything is optional and only what was seen is set: `tokens` only when the agent reported it,
 *  `report` only once it finished, `files` the paths its own tools opened or changed. */
export const SubagentFacts = z.object({
  report: z.string().max(8000).nullable().optional(),
  toolCalls: z.number().int().nonnegative().optional(),
  files: z.array(z.string().max(1000)).max(12).optional(),
  tokens: z.number().int().nonnegative().nullable().optional(),
  startedAt: z.string().max(40).optional(),
  endedAt: z.string().max(40).nullable().optional(),
});
export type SubagentFacts = z.infer<typeof SubagentFacts>;
export const SubagentRow = z.object({ id: z.string().max(200), name: z.string().max(120), state: SubagentState, last: z.string().max(300).nullable() }).extend(SubagentFacts.shape);
export type SubagentRow = z.infer<typeof SubagentRow>;

export const SlashCommand = z.object({ name: z.string().max(120), description: z.string().max(400), hint: z.string().max(120).nullable() });
export type SlashCommand = z.infer<typeof SlashCommand>;
/** A file or picture sent with a message: a path on this Mac, or the bytes (a pasted picture) which Belay saves in its own folder. */
export const Attachment = z.object({
  name: z.string().min(1).max(200),
  path: z.string().max(1000).optional(),
  mime: z.string().max(100).optional(),
  /** Base64 bytes, for a pasted or dropped picture. Up to about 8 MB. */
  data: z.string().max(11_000_000).optional(),
});
export type Attachment = z.infer<typeof Attachment>;
export const SessionRow = z.object({ id: z.string().max(200), title: z.string().max(200), at: z.string().max(40), current: z.boolean(), engine: z.string().max(60) });
export type SessionRow = z.infer<typeof SessionRow>;

/** A message belayd holds while an agent works. `id` is what `agent.steer.drop` takes. */
export const SteerItem = z.object({ id: z.string().max(24), text: z.string().max(20_000) });
export type SteerItem = z.infer<typeof SteerItem>;

/** What the agent is doing, one small event at a time, the same for every engine. */
export const AgentEvent = z.discriminatedUnion("kind", [
  /** The session is open. `model` and `mode` are what the agent says it runs with now (null: it did not say). */
  z.object({ kind: z.literal("started"), engine: AgentId, model: z.string().max(200).nullable(), mode: z.string().max(64).nullable(), sessionId: z.string().max(200).nullable() }),
  /** A piece of the agent's answer. Append it to the message being written. */
  z.object({ kind: z.literal("text"), text: z.string().max(100_000) }),
  z.object({ kind: z.literal("thought"), text: z.string().max(100_000) }),
  /** A tool call as one line ("Ran bun test", "Read src/a.ts"). The same id again updates it. */
  z.object({ kind: z.literal("tool"), id: z.string().max(200), title: z.string().max(300), status: z.enum(["running", "done", "failed"]), /** What it was given and what it returned, to open under the row (a command and its output, an edit as a diff). */ detail: z.string().max(8000).optional() }),
  /** The agent waits for you. Nothing runs until you answer (ADR 0005). */
  z.object({
    kind: z.literal("approval"), id: z.string().max(64), title: z.string().max(300), detail: z.string().max(8000).nullable(),
    options: z.array(z.object({ id: z.string().max(200), label: z.string().max(120), allow: z.boolean() })).min(1).max(8),
  }),
  z.object({ kind: z.literal("approval.resolved"), id: z.string().max(64), allowed: z.boolean() }),
  /** The commands and skills this agent answers to, for the "/" menu. */
  z.object({ kind: z.literal("commands"), items: z.array(z.lazy(() => SlashCommand)).max(600) }),
  /** How full the agent's context window is, after a turn (and the session's cost in words, when it says). */
  z.object({ kind: z.literal("context"), used: z.number().int().nonnegative(), max: z.number().int().nonnegative(), percent: z.number().min(0).max(100), cost: z.string().max(400).nullable(), autoCompactAt: z.number().int().nonnegative().nullable() }),
  /** What the user said "always allow" to in this workspace (sent when it changes or is asked for). */
  z.object({ kind: z.literal("rules"), rules: z.array(z.object({ id: z.string().max(20), label: z.string().max(200) })).max(200) }),
  /** The agent's plan, whole, each time it changes (Codex). `pending` has not started. */
  z.object({ kind: z.literal("plan"), entries: z.array(z.object({ text: z.string().max(300), status: z.enum(["pending", "running", "done"]) })).min(1).max(50) }),
  /** The conversation was compacted: older turns are now a summary. */
  z.object({ kind: z.literal("compacted") }),
  /** Steering a running agent (belayd decides, the app only draws it). `waiting` is what belayd holds now, in the order it will go: first the message
   *  that cut in (`interrupting`), then the queued ones. `returned` is text belayd gave back unsent (Stop, a refused send, a shutdown): the app keeps it
   *  for you to send or remove, so nothing is lost and nothing is sent behind your back. `why` says why in words when something was refused. */
  z.object({
    kind: z.literal("steer"),
    phase: z.enum(["queued", "interrupting", "sent", "returned"]),
    waiting: z.array(SteerItem).max(8),
    returned: z.array(SteerItem).max(8),
    why: z.string().max(400).nullable(),
  }),
  /** What the agent reported this turn used, sent just before `done` (Claude Code: from its result; Codex: its token counters). Absent: not reported. */
  z.object({
    kind: z.literal("usage"), model: z.string().max(200).nullable(),
    inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(),
    cacheReadTokens: z.number().int().nonnegative(), cacheWriteTokens: z.number().int().nonnegative(),
    costUsd: z.number().nonnegative().nullable(),
    /** Per model when the agent split it (a turn can use a second, smaller model). Empty: the figures above are the whole turn. */
    models: z.array(z.object({ model: z.string().max(200), inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(), cacheReadTokens: z.number().int().nonnegative(), cacheWriteTokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative().nullable() })).max(20).default([]),
  }),
  /** The message is waiting for a free place (the limit on agents working at once). `position` 1 is next; 0 means it has started. */
  z.object({ kind: z.literal("queued"), position: z.number().int().nonnegative() }),
  /** Belay picked this thread's interrupted turn up again after a restart. */
  z.object({
    kind: z.literal("resumed"), message: z.string().max(400),
    /** Set when a backup agent took the message (T-13): who answers now, so the chat can say "continued on ..." and name the answerer. Absent on a plain resume. */
    continuedOn: z.object({ engine: AgentId, name: z.string().max(120) }).optional(),
  }),
  /** A sub-agent the agent started (Claude Code's Task tool): one row per `id`, updated as it works. `last` is its latest step in words. */
  z.object({ kind: z.literal("subagent"), id: z.string().max(200), name: z.string().max(120), state: z.lazy(() => SubagentState), last: z.string().max(300).nullable() }).extend(SubagentFacts.shape),
  /** One calm plain-words line about what the agent is doing now (B-090). Built from tool names only, never file contents or command output. */
  z.object({ kind: z.literal("narration"), text: z.string().max(200) }),
  /** The turn is over. `error` carries the agent's own words. */
  z.object({
    kind: z.literal("done"), reason: z.enum(["end", "cancelled", "error"]), message: z.string().max(2000).nullable(),
    /** Why a failed turn failed, so the app can offer the right next step. Present only when `reason` is "error". */
    errorKind: z.enum(["login", "usage-limit", "not-started", "other"]).optional(),
    /** The plain sentence the chat shows for a failed turn, written by belayd so every shell says the same thing. */
    friendly: z.string().max(2500).optional(),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEvent>;

/** One line of a saved conversation, in the order it happened. */
export const TranscriptLine = z.object({
  role: z.enum(["you", "agent"]),
  /** On your lines: the id of the turn, which names its checkpoint (Rewind). Absent on old history and on the agent's lines. */
  turnId: z.string().max(16).optional(),
  text: z.string().max(100_000),
  steps: z.array(z.object({ id: z.string().max(200), label: z.string().max(300), status: z.enum(["running", "done", "failed"]), detail: z.string().max(8000).optional() })).max(200),
  /** On a failover note ("X is at its limit, sent to Y"): who answers now, so a reloaded chat shows the same marker as a live one. */
  continuedOn: z.object({ engine: AgentId, name: z.string().max(120) }).optional(),
});
export type TranscriptLine = z.infer<typeof TranscriptLine>;

/** An agent the user added by name and command. Models and modes are what it said in `session/new` (empty until asked). */
export const CustomAgent = z.object({
  id: z.string().regex(/^x-[a-z0-9][a-z0-9-]{0,39}$/),
  name: z.string().min(1).max(60),
  command: z.array(z.string().max(500)).min(1).max(16),
  /** What `initialize` said it can do. */
  resume: z.boolean(),
  models: z.array(z.object({ id: z.string().max(200), name: z.string().max(200) })).max(400),
  modes: z.array(z.object({ id: z.string().max(64), name: z.string().max(64) })).max(16),
  checkedAt: z.string().max(40),
});
export type CustomAgent = z.infer<typeof CustomAgent>;

export const ToolReach = z.enum(["helpers", "terminal", "browser", "computer", "git", "web", "reports", "reminders", "vault", "skills"]);
export type ToolReach = z.infer<typeof ToolReach>;
export const TerminalRow = z.object({ id: z.string().max(12), workspaceId: z.string().max(40), name: z.string().max(40), cwd: z.string().max(500), exit: z.number().int().nullable() });
export type TerminalRow = z.infer<typeof TerminalRow>;

export const AgentRequest = z.discriminatedUnion("type", [
  /** Give the thread's agent a message. `model`, `mode` and `effort` are the agent's own ids (see engines.insight); omitted: leave as they are. */
  z.object({
    type: z.literal("agent.send"), workspaceId: ThreadKey, engine: AgentId, text: z.string().min(1).max(20_000),
    model: z.string().max(200).optional(), mode: z.string().max(64).optional(), effort: Effort.optional(),
    /** Which login of that agent answers (accounts.list). Omitted: the agent's default account. */
    account: z.string().max(40).optional(),
    attachments: z.array(Attachment).max(10).optional(),
    /** Let the routing policy (Settings, Model routing) pick the agent and model for this message. Ignored when a model is chosen. */
    auto: z.boolean().optional(),
  }),
  /**
   * Say something to an agent that may be working. `queue`: it goes after the turn ends normally (at most 5 wait; after Stop or a failure they are
   * handed back, not sent). `interrupt`: the turn is cancelled, waiting cards are refused (never allowed), and once the agent confirms, this goes first.
   * An idle agent just gets it. The other fields are those of `agent.send`; `permission` is its `mode`.
   */
  z.object({
    type: z.literal("agent.steer"), workspaceId: ThreadKey, engine: AgentId, text: z.string().min(1).max(20_000), mode: z.enum(["queue", "interrupt"]),
    model: z.string().max(200).optional(), permission: z.string().max(64).optional(), effort: Effort.optional(), account: z.string().max(40).optional(),
    attachments: z.array(Attachment).max(10).optional(), auto: z.boolean().optional(),
  }),
  /** Take one waiting message out (the chip's remove button). */
  z.object({ type: z.literal("agent.steer.drop"), workspaceId: ThreadKey, id: z.string().max(24) }),
  /** The "/" menu: commands and skills the agent has in this thread's folder. */
  z.object({ type: z.literal("agent.commands"), workspaceId: ThreadKey }),
  /** The "@" menu: files in this thread's folder that match, best first. */
  z.object({ type: z.literal("agent.files"), workspaceId: ThreadKey, query: z.string().max(200) }),
  /** Ask for the context meter now (it is also sent after every turn). */
  z.object({ type: z.literal("agent.context"), workspaceId: ThreadKey }),
  /** Past sessions of this thread, and switching: `sessionId` null starts a fresh one. */
  z.object({ type: z.literal("agent.sessions"), workspaceId: ThreadKey }),
  z.object({ type: z.literal("agent.session.use"), workspaceId: ThreadKey, sessionId: z.string().max(200).nullable() }),
  z.object({ type: z.literal("agent.rules"), workspaceId: ThreadKey }),
  /** Custom level: always allow this exact command line in this thread. */
  z.object({ type: z.literal("agent.rule.add"), workspaceId: ThreadKey, command: z.string().min(1).max(500) }),
  z.object({ type: z.literal("agent.rule.remove"), workspaceId: ThreadKey, ruleId: z.string().max(20) }),
  z.object({ type: z.literal("agent.stop"), workspaceId: ThreadKey }),
  /** Emergency stop: every turn that is running stops, every question Belay raised is refused (never allowed), computer leases end. */
  z.object({ type: z.literal("agent.stopAll") }),
  z.object({ type: z.literal("agent.approve"), workspaceId: ThreadKey, approvalId: z.string().max(64), optionId: z.string().max(200) }),
  /** The saved conversation of a thread, so it is there after a restart. */
  z.object({ type: z.literal("agent.history"), workspaceId: ThreadKey }),
  /** Catch up after a dropped connection (T-46): every event of this workspace after `afterSeq`, in order. Send the `epoch` you last saw; a different one
   *  (belayd restarted) or a gap (the log kept only the newest events) answers `reset: true`, and you reload `agent.history` instead. */
  z.object({ type: z.literal("agent.replay"), workspaceId: ThreadKey, afterSeq: z.number().int().min(0), epoch: z.string().max(40).optional() }),
  /** The approval cards open right now, in every thread. A client that connects late (the app restarted while belayd kept running) asks once, then follows `agent.event`. */
  z.object({ type: z.literal("agent.cards") }),
  /** How many agents may work at once (protects plan rate limits). Messages over the limit wait their turn. */
  z.object({ type: z.literal("agent.limit"), max: z.number().int().min(1) }),
  /** Ask for the load now (it is also pushed whenever it changes). */
  z.object({ type: z.literal("agent.load") }),
  /** Whether a turn a restart cut short is picked up again by itself (default on). */
  z.object({ type: z.literal("agent.resume.set"), on: z.boolean() }),
  /** Start a new workspace from an earlier turn of this thread. `turn` counts the things you said, from 0. `engine` is who continues (default: the same agent).
   *  The new thread opens with the conversation up to that turn, and the first message you send carries a briefing of it. */
  z.object({ type: z.literal("agent.fork"), workspaceId: ThreadKey, turn: z.number().int().min(0).max(1000),
    /** The first words of that message, so a shell whose list has drifted from the saved one (a refused send it still shows) forks the right turn. */
    expect: z.string().max(200).optional(), engine: AgentId.optional(), title: z.string().max(200).optional() }),
  /** The sub-agents this thread's agent started (kept across restarts). */
  z.object({ type: z.literal("agent.subagents"), workspaceId: ThreadKey }),
  /** Carry on this thread with another agent: a fresh session on `engine` whose first message carries a bounded summary (at most 16k characters)
   *  of the conversation, marked as untrusted history. The old session stays readable under `agent.sessions`. Refused while a turn runs. */
  z.object({ type: z.literal("agent.switch"), workspaceId: ThreadKey, engine: AgentId }),
  /** Which reaches agents may use (helpers, terminal, browser, computer, git). */
  z.object({ type: z.literal("tools.config.get") }),
  /** Tool selection for one buddy: `only` offers just `allow`; otherwise everything but `exclude`. Selectors are names, or a prefix ending in `*`. */
  z.object({ type: z.literal("tools.selection.get"), buddy: z.string().max(60) }),
  z.object({ type: z.literal("tools.selection.set"), buddy: z.string().max(60), only: z.boolean(), allow: z.array(z.string().max(101)).max(200), exclude: z.array(z.string().max(101)).max(200) }),
  z.object({ type: z.literal("tools.config.set"), reach: ToolReach, on: z.boolean() }),
  /** The terminals agents have open for a thread, and the latest text of one. */
  z.object({ type: z.literal("terminal.list"), workspaceId: ThreadKey.optional() }),
  z.object({ type: z.literal("terminal.read"), id: z.string().max(12), lines: z.number().int().min(1).max(400).optional() }),
  z.object({ type: z.literal("terminal.close"), id: z.string().max(12) }),
  /** A shell you open yourself in a thread's folder (no card: you are the one typing), and keys you send to one. */
  z.object({ type: z.literal("terminal.open"), workspaceId: ThreadKey, name: z.string().max(40).optional() }),
  z.object({ type: z.literal("terminal.write"), id: z.string().max(12), data: z.string().max(4000) }),
  /** How a workspace's terminals are arranged (tabs and splits). The shell draws it and sends it back as an opaque string; belayd only remembers it
   *  per workspace, so the arrangement is there after a restart. `terminal.open` answers with `terminal.opened`, so the view can place the new shell. */
  z.object({ type: z.literal("terminal.layout.get"), workspaceId: ThreadKey }),
  z.object({ type: z.literal("terminal.layout.set"), workspaceId: ThreadKey, layout: z.string().max(20_000) }),
  /** A real terminal view: `attach` sends what the shell has shown so far (`terminal.replay`), then every byte as it comes (`terminal.data`)
   *  until `detach` or the connection closes. `resize` tells the shell the view's size in characters. */
  z.object({ type: z.literal("terminal.attach"), id: z.string().max(12) }),
  z.object({ type: z.literal("terminal.detach"), id: z.string().max(12) }),
  z.object({ type: z.literal("terminal.resize"), id: z.string().max(12), cols: z.number().int().min(10).max(500), rows: z.number().int().min(2).max(300) }),
  /** The browser tab an agent opened for a thread: its address, title and a current picture (base64 PNG). */
  z.object({ type: z.literal("browser.view"), workspaceId: ThreadKey }),
  /** Move the thread's browser tab yourself: back, forward, reload, or go to an address you typed (http and https only). */
  z.object({ type: z.literal("browser.nav"), workspaceId: ThreadKey, action: z.enum(["back", "forward", "reload", "go"]), url: z.string().max(2000).optional() }),
  /** Take back the Mac: ends a computer lease at once. */
  z.object({ type: z.literal("computer.revoke"), workspaceId: ThreadKey.optional() }),
  /** Take the wheel from the agent (every action it tries is refused) or hand it back. No thread means every thread with a lease. */
  z.object({ type: z.literal("computer.control"), workspaceId: ThreadKey.optional(), take: z.boolean() }),
  z.object({ type: z.literal("agents.custom.list") }),
  /** Add an agent by command. Belay runs it once to check it speaks ACP, and asks it for its models and modes. It installs nothing. */
  z.object({ type: z.literal("agents.custom.add"), name: z.string().min(1).max(60), command: z.string().min(1).max(1000) }),
  z.object({ type: z.literal("agents.custom.refresh"), id: z.string().max(48) }),
  z.object({ type: z.literal("agents.custom.remove"), id: z.string().max(48) }),
]);

export const AgentReply = z.discriminatedUnion("type", [
  /** `seq` counts this workspace's events from 1 and never repeats inside one `epoch` (a new epoch starts each time belayd starts). A client keeps the last
   *  `seq` it applied: a lower or equal one is a duplicate to drop, a jump of more than one means it missed events and asks `agent.replay`. Absent on replies to a request. */
  z.object({ type: z.literal("agent.event"), workspaceId: z.string(), event: AgentEvent, seq: z.number().int().positive().optional(), epoch: z.string().max(40).optional() }),
  /** What a reconnecting app missed. `latest` is the newest `seq` now. `reset` means the app cannot be caught up exactly: reload `agent.history`, then follow `agent.event`. */
  z.object({
    type: z.literal("agent.replay.result"), workspaceId: z.string(), epoch: z.string().max(40), latest: z.number().int().nonnegative(), reset: z.boolean(),
    events: z.array(z.object({ seq: z.number().int().positive(), event: z.lazy(() => AgentEvent) })).max(5000),
  }),
  /** Sent BEFORE the agent clicks or scrolls in the lent window (T-43), so the app can fly its pointer there first. The point is in screen points (top-left origin of the
   *  primary display, y down, any display), already converted from the agent's picture using `shot`; the app never guesses a scale. `pending`: a card is up and the
   *  pointer may fly now; `acting`: allowed, the action runs in a moment; `done` / `refused`: fade the pointer out. Typing and keys have no point. */
  z.object({
    type: z.literal("computer.intent"), workspaceId: z.string(), id: z.string().max(24),
    phase: z.enum(["pending", "acting", "done", "refused"]),
    kind: z.enum(["click", "double", "right", "scroll", "type", "key", "open"]),
    label: z.string().max(80),
    x: z.number().optional(), y: z.number().optional(),
    window: z.object({ app: z.string().max(120), x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
    shot: z.object({ width: z.number().int().positive(), height: z.number().int().positive(), scale: z.number().positive() }).optional(),
    picture: z.object({ x: z.number(), y: z.number() }).optional(),
  }),
  /** The request was not accepted, and why in words. */
  z.object({ type: z.literal("agent.stopAll.result"), stopped: z.number().int().min(0) }),
  /** `errorKind` is set when the agent itself cannot answer (not installed, signed out), so the screen can offer the right next step (T-05). */
  z.object({ type: z.literal("agent.refused"), workspaceId: z.string(), why: z.string().max(400), errorKind: z.enum(["login", "usage-limit", "not-started", "other"]).optional() }),
  z.object({ type: z.literal("agent.commands.result"), workspaceId: z.string(), items: z.array(SlashCommand) }),
  z.object({ type: z.literal("agent.files.result"), workspaceId: z.string(), query: z.string(), items: z.array(z.object({ path: z.string().max(500), dir: z.boolean() })).max(60) }),
  z.object({ type: z.literal("agent.sessions.result"), workspaceId: z.string(), sessions: z.array(SessionRow) }),
  z.object({ type: z.literal("agent.cards.result"), cards: z.array(z.object({ workspaceId: z.string(), event: z.lazy(() => AgentEvent) })).max(200) }),
  z.object({ type: z.literal("agent.history.result"), workspaceId: z.string(), lines: z.array(TranscriptLine) }),
  z.object({ type: z.literal("tools.selection.refused"), why: z.string().max(300) }),
  z.object({ type: z.literal("tools.selection.result"), buddy: z.string().max(60), only: z.boolean(), allow: z.array(z.string()), exclude: z.array(z.string()), tools: z.array(z.string()) }),
  /** How busy the agents are: turns running, the limit, and the threads whose message waits for a place (first in line first). */
  z.object({ type: z.literal("agent.load.result"), running: z.number().int().nonnegative(), limit: z.number().int().min(1).max(16), queued: z.array(z.string().max(40)).max(100), autoResume: z.boolean(),
    /** Each thread's newest turn: `running` is the truth now (a shell that missed a "done" corrects itself from it); `startedAt` is when the turn began, `endedAt` when it ended (null while running). */
    turns: z.array(z.object({ workspaceId: z.string().max(200), running: z.boolean(), startedAt: z.string().max(40), endedAt: z.string().max(40).nullable() })).max(300).default([]) }),
  z.object({ type: z.literal("agent.fork.result"), from: z.string().max(40), workspace: z.lazy(() => Workspace), engine: AgentId, turn: z.number().int().nonnegative() }),
  z.object({ type: z.literal("agent.subagents.result"), workspaceId: z.string(), items: z.array(SubagentRow).max(60) }),
  z.object({ type: z.literal("agent.switch.result"), workspaceId: z.string(), engine: AgentId, from: AgentId.nullable(), summarised: z.number().int().nonnegative() }),
  z.object({ type: z.literal("tools.config.result"), reaches: z.record(ToolReach, z.boolean()) }),
  z.object({ type: z.literal("terminal.list.result"), terminals: z.array(TerminalRow) }),
  z.object({ type: z.literal("terminal.read.result"), id: z.string(), text: z.string().max(100_000), exit: z.number().int().nullable() }),
  z.object({ type: z.literal("terminal.replay"), id: z.string(), data: z.string().max(300_000), exit: z.number().int().nullable() }),
  z.object({ type: z.literal("terminal.data"), id: z.string(), data: z.string().max(300_000) }),
  z.object({ type: z.literal("terminal.opened"), id: z.string(), workspaceId: z.string() }),
  z.object({ type: z.literal("terminal.layout.result"), workspaceId: z.string(), layout: z.string().max(20_000).nullable() }),
  z.object({ type: z.literal("browser.refused"), why: z.string().max(400) }),
  z.object({ type: z.literal("browser.view.result"), workspaceId: z.string(), url: z.string().max(2000).nullable(), title: z.string().max(300).nullable(), png: z.string().nullable() }),
  /** Something an agent's tool did that is worth a line in the activity feed (a terminal opened, a helper started, a commit). */
  z.object({ type: z.literal("tools.activity"), workspaceId: z.string(), kind: ToolReach, title: z.string().max(300), detail: z.string().max(500).nullable() }),
  z.object({ type: z.literal("agents.custom.result"), agents: z.array(CustomAgent) }),
  z.object({ type: z.literal("agents.custom.refused"), why: z.string().max(600) }),
]);
