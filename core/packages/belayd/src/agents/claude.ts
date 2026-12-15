// Claude Code, driven as the user's own `claude` over its stream-json protocol (verified 2026-11-30 on 2.1.326): a user message in,
// streaming events out, and with `--permission-prompt-tool=stdio` every tool request arrives as a `can_use_tool` control request that
// only the user's answer settles. One process per workspace, kept between turns so the conversation continues.
import { check as floorCheck } from "./floor";
import type { AgentEvent } from "@belay/protocol";
import type { Adapter, Proc, Resolved, Sink, Spawn } from "./process";
import { typedSink } from "./errors";
import { isAbsolute, relative } from "node:path";
import { withResetNote } from "./usage-limit";
import { parseClaudeContext } from "./context";
import { claudeMcpConfig,type McpServerSpec } from "../connectors/connectors";
import { subagentName } from "./subagents";

type Json = Record<string, any>;
const cap = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : "");

export interface ClaudeOptions {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
  spawn: Spawn;
  sink: Sink;
  resume?: string | null;
  /** The mode and model the first turn starts with (the CLI's own ids). */
  mode?: string;
  model?: string;
  /** Thinking effort (`--effort`): low, medium, high, xhigh or max. */
  effort?: string;
  /** Belay's own tools, lent to this session as an MCP server. The rope is inside each tool, so they are not asked about twice. */
  mcp?: { name: string; command: string; args: string[]; env: Record<string, string> };
  /** MCP servers the user added (connectors) and switched on for this buddy, passed beside Belay's own. Every tool of theirs asks first. */
  connectors?: McpServerSpec[];
  /** Added to the agent's system prompt (what Belay's tools are for). */
  prompt?: string;
  /** The project's policy (T-40): a refusal reason when this use is forbidden outright. It is refused with no card, at every level. */
  deny?: (tool: string, input: Record<string, unknown>) => string | null;
  /** The policy's deny rules for the CLI's own `--disallowedTools`, so its built-in Read (which never asks) is refused too (UNVERIFIED live). */
  denyRules?: string[];
  /** The user's "Always allow" rules for this workspace (B-042). Absent: every tool use asks. */
  always?: {
    covered(tool: string, input: Record<string, unknown>): boolean;
    /** Words for the card's extra option, or null when this use must always be asked. */
    offer(tool: string, input: Record<string, unknown>): string | null;
    add(tool: string, input: Record<string, unknown>): void;
  };
}

/** "Read a.ts", "Ran bun test", "Edited a.ts": the verb first, so the row gets the right icon. */
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

/** The usage event a Claude Code `result` message carries, or null when it carries nothing. Verified live on one real call: the result has
 *  `model_usage_since_last_result` (this turn only, per model, with `costUSD`) next to a cumulative `modelUsage`. A CLI without the first falls back to
 *  `modelUsage` as given (UNVERIFIED that it is per turn on such a CLI) and then to the top-level `usage` and `total_cost_usd`. */
export function claudeUsage(m: Json, model: string | null): Extract<AgentEvent, { kind: "usage" }> | null {
  const per = (m.model_usage_since_last_result ?? m.modelUsage) as Record<string, Json> | undefined;
  const models = per && typeof per === "object" ? Object.entries(per).slice(0, 20).map(([name, u]) => ({
    model: cap(name, 200), inputTokens: num(u?.inputTokens), outputTokens: num(u?.outputTokens),
    cacheReadTokens: num(u?.cacheReadInputTokens), cacheWriteTokens: num(u?.cacheCreationInputTokens),
    costUsd: typeof u?.costUSD === "number" && u.costUSD >= 0 ? u.costUSD : null,
  })) : [];
  if (models.length) {
    const sum = (k: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens") => models.reduce((a, x) => a + x[k], 0);
    const costs = models.filter((x) => x.costUsd !== null);
    return { kind: "usage", model: models[0]!.model, inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), cacheReadTokens: sum("cacheReadTokens"), cacheWriteTokens: sum("cacheWriteTokens"), costUsd: costs.length ? costs.reduce((a, x) => a + x.costUsd!, 0) : null, models };
  }
  const u = m.usage as Json | undefined;
  if (!u || typeof u !== "object") return null;
  const cost = typeof m.total_cost_usd === "number" && m.total_cost_usd >= 0 ? m.total_cost_usd : null;
  return { kind: "usage", model, inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens), cacheReadTokens: num(u.cache_read_input_tokens), cacheWriteTokens: num(u.cache_creation_input_tokens), costUsd: cost, models: [] };
}

