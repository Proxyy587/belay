// Claude Code, driven as the user's own `claude` over its stream-json protocol (verified 2026-11-30 on 2.1.326): a user message in,
// streaming events out, and with `--permission-prompt-tool=stdio` every tool request arrives as a `can_use_tool` control request that
// only the user's answer settles. One process per workspace, kept between turns so the conversation continues.
import type { AgentEvent } from "@belay/protocol";
import type { Adapter, Proc, Sink, Spawn } from "./process";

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
  /** The `--mcp-config` JSON: Belay's own server and the connectors switched on for this buddy (connectors.ts). */
  mcpConfig?: string | null;
}

/** `mcp__<server>__<tool>`: which server a tool comes from. Belay's own server is `belay`; everything else is a connector. */
export function mcpParts(name: string): { server: string; tool: string } | null {
  const m = /^mcp__([^_].*?)__(.+)$/.exec(name);
  return m ? { server: m[1]!, tool: m[2]! } : null;
}

/** "Read a.ts", "Ran bun test", "Edited a.ts": the verb first, so the row gets the right icon. */
export function toolTitle(name: string, input: Json, cwd = ""): string {
  // Paths inside the workspace read relative to it: "Read src/a.ts", not the whole folder path.
  const rel = (v: string) => (cwd ? v.split(cwd.endsWith("/") ? cwd : cwd + "/").join("") : v);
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
      const m = mcpParts(name);
      if (m?.server === "belay") return `Belay: ${cap(m.tool, 60)}`;
      // A connector's answer is untrusted data from outside Belay: the row says so.
      if (m) return `Connector ${cap(m.server, 40)}: ${cap(m.tool, 60)} (untrusted)`;
      return `Used ${cap(name, 60)}`;
    }
  }
}

export class ClaudeAdapter implements Adapter {
  private proc: Proc | null = null;
  private session: string | null;
  private pending = new Map<string, { resolve(v: Json): void; reject(e: Error): void }>();
  private approvals = new Map<string, { requestId: string; input: Json; connector?: string }>();
  /** Connectors the user allowed for the rest of this chat. Memory only: a new chat asks again. */
  private trusted = new Set<string>();
  private turn: { finish(e: Extract<AgentEvent, { kind: "done" }>): void } | null = null;
  private streamed = new Set<string>();
  private announced = false;
  private mode: string | null;
  private model: string | null;
  private effort: string | null;
  private closed = false;
  /** Set when the user stopped the turn, so whatever the CLI reports afterwards still ends it as cancelled. */
  private stopped = false;
  private n = 0;

  constructor(private o: ClaudeOptions) {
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
      ...(this.o.mcpConfig ? ["--mcp-config", this.o.mcpConfig] : []),
    ];
    const proc = this.o.spawn([this.o.command, ...args], { cwd: this.o.cwd, env: this.o.env });
    this.proc = proc;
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
        if (sub) break;
        const msg = m.message ?? {};
        for (const b of (Array.isArray(msg.content) ? msg.content : []) as Json[]) {
          if (b.type === "tool_use") this.o.sink({ kind: "tool", id: cap(b.id, 200), title: toolTitle(cap(b.name, 80), b.input ?? {}, this.o.cwd), status: "running" });
          // Text arrives as deltas; only a message that streamed none is shown from here, so nothing appears twice.
          else if (b.type === "text" && b.text && !this.streamed.has(String(msg.id))) this.o.sink({ kind: "text", text: cap(b.text, 100_000) });
        }
        break;
      }
      case "user": {
        if (sub) break;
        for (const b of (Array.isArray(m.message?.content) ? m.message.content : []) as Json[]) {
          if (b.type === "tool_result") this.o.sink({ kind: "tool", id: cap(b.tool_use_id, 200), title: "", status: b.is_error ? "failed" : "done" });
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
        this.turn?.finish({ kind: "done", reason: cancelled ? "cancelled" : failed ? "error" : "end", message: failed && !cancelled ? cap(m.result, 1000) || "Claude Code could not finish." : null });
        break;
      }
      default: break;
    }
  }

  private permission(m: Json) {
    const r = m.request as Json;
    const input = (r.input && typeof r.input === "object" ? r.input : {}) as Json;
    const id = `ap-${++this.n}`;
    const mcp = mcpParts(cap(r.tool_name, 80));
    const connector = mcp && mcp.server !== "belay" ? mcp.server : undefined;
    // A connector the user already allowed for this chat is answered by that earlier user choice, nothing else (ADR 0005).
    if (connector && this.trusted.has(connector)) {
      this.write({ type: "control_response", response: { subtype: "success", request_id: String(m.request_id), response: { behavior: "allow", updatedInput: input } } });
      return;
    }
    this.approvals.set(id, { requestId: String(m.request_id), input, connector });
    const args = JSON.stringify(input).slice(0, 400);
    this.o.sink({
      kind: "approval", id, title: toolTitle(cap(r.tool_name, 80), input, this.o.cwd),
      detail: connector ? `Outward: this reaches a connector you added, and what comes back is untrusted. ${args}`.slice(0, 600) : cap(r.description, 600) || null,
      options: [
        { id: "allow", label: "Allow", allow: true },
        ...(connector ? [{ id: "allow-chat", label: "Allow for this chat", allow: true }] : []),
        { id: "deny", label: "Don't allow", allow: false },
      ],
    });
  }

  resolveApproval(id: string, optionId: string): boolean {
    const a = this.approvals.get(id);
    if (!a || (optionId !== "allow" && optionId !== "deny" && !(optionId === "allow-chat" && a.connector))) return false;
    this.approvals.delete(id);
    const allow = optionId !== "deny";
    if (optionId === "allow-chat" && a.connector) this.trusted.add(a.connector);
    this.write({
      type: "control_response",
      response: { subtype: "success", request_id: a.requestId, response: allow ? { behavior: "allow", updatedInput: a.input } : { behavior: "deny", message: "The user did not allow this." } },
    });
    this.o.sink({ kind: "approval.resolved", id, allowed: allow });
    return true;
  }

  async prompt(text: string, opts: { model?: string; mode?: string; effort?: string }): Promise<void> {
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
      this.write({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
      end(await finished);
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
