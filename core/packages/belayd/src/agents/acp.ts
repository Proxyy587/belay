// Any Agent Client Protocol agent, driven over stdio (JSON-RPC, one message per line). This is how the user's own ACP agents plug in:
// Belay is given a command, starts it in the workspace folder, and the agent says which models and modes it has (`configOptions`).
// Strict ACP: no per-vendor workarounds. What an agent lacks, it simply does not offer.
import type { AgentEvent, AgentId } from "@belay/protocol";
import type { Adapter, Proc, Resolved, Sink, Spawn } from "./process";
import { typedSink } from "./errors";
import { acpMcpServers, type McpServerSpec } from "../connectors/connectors";

type Json = Record<string, any>;
type ConfigOption = { id: string; category?: string; currentValue?: string; options?: { value: string; name?: string }[] };

export interface AcpOptions {
  engine: AgentId;
  command: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  spawn: Spawn;
  sink: Sink;
  resume?: string | null;
  /** Belay's own tools as an MCP server (stdio), when the user has them on. */
  mcp?: { name: string; command: string; args: string[]; env: Record<string, string> };
  /** Connectors the user switched on for this buddy, passed beside Belay's own server. */
  connectors?: McpServerSpec[];
  /** The buddy's job description. ACP has no system prompt, so it is put before the first message of each session this adapter opens. */
  instructions?: string;
  /** May this use go ahead with no card? Decided by the buddy's approval level and the safety floor (T-07). Absent: every use asks. */
  auto?: (tool: string, input: Record<string, unknown>, title?: string) => boolean;
  /** The project's policy (T-40): a refusal reason when this use is forbidden outright. It is refused with no card, at every level. */
  deny?: (tool: string, input: Record<string, unknown>) => string | null;
}

/** An ACP tool call as the tool name and input the safety floor understands, or null when Belay cannot tell what it does. */
export function acpUse(call: Json): { tool: string; input: Json } | null {
  const raw = (call.rawInput && typeof call.rawInput === "object" ? call.rawInput : {}) as Json;
  const paths = (Array.isArray(call.locations) ? call.locations : []).map((l: any) => l?.path).filter((p: unknown): p is string => typeof p === "string" && !!p);
  switch (call.kind) {
    case "execute": {
      const c = Array.isArray(raw.command) ? raw.command.join(" ") : raw.command;
      return typeof c === "string" && c ? { tool: "Bash", input: { command: c } } : null;
    }
    case "edit": return paths.length === 1 ? { tool: "Edit", input: { file_path: paths[0] } } : null;
    // Reading a file and fetching a page are judged by the level (rules.ts levelAllows); no path or address means a card.
    case "read": return paths.length === 1 ? { tool: "Read", input: { file_path: paths[0] } } : null;
    case "fetch": { const u = raw.url ?? raw.uri; return typeof u === "string" && u ? { tool: "WebFetch", input: { url: u } } : null; }
    case "delete": return paths.length ? { tool: "Bash", input: { command: `rm ${paths.map((p) => JSON.stringify(p)).join(" ")}` } } : null;
    default: return null;
  }
}

const cap = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : "");

/** Which `authMethods` entry to use when an agent asks for `authenticate`: the cached or interactive login, never an API-key method. */
export function chooseAuthMethod(methods: unknown): string | null {
  if (!Array.isArray(methods)) return null;
  const ids = methods.map((m) => cap((m as Json)?.id, 100)).filter(Boolean);
  const keyed = (id: string) => /api[_.-]?key|secret/i.test(id);
  return ids.find((id) => /cached|login|oauth|browser/i.test(id) && !keyed(id)) ?? ids.find((id) => !keyed(id)) ?? null;
}

export class AcpAdapter implements Adapter {
  private proc: Proc | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 0;
  private pending = new Map<number, { resolve(v: Json): void; reject(e: Error): void }>();
  private approvals = new Map<string, { rpcId: number | string; options: { id: string; allow: boolean }[] }>();
  private session: string | null = null;
  private config: ConfigOption[] = [];
  private announced = false;
  private instructed = false;
  private init: Json = {};
  private turn: { done(): void } | null = null;
  private closed = false;
  private n = 0;

  constructor(private o: AcpOptions) { this.o = { ...o, sink: typedSink(o.sink) }; this.session = o.resume ?? null; }

  sessionId() { return this.session; }