export function toolTitle(name: string, input: Json, cwd = ""): string {
  // Paths inside the workspace read relative to it: "Read src/a.ts", not the whole folder path.
  const rel = (v: string) => (cwd ? v.split(cwd.endsWith("/") || cwd.endsWith("\\") ? cwd : cwd + (cwd.includes("\\") ? "\\" : "/")).join("") : v);
  const one = (v: unknown) => cap(typeof v === "string" ? rel(v).replace(/\s+/g, " ").trim() : "", 120);
  switch (name) {
    case "Read": return `Read ${one(input.file_path)}`.trim();
    case "Write": return `Wrote ${one(input.file_path)}`.trim();
    case "Edit": case "MultiEdit": case "NotebookEdit": return `Edited ${one(input.file_path ?? input.notebook_path)}`.trim();
    case "Bash": return `Ran ${one(input.command)}`.trim();
    case "Grep": case "Glob": return `Searched ${one(input.pattern)}`.trim();
    case "WebFetch": return `Browsed ${one(input.url)}`.trim();
    case "WebSearch": return `Searched the web for ${one(input.query)}`.trim();
    case "Task": case "Agent": return `Started a sub-agent: ${one(input.description)}`.trim();
    default: {
      const own = belayToolTitle(name, input);
      if (own) return own;
      // A connector's answer is untrusted data from outside Belay: the row says so.
      const m = mcpParts(name);
      if (m) return `Connector ${cap(m.server, 40)}: ${cap(m.tool, 60)} (untrusted)`;
      return `Used ${cap(name, 60)}`;
    }
  }
}

/** The input of a tool call as words to open under its row: a command, an edit as a diff, or the arguments. */
export function toolInput(name: string, input: Json): string {
  const lines = (v: unknown, prefix: string, n = 40) => (typeof v === "string" ? v.split("\n").slice(0, n).map((l) => prefix + l).join("\n") : "");
  switch (name) {
    case "Bash": return cap(input.command, 3000);
    case "Edit": return `${cap(input.file_path, 300)}\n${lines(input.old_string, "- ")}\n${lines(input.new_string, "+ ")}`;
    case "MultiEdit": return `${cap(input.file_path, 300)}\n${(Array.isArray(input.edits) ? (input.edits as Json[]).slice(0, 6) : []).map((e) => `${lines(e.old_string, "- ", 12)}\n${lines(e.new_string, "+ ", 12)}`).join("\n···\n")}`;
    case "Write": return `${cap(input.file_path, 300)}\n${lines(input.content, "+ ", 40)}`;
    case "Read": case "NotebookEdit": return cap(input.file_path ?? input.notebook_path, 300);
    default: { try { return cap(JSON.stringify(input, null, 1), 1500); } catch { return ""; } }
  }
}
const resultText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (b && typeof b === "object" && (b as Json).type === "text" ? String((b as Json).text ?? "") : (b && typeof b === "object" && (b as Json).type === "image" ? "[picture]" : ""))).join("\n") : "";

/** The write_report tool says "Saved <file> (N bytes) in the Reports folder."; the chat shows the file as a card from "Saved report <file>". */
export function savedReportTitle(resultText: string): string | null {
  const m = /^Saved (\S+) \(\d+ bytes\)/.exec(resultText.trim());
  return m ? `Saved report ${m[1]}` : null;
}

