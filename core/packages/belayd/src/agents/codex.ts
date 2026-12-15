// Codex, driven as the user's own `codex app-server` (JSON-RPC 2.0 over stdio, one message per line). One process per workspace, kept
// between turns. The method and field names below follow the frames Paradev recorded from a real Codex 0.143 run (MIT, read in refs/paradev,
// packages/chat-runtime/src/harness/codex); they are re-implemented here, not copied. Checked against a real Codex 0.177.4 on 2026-12-13
// (T-02): chat, streaming, approvals, Stop, resume and the signed-out error; see codex.real.test.ts and e2e/live-codex.ts. Still UNVERIFIED
// live: a real usage-limit frame, the `effort` field, and the `config` (MCP) field on thread/start.
//
// Safety (ADR 0005, 0004): approval policy is never "never" and the sandbox is never "danger-full-access", so a command or edit that
// needs leave arrives as a request that only the user's answer settles; stopping refuses it. No credential file is read: the login is the
// user's own CODEX_HOME, chosen by the manager.
import { check as floorCheck } from "./floor";
import type { AgentEvent } from "@belay/protocol";
import type { Adapter, Proc, Resolved, Sink, Spawn } from "./process";
import { typedSink } from "./errors";
import { relativeTo } from "../platform/pathutil";
import { codexMcpConfig, type McpServerSpec } from "../connectors/connectors";

type Json = Record<string, any>;
const cap = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : "");
/** The files of a Codex change list, whichever shape it came in: [{path}], ["path"], or a { path: change } map (older Codex builds). */
export function changePaths(v: unknown): string[] {
  const one = (c: unknown) => (typeof c === "string" ? c : c && typeof c === "object" ? (c as Json).path ?? (c as Json).file ?? (c as Json).filePath : undefined);
  const raw = Array.isArray(v) ? v.map(one) : v && typeof v === "object" ? Object.keys(v) : [];
  return raw.filter((x): x is string => typeof x === "string" && x.length > 0).map((x) => x.slice(0, 500)).slice(0, 20);
}
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

/** The oldest Codex whose app-server frames were seen (Paradev's recorded run). Older ones are refused with a plain sentence. */
export const MIN_CODEX_VERSION = "0.143.0";
export function parseCodexVersion(userAgent: string): string | null {
  return userAgent.match(/\/(\d+\.\d+\.\d+)/)?.[1] ?? null;
}
export function atLeast(version: string | null, min: string): boolean {
  if (!version) return false;
  const a = version.split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < b.length; i++) { if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]!; }
  return true;
}

/** How each mode Belay offers maps to Codex's own approval policy and sandbox. Neither "never" nor full access is offered in chat. */
export const CODEX_POLICY: Record<string, { approvalPolicy: string; sandbox: string }> = {
  "read-only": { approvalPolicy: "on-request", sandbox: "read-only" },
  untrusted: { approvalPolicy: "untrusted", sandbox: "workspace-write" },
  "on-request": { approvalPolicy: "on-request", sandbox: "workspace-write" },
};
export const DEFAULT_CODEX_MODE = "untrusted";

export interface CodexOptions {
  /** May this use go ahead with no card? Decided by the buddy's approval level and the safety floor (T-07). Absent: every use asks. */
  auto?: (tool: string, input: Record<string, unknown>, title?: string) => boolean;
  /** The project's policy (T-40): a refusal reason when this use is forbidden outright. It is refused with no card, at every level. */
  deny?: (tool: string, input: Record<string, unknown>) => string | null;
  command: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  spawn: Spawn;
  sink: Sink;
  resume?: string | null;
  mode?: string;
  model?: string;
  /** Belay's own tools as an MCP server, and the user's connectors: lent to this thread through `thread/start`'s `config` (B-052). */
  mcp?: { name: string; command: string; args: string[]; env: Record<string, string> };
  connectors?: McpServerSpec[];
  /** Instructions sent as `developerInstructions` when a thread opens or resumes: the note on Belay's tools, and the buddy's job description. */
  instructions?: string;
}

const verb = (s: string) => s.replace(/\s+/g, " ").trim();