  // ---- JSON-RPC plumbing ----
  private send(o: Json) { this.proc?.write(JSON.stringify({ jsonrpc: "2.0", ...o })); }
  private request(method: string, params: Json): Promise<Json> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }

  private async read(proc: Proc) {
    try {
      for await (const line of proc.lines) {
        let m: Json;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.method && m.id !== undefined) this.incoming(m);
        else if (m.method) this.notification(m);
        else if (m.id !== undefined && this.pending.has(m.id)) {
          const p = this.pending.get(m.id)!;
          this.pending.delete(m.id);
          if (m.error) p.reject(new Error(cap(m.error.message, 600) || "The agent returned an error."));
          else p.resolve(m.result ?? {});
        }
      }
    } finally {
      // The process ended: nothing pending can be answered any more.
      for (const p of this.pending.values()) p.reject(new Error("The agent stopped unexpectedly."));
      this.pending.clear();
      this.approvals.clear();
      this.proc = null;
      this.starting = null;
    }
  }

  // ---- what the agent tells us ----
  private notification(m: Json) {
    if (m.method !== "session/update") return;
    const u = m.params?.update as Json | undefined;
    if (!u) return;
    switch (u.sessionUpdate) {
      case "agent_message_chunk": if (u.content?.type === "text" && u.content.text) this.o.sink({ kind: "text", text: cap(u.content.text, 100_000) }); break;
      case "agent_thought_chunk": if (u.content?.type === "text" && u.content.text) this.o.sink({ kind: "thought", text: cap(u.content.text, 100_000) }); break;
      case "tool_call":
      case "tool_call_update": {
        const id = cap(u.toolCallId, 200);
        if (!id) break;
        const status = u.status === "completed" ? "done" : u.status === "failed" ? "failed" : "running";
        const title = cap(u.title, 300) || (u.sessionUpdate === "tool_call" ? "Used a tool" : "");
        if (title || u.sessionUpdate === "tool_call_update") this.o.sink({ kind: "tool", id, title: title || "Tool", status });
        break;
      }
      case "config_option_update": if (Array.isArray(u.configOptions)) this.config = u.configOptions; break;
      default: break; // plan, commands, mode changes: a later phase
    }
  }

  /** A request from the agent. Only permission is answered; the agent was told we offer no files or terminals. */
  private incoming(m: Json) {
    if (m.method !== "session/request_permission") return this.send({ id: m.id, error: { code: -32601, message: "Belay does not offer that." } });
    const opts = (Array.isArray(m.params?.options) ? m.params.options : []) as Json[];
    const options = opts.slice(0, 8).map((o) => ({ id: cap(o.optionId, 200), label: cap(o.name, 120) || cap(o.optionId, 120), allow: String(o.kind ?? "").startsWith("allow") }));
    if (!options.length) return this.send({ id: m.id, result: { outcome: { outcome: "cancelled" } } });
    const call = (m.params?.toolCall ?? {}) as Json;
    // The level may answer "yes" for a use it recognises (a command, an edit, a delete); anything else, or anything it cannot read, is a card.
    const yes = options.find((x) => x.allow && /once/.test(x.id)) ?? options.find((x) => x.allow);
    const use = acpUse(call);
    if (use && this.o.deny) {
      const no = this.o.deny(use.tool, use.input);
      if (no) {
        // Refused by the project's policy (T-40): choose "reject once" for the agent, or cancel; no card.
        const rej = options.find((x) => !x.allow && /once/.test(x.id)) ?? options.find((x) => !x.allow);
        this.o.sink({ kind: "tool", id: `deny-${++this.n}`, title: "Refused by the project's policy", status: "failed", detail: no });
        return this.send({ id: m.id, result: rej ? { outcome: { outcome: "selected", optionId: rej.id } } : { outcome: { outcome: "cancelled" } } });
      }
    }
    if (yes && use && this.o.auto?.(use.tool, use.input, cap(call.title, 300) || undefined)) return this.send({ id: m.id, result: { outcome: { outcome: "selected", optionId: yes.id } } });
    const id = `ap-${++this.n}`;
    this.approvals.set(id, { rpcId: m.id, options });
    const raw = call.rawInput && typeof call.rawInput === "object" ? JSON.stringify(call.rawInput).slice(0, 500) : null;
    this.o.sink({ kind: "approval", id, title: cap(call.title, 300) || "The agent asks to continue", detail: raw, options });
  }

  resolveApproval(id: string, optionId: string): boolean {
    const a = this.approvals.get(id);
    const opt = a?.options.find((x) => x.id === optionId);
    if (!a || !opt) return false;
    this.approvals.delete(id);
    this.send({ id: a.rpcId, result: { outcome: { outcome: "selected", optionId } } });
    this.o.sink({ kind: "approval.resolved", id, allowed: opt.allow });
    return true;
  }

  // ---- starting ----
  private ensure(): Promise<void> {
    if (this.proc && this.session) return this.starting ?? Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const proc = this.o.spawn(this.o.command, { cwd: this.o.cwd, env: this.o.env });
      this.proc = proc;
      void this.read(proc);
      const init = await this.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
      this.init = init;
      const params = { cwd: this.o.cwd, mcpServers: acpMcpServers(this.o.mcp ?? null, this.o.connectors ?? []) };
      const canResume = Boolean(init.agentCapabilities?.sessionCapabilities?.resume);
      let res: Json | null = null;
      if (this.session && canResume) {
        try { res = await this.request("session/resume", { sessionId: this.session, ...params }); } catch { res = null; }
      }
      if (!res) {
        try {
          res = await this.request("session/new", params);
        } catch (e) {
          // Some agents (Cursor, Grok Build) want `authenticate` first. It uses the login the user already made with the agent's own CLI:
          // Belay passes no key and reads no credential file. Only a "log in again" style method is tried, never an API-key one.
          const method = chooseAuthMethod(init.authMethods);
          if (!method) throw e;
          await this.request("authenticate", { methodId: method });
          res = await this.request("session/new", params);
        }
        this.session = cap(res.sessionId, 200) || null;
      }
      if (Array.isArray(res.configOptions)) this.config = res.configOptions;
    })().catch((e) => { this.proc?.kill(); this.proc = null; this.starting = null; throw e; });
    return this.starting;
  }

  /** Start the agent, let it say what it can do, open a session so it lists its models and modes, and stop it. Used when the user adds an
   * agent or presses refresh: starting a session is the only way ACP agents say which models they have. */
  async probe(timeoutMs = 15_000): Promise<{ resume: boolean; models: { id: string; name: string }[]; modes: { id: string; name: string }[] }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.ensure(),
        new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("It did not answer ACP within 15 seconds. Check the command.")), timeoutMs); }),
      ]);
      const list = (cat: string) => (this.config.find((c) => c.category === cat)?.options ?? []).slice(0, 400).map((o) => ({ id: cap(o.value, 200), name: cap(o.name, 200) || cap(o.value, 200) }));
      return { resume: Boolean(this.init.agentCapabilities?.sessionCapabilities?.resume), models: list("model"), modes: list("mode").map((m) => ({ ...m, id: m.id.slice(0, 64), name: m.name.slice(0, 64) })) };
    } finally {
      if (timer) clearTimeout(timer);
      this.close();
    }
  }

  private current(category: string): string | null {
    return this.config.find((c) => c.category === category)?.currentValue ?? null;
  }

  /** Set a model or mode the agent offers, if it offers it. A value it does not list is ignored, never sent. */
  private async setOption(category: string, value: string | undefined) {
    if (!value || value === this.current(category)) return;
    const opt = this.config.find((c) => c.category === category);
    if (!opt || !opt.options?.some((o) => o.value === value)) return;
    const res = await this.request("session/set_config_option", { sessionId: this.session, configId: opt.id, value });
    if (Array.isArray(res.configOptions)) this.config = res.configOptions;
  }

  // ---- a turn ----
  async prompt(text: string, opts: { model?: string; mode?: string; effort?: string; attachments?: Resolved[] }): Promise<void> {
    const end = (e: Extract<AgentEvent, { kind: "done" }>) => this.o.sink(e);
    if (this.closed) return end({ kind: "done", reason: "error", message: "This session is closed." });
    try {
      await this.ensure();
      await this.setOption("model", opts.model);
      await this.setOption("mode", opts.mode);
      if (!this.announced) {
        this.announced = true;
        this.o.sink({ kind: "started", engine: this.o.engine, model: this.current("model"), mode: this.current("mode"), sessionId: this.session });
      }
      if (this.o.instructions && !this.instructed) { this.instructed = true; text = `${this.o.instructions}\n\n---\n${text}`; }
      const turn = new Promise<void>((resolve) => { this.turn = { done: resolve }; });
      const result = await Promise.race([
        this.request("session/prompt", { sessionId: this.session, prompt: [{ type: "text", text }, ...(opts.attachments ?? []).map((a) => (a.b64 && a.mime?.startsWith("image/") ? { type: "image", data: a.b64, mimeType: a.mime } : { type: "resource_link", uri: `file://${a.path}`, name: a.name }))] }),
        turn.then(() => null),
      ]);
      this.turn = null;
      if (result === null) return end({ kind: "done", reason: "error", message: "The agent stopped unexpectedly." });
      end({ kind: "done", reason: result.stopReason === "cancelled" ? "cancelled" : "end", message: null });
    } catch (e) {
      this.turn = null;
      end({ kind: "done", reason: "error", message: e instanceof Error ? e.message : "The agent failed." });
    }
  }

  cancel() {
    if (!this.session) return;
    // A waiting approval is refused, never left hanging and never allowed.
    for (const [id, a] of this.approvals) {
      this.send({ id: a.rpcId, result: { outcome: { outcome: "cancelled" } } });
      this.o.sink({ kind: "approval.resolved", id, allowed: false });
    }
    this.approvals.clear();
    this.send({ method: "session/cancel", params: { sessionId: this.session } });
  }

  close() {
    this.closed = true;
    this.turn?.done();
    this.proc?.kill();
    this.proc = null;
  }
}