/** Belay's own tools read as sentences: "Started a helper: fix the tests", "Opened https://…". */
export function belayToolTitle(name: string, input: Json): string | null {
  const m = /^mcp__belay__(.+)$/.exec(name);
  if (!m) return null;
  const one = (v: unknown, n = 100) => cap(typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "", n);
  switch (m[1]) {
    case "spawn_agent": return `Started a helper: ${one(input.title)}`;
    case "wait_agent": return "Waited for a helper";
    case "read_agent": return "Read a helper's work";
    case "message_agent": return "Messaged a helper";
    case "stop_agent": return "Stopped a helper";
    case "list_agents": return "Listed helpers";
    case "terminal_open": return "Opened a terminal";
    case "terminal_run": return `Ran ${one(input.command)} in a terminal`;
    case "terminal_send": return `Typed ${one(input.text)} in a terminal`;
    case "terminal_read": return "Read a terminal";
    case "terminal_wait": return "Waited on a terminal";
    case "terminal_close": return "Closed a terminal";
    case "browser_open": case "browser_navigate": return `Opened ${one(input.url)} in the browser`;
    case "browser_read": return "Read the page";
    case "browser_screenshot": return "Took a screenshot of the page";
    case "browser_click": return `Clicked ${one(input.selector ?? input.text) || "the page"}`;
    case "browser_type": return `Typed in ${one(input.selector) || "the page"}`;
    case "browser_eval": return "Ran a script in the page";
    case "browser_console": return "Read the page's console";
    case "browser_close": return "Closed the browser tab";
    case "computer_screenshot": return "Looked at the screen";
    case "computer_click": return `Clicked at ${input.x}, ${input.y}`;
    case "computer_type": return `Typed ${one(input.text, 60)}`;
    case "computer_key": return `Pressed ${one(input.key, 30)}`;
    case "computer_scroll": return "Scrolled";
    case "computer_open_app": return `Opened ${one(input.name, 60)}`;
    case "computer_windows": return "Listed windows";
    case "git_status": return "Checked git status";
    case "git_diff": return "Read the diff";
    case "git_commit": return `Committed: ${one(input.message, 80)}`;
    case "git_push": return "Pushed the branch";
    case "remember": return "Suggested a note";
    case "handoff": return `Handed work to ${one(input.to, 24)}`;
    case "git_pr": return `Opened a pull request: ${one(input.title, 80)}`;
    default: return `Used ${cap(m[1], 40)}`;
  }
}

/** `mcp__<server>__<tool>`: which server a tool comes from. Belay's own server is `belay`; everything else is a connector. */
export function mcpParts(name: string): { server: string; tool: string } | null {
  const m = /^mcp__([^_].*?)__(.+)$/.exec(name);
  return m ? { server: m[1]!, tool: m[2]! } : null;
}

export class ClaudeAdapter implements Adapter {
  private proc: Proc | null = null;
  private session: string | null;
  private pending = new Map<string, { resolve(v: Json): void; reject(e: Error): void }>();
  private approvals = new Map<string, { floor?: boolean; requestId: string; input: Json; tool?: string; connector?: string; sub?: string; ask?: { questions: Json[]; i: number; answers: Record<string, string>; labels: string[] } }>();
  /** Connectors the user allowed for the rest of this chat. Memory only: a new chat asks again. */
  private trusted = new Set<string>();
  private turn: { finish(e: Extract<AgentEvent, { kind: "done" }>): void } | null = null;
  private streamed = new Set<string>();
  private syntheticText = "";
  /** Sub-agents started this session: the Task tool call's id and the name its row shows. */
  private subs = new Map<string, string>();
  /** What was seen of each sub-agent: its own tool calls, the files they named, and when it started. Only counted from what really arrived. */
  private subStats = new Map<string, { calls: number; files: string[]; startedAt: string }>();
  private announced = false;
  private mode: string | null;
  private model: string | null;
  private effort: string | null;
  private closed = false;
  /** Set when the user stopped the turn, so whatever the CLI reports afterwards still ends it as cancelled. */
  private stopped = false;
  private n = 0;
  /** What each tool call was given, kept until its result arrives so the row can show both. */
  private inputs = new Map<string, string>();
  private toolNames = new Map<string, string>();
  private cmds: { name: string; description: string; hint: string | null }[] = [];

  constructor(private o: ClaudeOptions) {
    this.o = { ...o, sink: typedSink(o.sink) };
    this.session = o.resume ?? null;
    this.mode = o.mode ?? null;
    this.model = o.model ?? null;
    this.effort = o.effort ?? null;
  }

  sessionId() { return this.session; }

  private write(o: Json) { this.proc?.write(JSON.stringify(o)); }

  private control(request: Json): Promise<Json> {
    return new Promise((resolve, reject) => {
      const id = `bc-${++this.n}`;
      this.pending.set(id, { resolve, reject });
      this.write({ type: "control_request", request_id: id, request });
    });
  }