/** Codex runs every command through the user's shell (`/bin/zsh -lc 'touch a'`). The card and the row show the command itself. */
export function unwrapShell(command: string): string {
  const m = command.trim().match(/^(?:\S*\/)?(?:bash|zsh|sh|dash)\s+-[lc]+\s+(["'])([\s\S]*)\1$/);
  return m ? m[2]! : command;
}

/** What Codex's own error code says, when it says anything: a string ("usageLimitExceeded") or one key holding details
 *  ({ httpConnectionFailed: { httpStatusCode: 401 } }). Seen on real Codex 0.177.4; the usage-limit code is UNVERIFIED live. */
export function codexErrorKind(info: unknown): "login" | "usage-limit" | undefined {
  const key = typeof info === "string" ? info : info && typeof info === "object" ? Object.keys(info)[0] : undefined;
  const status = info && typeof info === "object" && key ? Number(((info as Json)[key] ?? {}).httpStatusCode) : NaN;
  if (key === "usageLimitExceeded" || status === 429) return "usage-limit";
  if (key === "unauthorized" || status === 401 || status === 403) return "login";
  return undefined;
}

/** One thread item as a tool row, or null for items that are words (messages, reasoning, plans). */
export function itemRow(item: Json, cwd: string): { id: string; title: string; status: "running" | "done" | "failed"; detail?: string } | null {
  const id = cap(item.id, 200);
  const done = item.status === "completed" || item.status === "done";
  const failed = item.status === "failed" || item.status === "declined";
  const status = failed ? "failed" : done ? "done" : "running";
  const rel = (p: string) => relativeTo(cwd ?? "", p);
  switch (item.type) {
    case "commandExecution": {
      const out = cap(item.aggregatedOutput, 6000);
      const cmd = unwrapShell(String(item.command ?? ""));
      return { id, title: `Ran ${cap(verb(cmd), 200)}`, status, ...(out ? { detail: `$ ${cap(cmd, 1000)}\n${out}` } : {}) };
    }
    case "fileChange": {
      const changes = (Array.isArray(item.changes) ? item.changes : item.changes && typeof item.changes === "object" ? Object.entries(item.changes as Json).map(([path, c]) => ({ ...((c ?? {}) as Json), path })) : []) as Json[];
      const names = changes.slice(0, 3).map((c) => rel(cap(c.path, 200))).join(", ");
      const diff = changes.map((c) => `${rel(cap(c.path, 200))}\n${cap(c.diff, 3000)}`).join("\n").slice(0, 7000);
      return { id, title: `Edited ${names}${changes.length > 3 ? ` and ${changes.length - 3} more` : ""}`.trim(), status, ...(diff ? { detail: diff } : {}) };
    }
    case "mcpToolCall": return { id, title: `Used ${cap(item.server, 60)}: ${cap(item.tool, 80)}`, status };
    case "dynamicToolCall": return { id, title: `Used ${cap(item.tool, 80)}`, status };
    case "webSearch": return { id, title: `Searched the web for ${cap(item.query, 120)}`, status: done ? "done" : "running" };
    default: return null;
  }
}

/** The ids Codex offers an approval card, and what each means. An id starting `accept` or `apply` allows; anything else refuses. */
const LABELS: Record<string, string> = {
  accept: "Allow", acceptForSession: "Allow for this session", decline: "Don't allow", cancel: "Stop the turn",
  acceptWithExecpolicyAmendment: "Allow and always allow this command", applyNetworkPolicyAmendment: "Allow this network access",
};
const optionId = (v: unknown): string | null => (typeof v === "string" ? v : v && typeof v === "object" ? Object.keys(v)[0] ?? null : null);

export class CodexAdapter implements Adapter {
  private proc: Proc | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 0;
  private pending = new Map<number, { resolve(v: Json): void; reject(e: Error): void }>();
  private approvals = new Map<string, { rpcId: number | string; options: { id: string; allow: boolean; value: unknown }[] }>();
  private thread: string | null;
  private turnId: string | null = null;
  private totals = { input: 0, output: 0, cached: 0 };
  private turnStart = { input: 0, output: 0, cached: 0 };
  private turn: { finish(e: Extract<AgentEvent, { kind: "done" }>): void } | null = null;
  private cancelAsked = false;
  private startingTurn = false;
  private streamed = new Set<string>();
  /** File paths of each fileChange item Codex announced, so its later approval request can name them (the request itself carries none). */
  private changed = new Map<string, string[]>();
  private lastError: string | null = null;
  private announced = false;
  private mode: string;
  private model: string | null;
  private startedMode: string | null = null;
  private closed = false;
  private n = 0;

  constructor(private o: CodexOptions) {
    this.o = { ...o, sink: typedSink(o.sink) };
    this.thread = o.resume ?? null;
    this.mode = o.mode && CODEX_POLICY[o.mode] ? o.mode : DEFAULT_CODEX_MODE;
    this.model = o.model ?? null;
  }

  sessionId() { return this.thread; }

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
        if (m.method && m.id !== undefined) this.serverRequest(m);
        else if (m.method) this.notification(m.method, m.params ?? {});
        else if (m.id !== undefined && this.pending.has(m.id)) {
          const p = this.pending.get(m.id)!;
          this.pending.delete(m.id);
          if (m.error) p.reject(new Error(cap(m.error.message, 600) || "Codex returned an error."));
          else p.resolve(m.result ?? {});
        }
      }
    } finally {
      const code = await proc.exited.catch(() => 1);
      if (this.proc !== proc) return; // replaced on purpose or closed
      for (const p of this.pending.values()) p.reject(new Error("Codex stopped."));
      this.pending.clear();
      this.approvals.clear();
      this.proc = null;
      this.starting = null;
      this.turnId = null;
      this.turn?.finish({ kind: "done", reason: "error", message: this.lastError ?? `Codex stopped unexpectedly (exit ${code}).` });
    }
  }

  // ---- what Codex tells us ----
  private notification(method: string, p: Json) {
    switch (method) {
      case "item/started": case "item/completed": {
        const item = (p.item ?? {}) as Json;
        const done = method === "item/completed";
        const row = itemRow(item, this.o.cwd);
        if (item.type === "fileChange") {
          const paths = changePaths(item.changes);
          if (paths.length) { this.changed.set(String(item.id), paths); if (this.changed.size > 200) this.changed.delete(this.changed.keys().next().value!); }
        }
        if (row) this.o.sink({ kind: "tool", ...row });
        else if (done && item.type === "agentMessage" && item.text && !this.streamed.has(String(item.id))) this.o.sink({ kind: "text", text: cap(item.text, 100_000) });
        else if (done && item.type === "plan" && item.text) this.o.sink({ kind: "text", text: cap(item.text, 100_000) });
        break;
      }
      case "item/agentMessage/delta":
      case "item/plan/delta":
        if (p.delta) { this.streamed.add(String(p.itemId)); this.o.sink({ kind: "text", text: cap(p.delta, 100_000) }); }
        break;
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
        if (p.delta) this.o.sink({ kind: "thought", text: cap(p.delta, 100_000) });
        break;
      case "turn/started": this.turnId = cap(p.turn?.id, 200) || this.turnId; this.turnStart = { ...this.totals }; break;
      case "turn/plan/updated": {
        const entries = (Array.isArray(p.plan) ? p.plan : []).slice(0, 50).map((s: Json) => ({
          text: cap(s.step, 300),
          status: s.status === "completed" ? "done" : s.status === "inProgress" ? "running" : "pending",
        })) as { text: string; status: "pending" | "running" | "done" }[];
        if (entries.length) this.o.sink({ kind: "plan", entries });
        break;
      }
      case "thread/tokenUsage/updated": {
        const u = p.tokenUsage ?? {};
        const used = Number(u.total?.totalTokens), max = Number(u.modelContextWindow);
        // The thread's running totals: kept so a turn's own use is the difference between its end and its start. Field names UNVERIFIED live.
        const t = u.total ?? {};
        this.totals = { input: num(t.inputTokens), output: num(t.outputTokens), cached: num(t.cachedInputTokens) };
        if (Number.isFinite(used) && Number.isFinite(max) && max > 0) {
          this.o.sink({ kind: "context", used: Math.round(used), max: Math.round(max), percent: Math.min(100, Math.round((used / max) * 100)), cost: null, autoCompactAt: null });
        }
        break;
      }
      case "thread/compacted": this.o.sink({ kind: "compacted" }); break;
      case "error": this.lastError = cap(p.error?.message, 600) || this.lastError; break;
      case "serverRequest/resolved": {
        // Codex settled it itself (an interrupt): the card goes away, as refused.
        for (const [id, a] of this.approvals) if (a.rpcId === p.requestId) { this.approvals.delete(id); this.o.sink({ kind: "approval.resolved", id, allowed: false }); }
        break;
      }
      case "turn/completed": {
        const t = (p.turn ?? {}) as Json;
        const reason = t.status === "interrupted" ? "cancelled" : t.status === "failed" ? "error" : "end";
        for (const [id] of this.approvals) this.o.sink({ kind: "approval.resolved", id, allowed: false });
        this.approvals.clear();
        this.turnId = null;
        // Codex reports tokens, never a cost: the cost stays null (not reported) rather than being worked out here.
        const di = Math.max(0, this.totals.input - this.turnStart.input), dout = Math.max(0, this.totals.output - this.turnStart.output), dc = Math.max(0, this.totals.cached - this.turnStart.cached);
        if (di || dout) this.o.sink({ kind: "usage", model: this.model, inputTokens: Math.max(0, di - dc), outputTokens: dout, cacheReadTokens: dc, cacheWriteTokens: 0, costUsd: null, models: [] });
        this.turnStart = { ...this.totals };
        const kind = reason === "error" ? codexErrorKind(t.error?.codexErrorInfo) : undefined;
        this.turn?.finish({ kind: "done", reason, message: reason === "error" ? cap(t.error?.message, 1000) || this.lastError || "Codex could not finish." : null, ...(kind ? { errorKind: kind } : {}) });
        break;
      }
      default: break; // status, rate limits, startup and the rest: not shown
    }
  }

  /** A request from Codex. Only the two approval requests are answered; anything else is declined so Codex does not wait on Belay. */
  private serverRequest(m: Json) {
    const method = String(m.method);
    const command = method === "item/commandExecution/requestApproval";
    if (!command && method !== "item/fileChange/requestApproval") return this.send({ id: m.id, error: { code: -32601, message: "Belay does not offer that." } });
    const p = (m.params ?? {}) as Json;
    // The project's policy refuses outright: the agent is told "declined", nobody is asked (T-40).
    if (this.o.deny) {
      const files = !command ? this.filesOf(p) : undefined;
      const no = command && typeof p.command === "string" ? this.o.deny("Bash", { command: unwrapShell(p.command) }) ?? this.o.deny("Bash", { command: p.command }) : (files ?? []).map((f) => this.o.deny!("Edit", { file_path: f })).find(Boolean) ?? null;
      if (no) { this.o.sink({ kind: "tool", id: `deny-${++this.n}`, title: "Refused by the project's policy", status: "failed", detail: no }); return this.send({ id: m.id, result: { decision: "decline" } }); }
    }
    const avail = Array.isArray(p.availableDecisions) ? p.availableDecisions : ["accept", "decline"];
    // The money and message gate (T-34, ADR 0050): a command that pays or sends is offered only a plain yes or no, never "for this session".
    const gate = command ? floorCheck({ tool: "shell", command: unwrapShell(String(p.command ?? "")) }) : null;
    const options = avail.slice(0, 8).flatMap((v: unknown) => {
      const id = optionId(v);
      if (gate && id && /session|always|amendment|forever|policy/i.test(id)) return [];
      return id ? [{ id: cap(id, 200), allow: /^(accept|apply)/.test(id), value: v }] : [];
    });
    // Real Codex 0.177.4 lists only accept / amendment / cancel, and cancel ends the whole turn. It still takes `decline` (checked live: the
    // agent is told the command was refused and carries on), so a plain "Don't allow" is added whenever a way to stop is offered.
    // It never allows anything: its id does not start with accept or apply.
    const cancelAt = options.findIndex((x) => x.id === "cancel");
    if (cancelAt >= 0 && !options.some((x) => x.id === "decline")) options.splice(cancelAt, 0, { id: "decline", allow: false, value: "decline" });
    if (!options.length) return this.send({ id: m.id, result: { decision: "cancel" } });
    // A command is judged by its text. A file-change request carries no names itself, but the item it belongs to was announced just before
    // with its files: if every file is known and the level and floor allow each, it goes ahead; unknown files always ask.
    const yes = options.find((x) => x.id === "accept");
    const files = !command ? this.filesOf(p) : undefined;
    if (command && yes && typeof p.command === "string" && this.o.auto?.("Bash", { command: unwrapShell(p.command) }) && this.o.auto?.("Bash", { command: p.command })) {
      return this.send({ id: m.id, result: { decision: yes.value } });
    }
    if (files?.length && yes && !p.grantRoot && files.every((f) => this.o.auto?.("Edit", { file_path: f }))) {
      return this.send({ id: m.id, result: { decision: yes.value } });
    }
    const id = `ap-${++this.n}`;
    this.approvals.set(id, { rpcId: m.id, options });
    const title = command ? `${gate ? `${gate.title}: ` : ""}Run ${cap(verb(unwrapShell(String(p.command ?? "a command"))), 220)}` : cap(p.reason, 200) || (files?.length ? `Edit ${files.slice(0, 3).map((f) => (this.o.cwd && f.startsWith(this.o.cwd + "/") ? f.slice(this.o.cwd.length + 1) : f)).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}` : p.grantRoot ? `Edit files under ${cap(p.grantRoot, 200)}` : "Edit files");
    const detail = [gate?.why ?? "", cap(p.reason, 400), files?.length ? `Files: ${files.slice(0, 6).join(", ")}` : "", command && p.cwd ? `in ${cap(p.cwd, 200)}` : "", !command && p.grantRoot ? `for everything under ${cap(p.grantRoot, 200)}` : ""].filter(Boolean).join("\n") || null;
    this.o.sink({ kind: "approval", id, title, detail, options: options.map((x) => ({ id: x.id, label: LABELS[x.id] ?? x.id, allow: x.allow })) });
  }

  /** The files a file-change request is about: those announced with its item, else any the request itself lists. */
  private filesOf(p: Json): string[] | undefined {
    const known = this.changed.get(String(p.itemId));
    if (known?.length) return known;
    const own = [...changePaths(p.changes), ...changePaths(p.fileChanges)];
    return own.length ? own : undefined;
  }

  resolveApproval(id: string, optId: string): boolean {
    const a = this.approvals.get(id);
    const opt = a?.options.find((x) => x.id === optId);
    if (!a || !opt) return false;
    this.approvals.delete(id);
    this.send({ id: a.rpcId, result: { decision: opt.value } });
    this.o.sink({ kind: "approval.resolved", id, allowed: opt.allow });
    return true;
  }

  // ---- starting ----
  private ensure(): Promise<void> {
    if (this.proc && this.thread && this.startedMode === this.mode) return this.starting ?? Promise.resolve();
    if (this.starting && this.startedMode === this.mode) return this.starting;
    // A new mode is a new policy: it is set when the thread is opened, so the process restarts on the same thread.
    if (this.proc) this.restart();
    this.startedMode = this.mode;
    this.starting = (async () => {
      const proc = this.o.spawn(this.o.command, { cwd: this.o.cwd, env: this.o.env });
      this.proc = proc;
      void this.read(proc);
      const init = await this.request("initialize", { clientInfo: { name: "belay", title: null, version: "0.1.0" }, capabilities: { experimentalApi: true, requestAttestation: false } });
      this.send({ method: "initialized" });
      const version = parseCodexVersion(cap(init.userAgent, 300));
      if (!atLeast(version, MIN_CODEX_VERSION)) throw new Error(`Codex ${version ?? "of an unknown version"} is too old for chat: update it to ${MIN_CODEX_VERSION} or newer.`);
      const policy = CODEX_POLICY[this.mode]!;
      const config = codexMcpConfig(this.o.mcp ?? null, this.o.connectors ?? []);
      // `config` and `developerInstructions` are set when a thread opens; a resumed thread is given the same ones so tools survive a restart.
      const params = { cwd: this.o.cwd, ...policy, ...(config ? { config } : {}), ...(this.o.instructions ? { developerInstructions: this.o.instructions } : {}) };
      let res: Json | null = null;
      if (this.thread) { try { res = await this.request("thread/resume", { threadId: this.thread, ...params }); } catch { res = null; } }
      if (!res) res = await this.request("thread/start", { ...params, ...(this.model ? { model: this.model } : {}) });
      this.thread = cap(res.thread?.id, 200) || this.thread;
      this.model = cap(res.model, 200) || this.model;
      if (!this.thread) throw new Error("Codex did not open a thread.");
    })().catch((e) => { const p = this.proc; this.proc = null; this.starting = null; p?.kill(); throw e; });
    return this.starting;
  }

  private restart() {
    const old = this.proc;
    this.proc = null;
    this.starting = null;
    for (const p of this.pending.values()) p.reject(new Error("Codex restarted."));
    this.pending.clear();
    this.approvals.clear();
    old?.kill();
  }

  // ---- a turn ----
  async prompt(text: string, opts: { model?: string; mode?: string; effort?: string; attachments?: Resolved[] }): Promise<void> {
    const end = (e: Extract<AgentEvent, { kind: "done" }>) => this.o.sink(e);
    if (this.closed) return end({ kind: "done", reason: "error", message: "This session is closed." });
    try {
      if (opts.mode && CODEX_POLICY[opts.mode]) this.mode = opts.mode;
      if (opts.model) this.model = opts.model;
      this.lastError = null;
      await this.ensure();
      if (!this.announced) {
        this.announced = true;
        this.o.sink({ kind: "started", engine: "codex", model: this.model, mode: this.mode, sessionId: this.thread });
      }
      // Files go in as their paths: Codex reads them with its own tools, under the same approvals.
      const files = (opts.attachments ?? []).map((a) => `Attached file: ${a.path}`).join("\n");
      const input = [{ type: "text", text: files ? `${text}\n\n${files}` : text, text_elements: [] }];
      const finished = new Promise<Extract<AgentEvent, { kind: "done" }>>((resolve) => { this.turn = { finish: (e) => { this.turn = null; resolve(e); } }; });
      this.cancelAsked = false;
      this.startingTurn = true;
      const started = await this.request("turn/start", {
        threadId: this.thread, input,
        ...(this.model ? { model: this.model } : {}),
        // UNVERIFIED: the name of the reasoning-effort field on turn/start. Sent only when the user chose one.
        ...(opts.effort ? { effort: opts.effort } : {}),
      });
      this.startingTurn = false;
      this.turnId = cap(started.turn?.id, 200) || this.turnId;
      if (this.cancelAsked && this.turnId) this.interrupt();
      end(await finished);
    } catch (e) {
      this.turn = null;
      this.startingTurn = false;
      end({ kind: "done", reason: "error", message: e instanceof Error ? e.message : "Codex failed." });
    }
  }

  private interrupt() {
    this.cancelAsked = false;
    void this.request("turn/interrupt", { threadId: this.thread, turnId: this.turnId }).catch(() => undefined);
  }

  cancel() {
    // A waiting approval is refused, never left hanging and never allowed.
    for (const [id, a] of this.approvals) {
      this.send({ id: a.rpcId, result: { decision: "cancel" } });
      this.o.sink({ kind: "approval.resolved", id, allowed: false });
    }
    this.approvals.clear();
    if (this.turnId) this.interrupt();
    else if (this.startingTurn) this.cancelAsked = true;
  }

  close() {
    this.closed = true;
    this.turn?.finish({ kind: "done", reason: "cancelled", message: null });
    const p = this.proc;
    this.proc = null;
    p?.kill();
  }
}