  private start() {
    if (this.proc) return;
    const args = [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--permission-mode", this.mode ?? "manual", "--permission-prompt-tool=stdio",
      ...(this.model ? ["--model", this.model] : []),
      ...(this.effort ? ["--effort", this.effort] : []),
      ...(this.session ? ["--resume", this.session] : []),
      ...(this.o.mcp || this.o.connectors?.length ? ["--mcp-config", claudeMcpConfig(this.o.mcp ?? null, this.o.connectors ?? [])] : []),
      // Belay's own tools carry the rope themselves; connectors are not listed here, so each of their tools asks.
      ...(this.o.mcp ? ["--allowedTools", `mcp__${this.o.mcp.name}`] : []),
      ...(this.o.denyRules?.length ? ["--disallowedTools", ...this.o.denyRules] : []),
      ...(this.o.prompt ? ["--append-system-prompt", this.o.prompt] : []),
    ];
    const proc = this.o.spawn([this.o.command, ...args], { cwd: this.o.cwd, env: this.o.env });
    this.proc = proc;
    // The agent says what commands and skills it has (for the "/" menu). Asked once per process; a failure just means no menu.
    void this.control({ subtype: "initialize" }).then((r) => {
      const list = Array.isArray(r.commands) ? (r.commands as Json[]) : [];
      this.cmds = list.slice(0, 600).map((c) => ({ name: cap(c.name, 120), description: cap(c.description, 400), hint: c.argumentHint ? cap(c.argumentHint, 120) : null })).filter((c) => c.name);
      if (this.cmds.length) this.o.sink({ kind: "commands", items: this.cmds });
    }).catch(() => undefined);
    void (async () => {
      let code = 0;
      try { for await (const line of proc.lines) this.handle(line); } catch { /* ended */ }
      code = await proc.exited.catch(() => 1);
      if (this.proc !== proc) return; // replaced on purpose (a new effort) or closed: nothing to report
      for (const p of this.pending.values()) p.reject(new Error("Claude Code stopped."));
      this.pending.clear();
      this.approvals.clear();
      this.proc = null;
      this.turn?.finish({ kind: "done", reason: "error", message: `Claude Code stopped unexpectedly (exit ${code}).` });
    })();
  }

  private handle(line: string) {
    let m: Json;
    try { m = JSON.parse(line); } catch { return; }
    const sub = m.parent_tool_use_id ?? null; // work inside a sub-agent is a later phase
    switch (m.type) {
      case "system":
        if (m.subtype === "compact_boundary") this.o.sink({ kind: "compacted" });
        if (m.subtype === "init") {
          this.session = cap(m.session_id, 200) || this.session;
          this.mode = cap(m.permissionMode, 64) || this.mode;
          this.model = cap(m.model, 200) || this.model;
          if (!this.announced) {
            this.announced = true;
            this.o.sink({ kind: "started", engine: "claude", model: this.model, mode: this.mode, sessionId: this.session });
          }
        }
        break;
      case "stream_event": {
        if (sub) break;
        const e = m.event ?? {};
        if (e.type === "message_start" && e.message?.id) this.streamed.add(String(e.message.id));
        if (e.type === "content_block_delta") {
          if (e.delta?.type === "text_delta" && e.delta.text) this.o.sink({ kind: "text", text: cap(e.delta.text, 100_000) });
          if (e.delta?.type === "thinking_delta" && e.delta.thinking) this.o.sink({ kind: "thought", text: cap(e.delta.thinking, 100_000) });
        }
        break;
      }
      case "assistant": {
        // Work inside a sub-agent is not shown as the agent's own rows: it becomes the sub-agent's one latest line.
        if (sub) {
          const name = this.subs.get(String(sub));
          if (name) for (const b of (Array.isArray(m.message?.content) ? m.message.content : []) as Json[]) {
            if (b.type === "tool_use") {
              const st = this.subStats.get(cap(sub, 200));
              if (st) { st.calls++; const f = typeof b.input?.file_path === "string" ? this.relPath(b.input.file_path) : null; if (f && !st.files.includes(f) && st.files.length < 12) st.files.push(f); }
              this.o.sink({ kind: "subagent", id: cap(sub, 200), name, state: "running", last: cap(toolTitle(cap(b.name, 80), b.input ?? {}, this.o.cwd), 300), ...this.subFacts(cap(sub, 200)) });
            }
          }
          break;
        }
        const msg = m.message ?? {};
        for (const b of (Array.isArray(msg.content) ? msg.content : []) as Json[]) {
          if (b.type === "tool_use") {
            const detail = toolInput(cap(b.name, 80), b.input ?? {});
            this.inputs.set(cap(b.id, 200), detail);
            this.toolNames.set(cap(b.id, 200), cap(b.name, 80));
            if (this.toolNames.size > 400) this.toolNames.delete(this.toolNames.keys().next().value!);
            if (this.inputs.size > 400) this.inputs.delete(this.inputs.keys().next().value!);
            this.o.sink({ kind: "tool", id: cap(b.id, 200), title: toolTitle(cap(b.name, 80), b.input ?? {}, this.o.cwd), status: "running", ...(detail ? { detail } : {}) });
            if (b.name === "Task" || b.name === "Agent") {
              const name = subagentName(b.input ?? {});
              this.subs.set(cap(b.id, 200), name);
              if (this.subs.size > 200) this.subs.delete(this.subs.keys().next().value!);
              const d = typeof b.input?.description === "string" ? cap(b.input.description.replace(/\s+/g, " ").trim(), 300) : "";
              this.subStats.set(cap(b.id, 200), { calls: 0, files: [], startedAt: new Date().toISOString() });
              if (this.subStats.size > 200) this.subStats.delete(this.subStats.keys().next().value!);
              this.o.sink({ kind: "subagent", id: cap(b.id, 200), name, state: "running", last: d || null, ...this.subFacts(cap(b.id, 200)) });
            }
          }
          // Text arrives as deltas; only a message that streamed none is shown from here, so nothing appears twice.
          // A made-up message (model "<synthetic>") carries Claude Code's own error words; it is held and shown only if the turn then does not fail.
          else if (b.type === "text" && b.text && msg.model === "<synthetic>") this.syntheticText += cap(b.text, 10_000);
          else if (b.type === "text" && b.text && !this.streamed.has(String(msg.id))) this.o.sink({ kind: "text", text: cap(b.text, 100_000) });
        }
        break;
      }
      case "user": {
        if (sub) break;
        for (const b of (Array.isArray(m.message?.content) ? m.message.content : []) as Json[]) {
          if (b.type === "tool_result") {
            const id = cap(b.tool_use_id, 200);
            const out = cap(resultText(b.content), 3500).trim();
            const input = this.inputs.get(id) ?? "";
            this.inputs.delete(id);
            const wasReport = this.toolNames.get(id) === "mcp__belay__write_report";
            this.toolNames.delete(id);
            const saved = wasReport && !b.is_error ? savedReportTitle(out) : null;
            const detail = [input, out && (input ? "\n— result —\n" + out : out)].filter(Boolean).join("\n").slice(0, 8000);
            this.o.sink({ kind: "tool", id, title: saved ?? "", status: b.is_error ? "failed" : "done", ...(detail ? { detail } : {}) });
            const subName = this.subs.get(id);
            if (subName) {
              // Its final report is the tool result's text. Tokens only when the CLI said (UNVERIFIED field name `tool_use_result.totalTokens`).
              const report = cap(resultText(b.content), 8000).trim();
              const tr = (m.tool_use_result ?? m.toolUseResult) as Json | undefined;
              const tokens = typeof tr?.totalTokens === "number" && Number.isFinite(tr.totalTokens) && tr.totalTokens >= 0 ? Math.round(tr.totalTokens) : null;
              this.o.sink({ kind: "subagent", id, name: subName, state: b.is_error ? "failed" : "done", last: cap(out.split("\n").find((l) => l.trim()) ?? "", 300) || null, ...this.subFacts(id), report: report || null, tokens, endedAt: new Date().toISOString() });
            }
          }
        }
        break;
      }
      case "control_request":
        if (m.request?.subtype === "can_use_tool") this.permission(m);
        break;
      case "control_response": {
        const r = m.response ?? {};
        const p = this.pending.get(r.request_id);
        if (!p) break;
        this.pending.delete(r.request_id);
        if (r.subtype === "error") p.reject(new Error(cap(r.error, 300) || "Claude Code refused that."));
        else p.resolve(r.response ?? {});
        break;
      }
      case "result": {
        const failed = m.is_error === true || (typeof m.subtype === "string" && m.subtype.startsWith("error"));
        const cancelled = this.stopped;
        if (this.syntheticText && !failed) this.o.sink({ kind: "text", text: this.syntheticText });
        this.syntheticText = "";
        const used = claudeUsage(m, this.model);
        if (used) this.o.sink(used);
        this.turn?.finish({ kind: "done", reason: cancelled ? "cancelled" : failed ? "error" : "end", message: failed && !cancelled ? withResetNote(cap(m.result, 1000) || "Claude Code could not finish.") : null });
        break;
      }
      default: break;
    }
  }

  /** The agent asked you a question (its AskUserQuestion tool): each question is a card with its options, answered one after another. */
  private question(requestId: string, input: Json) {
    const questions = (Array.isArray(input.questions) ? (input.questions as Json[]) : []).filter((q) => q && typeof q.question === "string" && Array.isArray(q.options) && q.options.length).slice(0, 4);
    if (!questions.length) return false;
    this.askNext(requestId, input, { questions, i: 0, answers: {}, labels: [] });
    return true;
  }
  private askNext(requestId: string, input: Json, ask: { questions: Json[]; i: number; answers: Record<string, string>; labels: string[] }) {
    const q = ask.questions[ask.i]!;
    const opts = (q.options as Json[]).slice(0, 7);
    const id = `aq-${++this.n}`;
    ask.labels = opts.map((o) => cap(o.label, 120));
    this.approvals.set(id, { requestId, input, ask });
    this.o.sink({
      kind: "approval", id, title: cap(q.question, 300),
      detail: opts.map((o) => `${cap(o.label, 120)}${o.description ? `: ${cap(o.description, 200)}` : ""}`).join("\n").slice(0, 1500) + (q.multiSelect ? "\n(Pick the main one; say more in your next message.)" : ""),
      options: [...opts.map((o, i) => ({ id: `o${i}`, label: ask.labels[i]!, allow: true })), { id: "skip", label: "Skip the question", allow: false }],
    });
  }

  private permission(m: Json) {
    const r = m.request as Json;
    const input = (r.input && typeof r.input === "object" ? r.input : {}) as Json;
    if (r.tool_name === "AskUserQuestion" && this.question(String(m.request_id), input)) return;
    // The project's policy (T-40) refuses outright: no card, whatever the level.
    const refused = typeof r.tool_name === "string" ? this.o.deny?.(r.tool_name, input) : null;
    if (refused) {
      this.o.sink({ kind: "tool", id: `deny-${++this.n}`, title: "Refused by the project's policy", status: "failed", detail: refused });
      this.write({ type: "control_response", response: { subtype: "success", request_id: String(m.request_id), response: { behavior: "deny", message: refused } } });
      return;
    }
    const mcp = mcpParts(cap(r.tool_name, 80));
    const connector = mcp && mcp.server !== "belay" ? mcp.server : undefined;
    // The money and message floor (T-34, ADR 0050): paying, buying, sending and posting always get their own card. No earlier "allow for this
    // chat", no "Always" rule and no remembered grant can answer it, and the card offers none.
    const floor = floorCheck({ tool: cap(r.tool_name, 120), command: typeof input.command === "string" ? input.command : undefined });
    // A connector the user already allowed for this chat is answered by that earlier user choice, nothing else (ADR 0005). Always-rules never cover a connector.
    if (!floor && connector && this.trusted.has(connector)) {
      this.write({ type: "control_response", response: { subtype: "success", request_id: String(m.request_id), response: { behavior: "allow", updatedInput: input } } });
      return;
    }
    // A use the user already said "always" to is allowed without a card; the tool row still shows it.
    if (!floor && !connector && typeof r.tool_name === "string" && this.o.always?.covered(r.tool_name, input)) {
      this.write({ type: "control_response", response: { subtype: "success", request_id: String(m.request_id), response: { behavior: "allow", updatedInput: input } } });
      return;
    }
    const id = `ap-${++this.n}`;
    // A sub-agent's request names it, so the card says whose it is. Where Claude Code puts the parent id is UNVERIFIED live: both places are read.
    const parent = typeof r.parent_tool_use_id === "string" ? r.parent_tool_use_id : typeof m.parent_tool_use_id === "string" ? m.parent_tool_use_id : null;
    const subName = parent ? this.subs.get(cap(parent, 200)) : undefined;
    this.approvals.set(id, { floor: !!floor, requestId: String(m.request_id), input, tool: typeof r.tool_name === "string" ? r.tool_name : undefined, connector, ...(subName && parent ? { sub: cap(parent, 200) } : {}) });
    if (subName && parent) this.o.sink({ kind: "subagent", id: cap(parent, 200), name: subName, state: "waiting", last: "waiting for your answer" });
    if (r.tool_name === "ExitPlanMode" && typeof input.plan === "string") {
      this.o.sink({ kind: "approval", id, title: "Approve this plan?", detail: cap(input.plan, 8000), options: [{ id: "allow", label: "Approve and start", allow: true }, { id: "deny", label: "Keep planning", allow: false }] });
      return;
    }
    const offer = !floor && !connector && typeof r.tool_name === "string" ? this.o.always?.offer(r.tool_name, input) : null;
    this.o.sink({
      kind: "approval", id, title: cap(`${subName ? `${subName}: ` : ""}${floor ? `${floor.title}: ` : ""}${toolTitle(cap(r.tool_name, 80), input, this.o.cwd)}`, 300),
      detail: floor ? `${floor.why} ${cap(r.description, 300)}`.trim().slice(0, 600) : connector ? `Outward: this reaches a connector you added, and what comes back is untrusted. ${JSON.stringify(input).slice(0, 400)}`.slice(0, 600) : cap(r.description, 600) || null,
      options: [
        { id: "allow", label: "Allow", allow: true },
        ...(connector && !floor ? [{ id: "allow-chat", label: "Allow for this chat", allow: true }] : []),
        ...(offer ? [{ id: "always", label: `Always allow: ${offer.toLowerCase()}`, allow: true }] : []),
        { id: "deny", label: "Don't allow", allow: false },
      ],
    });
  }

  resolveApproval(id: string, optionId: string): boolean {
    const a = this.approvals.get(id);
    if (a?.ask) {
      const ask = a.ask;
      const idx = /^o(\d)$/.exec(optionId)?.[1];
      if (optionId !== "skip" && (idx === undefined || ask.labels[Number(idx)] === undefined)) return false;
      this.approvals.delete(id);
      this.o.sink({ kind: "approval.resolved", id, allowed: optionId !== "skip" });
      if (optionId === "skip") {
        this.write({ type: "control_response", response: { subtype: "success", request_id: a.requestId, response: { behavior: "deny", message: "The user skipped the question." } } });
        return true;
      }
      ask.answers[String(ask.questions[ask.i]!.question)] = ask.labels[Number(idx)]!;
      if (ask.i + 1 < ask.questions.length) { this.askNext(a.requestId, a.input, { ...ask, i: ask.i + 1 }); return true; }
      this.write({ type: "control_response", response: { subtype: "success", request_id: a.requestId, response: { behavior: "allow", updatedInput: { ...a.input, answers: ask.answers } } } });
      return true;
    }
    if (!a || (optionId !== "allow" && optionId !== "deny" && optionId !== "always" && !(optionId === "allow-chat" && a.connector))) return false;
    // A made-up "remember this" answer to a payment or message card is refused, not read as a plain allow.
    if (a.floor && (optionId === "always" || optionId === "allow-chat")) return false;
    // "always" is only honoured for a use that was offered it, so a made-up option id cannot create a rule.
    if (optionId === "always" && !(a.tool && this.o.always?.offer(a.tool, a.input))) return false;
    this.approvals.delete(id);
    const allow = optionId !== "deny";
    if (optionId === "always") this.o.always!.add(a.tool!, a.input);
    if (optionId === "allow-chat" && a.connector) this.trusted.add(a.connector);
    this.write({
      type: "control_response",
      response: { subtype: "success", request_id: a.requestId, response: allow ? { behavior: "allow", updatedInput: a.input } : { behavior: "deny", message: "The user did not allow this." } },
    });
    this.o.sink({ kind: "approval.resolved", id, allowed: allow });
    const subName = a.sub ? this.subs.get(a.sub) : undefined;
    if (a.sub && subName) this.o.sink({ kind: "subagent", id: a.sub, name: subName, state: "running", last: allow ? "carrying on" : "told no" });
    return true;
  }

  commands() { return this.cmds; }

  /** A path as the sub-agent's tool named it, shown relative to the folder when it is inside it. */
  private relPath(p: string): string | null {
    const s = cap(p, 1000);
    if (!s) return null;
    if (!isAbsolute(s)) return s;
    const rel = relative(this.o.cwd, s);
    return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : s;
  }

  private subFacts(id: string): { toolCalls?: number; files?: string[]; startedAt?: string } {
    const st = this.subStats.get(id);
    return st ? { toolCalls: st.calls, files: [...st.files], startedAt: st.startedAt } : {};
  }

  /** How full the context window is, and what the session has cost so far. Asked of the CLI itself; nothing is estimated here. */
  async refreshContext(): Promise<void> {
    if (!this.proc || this.closed) return;
    try {
      const u = await this.control({ subtype: "get_context_usage" });
      const cost = await this.control({ subtype: "get_session_cost" }).catch(() => ({} as Json));
      const used = Number(u.totalTokens), max = Number(u.maxTokens);
      if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) return;
      const auto = Number(u.autoCompactThreshold);
      this.o.sink({
        kind: "context", used: Math.round(used), max: Math.round(max), percent: Math.min(100, Math.max(0, (used / max) * 100)),
        cost: typeof cost.text === "string" ? cap(cost.text.split("\n")[0]?.replace(/\s+/g, " ").trim(), 400) || null : null,
        autoCompactAt: Number.isFinite(auto) && auto > 0 ? Math.round(auto) : null,
      });
    } catch { /* the meter is optional */ }
  }

  /** The CLI's own breakdown of its context window. Null when it is not running or does not answer. */
  async contextBreakdown(who: { id: string; engine: string }) {
    if (!this.proc || this.closed) return null;
    try {
      // A CLI that is busy or does not answer must not hold the panel: give up after 4 s.
      const raw = await Promise.race([this.control({ subtype: "get_context_usage" }), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      return raw ? parseClaudeContext(raw, { ...who, model: this.model }) : null;
    } catch { return null; }
  }

  async prompt(text: string, opts: { model?: string; mode?: string; effort?: string; attachments?: Resolved[] }): Promise<void> {
    const end = (e: Extract<AgentEvent, { kind: "done" }>) => this.o.sink(e);
    if (this.closed) return end({ kind: "done", reason: "error", message: "This session is closed." });
    try {
      if (opts.mode && !this.proc) this.mode = opts.mode;
      if (opts.model && !this.proc) this.model = opts.model;
      // Effort is a start-up setting of the CLI. Changing it between turns restarts the process on the same session, so the conversation
      // continues (UNVERIFIED live: covered by a spec fake only).
      if (opts.effort && opts.effort !== this.effort) {
        this.effort = opts.effort;
        if (this.proc && this.session) this.restart();
      }
      this.start();
      // A running process takes a new mode or model by control request, so the conversation continues.
      if (this.announced && opts.mode && opts.mode !== this.mode) { await this.control({ subtype: "set_permission_mode", mode: opts.mode }); this.mode = opts.mode; }
      if (this.announced && opts.model && opts.model !== this.model) { await this.control({ subtype: "set_model", model: opts.model }); this.model = opts.model; }
      this.stopped = false;
      const finished = new Promise<Extract<AgentEvent, { kind: "done" }>>((resolve) => { this.turn = { finish: (e) => { this.turn = null; resolve(e); } }; });
      // Pictures go as image blocks; every attachment is also named in the text so the agent can open the file itself.
      const att = opts.attachments ?? [];
      const content: Json[] = att.filter((a) => a.b64 && a.mime?.startsWith("image/")).map((a) => ({ type: "image", source: { type: "base64", media_type: a.mime, data: a.b64 } }));
      const named = att.length ? `\n\nAttached files (open them with your tools if you need them):\n${att.map((a) => `- ${a.path}`).join("\n")}` : "";
      content.push({ type: "text", text: text + named });
      this.write({ type: "user", message: { role: "user", content } });
      end(await finished);
      void this.refreshContext();
    } catch (e) {
      this.turn = null;
      end({ kind: "done", reason: "error", message: e instanceof Error ? e.message : "Claude Code failed." });
    }
  }

  /** Stop the process between turns so the next start picks up new settings, and resumes the same session. */
  private restart() {
    const old = this.proc;
    this.proc = null;
    for (const p of this.pending.values()) p.reject(new Error("Claude Code restarted."));
    this.pending.clear();
    this.approvals.clear();
    old?.kill();
  }

  cancel() {
    // A waiting approval is refused, never left hanging and never allowed.
    for (const [id, a] of this.approvals) {
      this.write({ type: "control_response", response: { subtype: "success", request_id: a.requestId, response: { behavior: "deny", message: "Stopped by the user.", interrupt: true } } });
      this.o.sink({ kind: "approval.resolved", id, allowed: false });
    }
    this.approvals.clear();
    this.stopped = true;
    void this.control({ subtype: "interrupt" }).catch(() => undefined);
  }

  close() {
    this.closed = true;
    this.turn?.finish({ kind: "done", reason: "cancelled", message: null });
    this.proc?.kill();
    this.proc = null;
  }
}
