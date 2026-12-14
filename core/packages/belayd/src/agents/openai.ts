// A model reached by address (Ollama, LM Studio, or any OpenAI-compatible endpoint), driven here as an agent. There is no CLI to run,
// so this adapter is the loop: send the conversation, stream the words, run the tool calls the model asks for, send the results back,
// repeat until it answers in words. Its hands are three file tools confined to the workspace folder plus Belay's own tool server
// (helpers, terminals, browser, git, web, reports, reminders, vault, skills), which keep their own rules. A file write asks first
// unless you chose "Auto-accept edits"; "Read only" refuses writes. Nothing is allowed on a timer (ADR 0005). Output of tools is
// data, never instructions (ADR 0011).
import { floorHit } from "./floor";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AgentEvent, AgentId } from "@belay/protocol";
import type { Adapter, Resolved, Sink } from "./process";
import { typedSink } from "./errors";

type Json = Record<string, any>;
type Msg = { role: "system" | "user" | "assistant" | "tool"; content: string | Json[] | null; tool_calls?: Json[]; tool_call_id?: string };
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

export interface BelayTools {
  list(): { name: string; description: string; inputSchema: object }[];
  invoke(name: string, args: unknown): Promise<{ text: string; isError: boolean; image?: { mime: string; data: string }; images?: { mime: string; data: string }[] }>;
}

export interface OpenAiOptions {
  engine: AgentId;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  cwd: string;
  sink: Sink;
  fetch?: FetchLike;
  tools?: BelayTools;
  system?: string;
  mode?: string;
  /** May this use go ahead with no card? Decided by the buddy's approval level and the safety floor (T-07). Absent: every use asks. */
  auto?: (tool: string, input: Record<string, unknown>, title?: string) => boolean;
  /** The project's policy (T-40): a refusal reason when this use is forbidden outright. It is refused with no card, at every level. */
  deny?: (tool: string, input: Record<string, unknown>) => string | null;
  maxSteps?: number;
  /** Where this chat's history is kept (one 0600 file per session id). Absent: memory only. */
  historyDir?: string;
  /** The session id of an earlier chat to carry on. Its history is read back from `historyDir`. */
  resume?: string | null;
  /** How much history (in characters) is sent to the model. Older whole exchanges beyond this are left out. */
  contextChars?: number;
  /** Does the model see pictures? Unset: guessed from the model name. */
  vision?: boolean;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const MAX_STEPS = 20;
const MAX_CONTEXT_CHARS = 120_000;
const IMAGE_COST = 1_500; // a picture counts as this many characters when judging size
const SEES_PICTURES = /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|vision|llava|bakllava|moondream|minicpm-v|pixtral|gemma-?3|llama-?3\.2-(11|90)|llama-?4|qwen[\w.-]*vl|-vl\b|claude|gemini|grok-[2-9]/i;
const PICTURE_GONE = "[an earlier picture was not kept]";
const MAX_TOOL_OUTPUT = 12_000;
const MAX_FILE_READ = 200_000;
const MAX_FILE_WRITE = 1_000_000;

const BUILTIN = [
  { name: "read_file", description: "Read a text file in the workspace (path relative to the workspace folder). Long files are cut.", parameters: { type: "object", properties: { path: { type: "string", description: "File path." } }, required: ["path"] } },
  { name: "list_dir", description: "List the files and folders in a workspace folder (default: the workspace folder itself).", parameters: { type: "object", properties: { path: { type: "string", description: "Folder path. Default '.'" } }, required: [] } },
  { name: "write_file", description: "Create or replace a text file in the workspace with the whole new content. The user is asked first.", parameters: { type: "object", properties: { path: { type: "string", description: "File path." }, content: { type: "string", description: "The full file content." } }, required: ["path", "content"] } },
];

/** A path inside the folder, or null. Symlinks that lead out are refused (the real path must stay under the real folder). */
export function confine(cwd: string, p: string): string | null {
  if (!p || p.includes("\0")) return null;
  const root = realpathSync(cwd);
  const full = resolve(root, isAbsolute(p) ? relative(root, p) : p);
  let probe = full;
  while (!existsSync(probe) && probe !== root && probe !== dirname(probe)) probe = dirname(probe);
  let real: string;
  try { real = realpathSync(probe); } catch { return null; }
  if (real !== root && !real.startsWith(root + sep)) return null;
  if (full !== root && !full.startsWith(root + sep)) return null;
  const rel = relative(root, full);
  if (rel.split(sep).some((x) => x === ".git")) return null;
  return full;
}

export class OpenAiAdapter implements Adapter {
  private messages: Msg[] = [];
  private ac: AbortController | null = null;
  private approvals = new Map<string, (optionId: string) => void>();
  private id: string;
  private announced = false;
  private noTools = false;
  private dropped = 0;
  private n = 0;

  constructor(private o: OpenAiOptions) {
    this.o = { ...o, sink: typedSink(o.sink) };
    const resumable = !!o.resume && SAFE_ID.test(o.resume);
    this.id = resumable ? o.resume! : `local-${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const old = resumable ? this.load() : null;
    if (old) this.messages = old;
    if (o.system) {
      // The system prompt is always the current one, never a stale copy from disk.
      this.messages = this.messages.filter((m) => m.role !== "system");
      this.messages.unshift({ role: "system", content: o.system });
    }
  }

  private file(): string | null { return this.o.historyDir ? join(this.o.historyDir, `${this.id}.json`) : null; }

  private load(): Msg[] | null {
    const f = this.file();
    try {
      if (!f || !existsSync(f)) return null;
      const file = JSON.parse(readFileSync(f, "utf8"));
      const raw = Array.isArray(file) ? file : file?.messages; // a bare list is the older file format
      if (!Array.isArray(raw)) return null;
      if (!Array.isArray(file) && Number.isInteger(file.dropped) && file.dropped > 0) this.dropped = file.dropped;
      return raw.filter((m: any) => m && ["system", "user", "assistant", "tool"].includes(m.role) && (typeof m.content === "string" || m.content === null));
    } catch { return null; }
  }

  /** History only: no key, no headers. A lost write only costs the resume. */
  private save() {
    const f = this.file();
    if (!f) return;
    try {
      mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
      const tmp = `${f}.tmp`;
      const keep = this.messages.filter((m) => m.role !== "system").map((m) => (Array.isArray(m.content) ? { ...m, content: PICTURE_GONE } : typeof m.content === "string" ? { ...m, content: this.clean(m.content) } : m));
      writeFileSync(tmp, JSON.stringify({ v: 1, dropped: this.dropped, messages: keep }), { mode: 0o600 });
      renameSync(tmp, f);
      chmodSync(f, 0o600);
    } catch { /* a lost write only costs the resume */ }
  }

  /** Error words with the key removed, in case a server echoes it back. */
  private clean(t: string): string {
    const k = this.o.apiKey;
    return k && k.length >= 4 ? t.split(k).join("[key]") : t;
  }

  sessionId() { return this.id; }
  cancel() { this.ac?.abort(); for (const [, r] of this.approvals) r("deny"); this.approvals.clear(); }
  resolveApproval(id: string, optionId: string): boolean { const r = this.approvals.get(id); if (!r) return false; this.approvals.delete(id); r(optionId); return true; }
  close() { this.cancel(); }

  private emit(e: AgentEvent) { try { this.o.sink(e); } catch { /* a listener must not break the loop */ } }

  async prompt(text: string, opts: { model?: string; mode?: string; effort?: string; attachments?: Resolved[] }): Promise<void> {
    const model = opts.model || this.o.model;
    const mode = opts.mode ?? this.o.mode ?? "ask";
    if (!this.announced) { this.announced = true; this.emit({ kind: "started", engine: this.o.engine, model, mode, sessionId: this.id }); }
    this.forgetPictures();
    const notes = (opts.attachments ?? []).filter((a) => !a.b64).map((a) => `[attached file: ${a.path}]`);
    this.messages.push({ role: "user", content: notes.length ? `${text}\n\n${notes.join("\n")}` : text });
    this.ac = new AbortController();
    try {
      for (let step = 0; step < (this.o.maxSteps ?? MAX_STEPS); step++) {
        const turn = await this.complete(model);
        if (this.ac.signal.aborted) return this.emit({ kind: "done", reason: "cancelled", message: null });
        this.messages.push({ role: "assistant", content: turn.text ? this.clean(turn.text) : null, ...(turn.calls.length ? { tool_calls: turn.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })) } : {}) });
        if (!turn.calls.length) return this.emit({ kind: "done", reason: "end", message: null });
        for (const c of turn.calls) {
          if (this.ac.signal.aborted) return this.emit({ kind: "done", reason: "cancelled", message: null });
          const out = await this.runTool(c.id, c.name, c.args, mode);
          this.messages.push({ role: "tool", tool_call_id: c.id, content: out.text });
          for (const im of [out.image, ...(out.images ?? [])]) if (im) this.addPicture(im, model);
        }
      }
      this.emit({ kind: "text", text: "\n\n(I stopped here: that was a lot of steps in one go. Say \"continue\" to carry on.)" });
      this.emit({ kind: "done", reason: "end", message: null });
    } catch (e) {
      if (this.ac?.signal.aborted) return this.emit({ kind: "done", reason: "cancelled", message: null });
      this.emit({ kind: "done", reason: "error", message: this.clean(e instanceof Error ? e.message : "The model did not answer.").slice(0, 600) });
    } finally { this.ac = null; this.trim(); this.save(); }
  }

  /** Pictures are not kept between turns: only the newest one is ever sent, and none is saved. */
  private forgetPictures(keepLast = false) {
    let seen = false;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i]!;
      if (!Array.isArray(m.content)) continue;
      if (keepLast && !seen) { seen = true; continue; }
      m.content = PICTURE_GONE;
    }
  }

  private addPicture(img: { mime: string; data: string }, model: string) {
    const sees = this.o.vision ?? SEES_PICTURES.test(model);
    const last = this.messages.at(-1)!;
    if (!sees || !/^image\/[\w.+-]+$/.test(img.mime)) {
      last.content = `${last.content ?? ""}\n[A picture came back (${img.mime}), but this model cannot look at pictures, so it was left out.]`;
      return;
    }
    this.forgetPictures();
    // Tool messages can only hold text, so the picture follows as a user message the model can look at.
    this.messages.push({ role: "user", content: [{ type: "text", text: "The picture the last tool returned:" }, { type: "image_url", image_url: { url: `data:${img.mime};base64,${img.data}` } }] });
  }

  /** Keep the conversation inside a budget: drop the oldest whole exchanges (never the system message, never half a tool call) and say so. */
  private trim() {
    const budget = this.o.contextChars ?? MAX_CONTEXT_CHARS;
    const weigh = (c: Msg["content"]) => (typeof c === "string" ? c.length : Array.isArray(c) ? c.reduce((n, p) => n + (p?.type === "text" ? String(p.text).length : IMAGE_COST), 0) : 0);
    const size = () => this.messages.reduce((n, m) => n + weigh(m.content) + JSON.stringify(m.tool_calls ?? "").length, 0);
    let cut = 0;
    while (size() > budget) {
      const first = this.messages.findIndex((m) => m.role !== "system");
      if (first < 0 || first >= this.messages.length - 2) break;
      let end = first + 1;
      while (end < this.messages.length && !(this.messages[end]!.role === "user" && typeof this.messages[end]!.content === "string")) end++;
      if (end >= this.messages.length) break; // the newest exchange is never dropped
      this.messages.splice(first, end - first);
      cut++;
    }
    if (cut) {
      this.dropped += cut;
      this.emit({ kind: "text", text: `\n\n(${cut === 1 ? "One earlier exchange was" : `${cut} earlier exchanges were`} left out of this chat to fit the model's memory. The newest turns are kept.)` });
    }
  }

  /** What is sent: the history, with a note in the system message if older turns were left out. */
  private payload(): Msg[] {
    if (!this.dropped) return this.messages;
    const note = `Note: ${this.dropped} earlier exchange${this.dropped === 1 ? " was" : "s were"} left out of this chat to fit your memory. Earlier messages may be missing; if the user refers to something you cannot see, say so.`;
    const [head, ...rest] = this.messages;
    return head?.role === "system" ? [{ ...head, content: `${head.content}\n\n${note}` }, ...rest] : [{ role: "system", content: note }, ...this.messages];
  }

  private toolDefs() {
    const own = BUILTIN.map((t) => ({ type: "function", function: t }));
    const belay = (this.o.tools?.list() ?? []).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
    return [...own, ...belay];
  }

  private async complete(model: string): Promise<{ text: string; calls: { id: string; name: string; args: string }[] }> {
    const raw = this.o.fetch ?? ((url, init) => fetch(url, init));
    const f: FetchLike = async (url, init) => {
      try { return await raw(url, init); } catch (e) {
        if (init.signal.aborted) throw e;
        throw new Error("Could not reach the model server. Is it running, and is the address right?");
      }
    };
    const body = (withTools: boolean) => JSON.stringify({ model, messages: this.payload(), stream: true, ...(withTools ? { tools: this.toolDefs() } : {}) });
    const headers = { "content-type": "application/json", accept: "text/event-stream", ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}) };
    let res = await f(`${this.o.baseUrl}/chat/completions`, { method: "POST", headers, body: body(!this.noTools), signal: this.ac!.signal });
    if (res.status === 400 && !this.noTools) {
      const why = await res.text().catch(() => "");
      if (/tool|function/i.test(why)) {
        this.noTools = true;
        this.emit({ kind: "thought", text: "This model does not take tools, so it can talk but not read files or run anything.\n" });
        res = await f(`${this.o.baseUrl}/chat/completions`, { method: "POST", headers, body: body(false), signal: this.ac!.signal });
      } else throw new Error(`The model server answered 400: ${this.clean(why).slice(0, 300)}`);
    }
    if (res.status === 401 || res.status === 403) throw new Error("The model server refused the key.");
    if (res.status === 404) throw new Error(`The model server has no model called ${model}. Pick one from the provider's list.`);
    if (!res.ok) throw new Error(`The model server answered ${res.status}: ${this.clean(await res.text().catch(() => "")).slice(0, 300)}`);
    if (!res.body) throw new Error("The model server sent no answer.");

    const calls = new Map<number, { id: string; name: string; args: string }>();
    let text = "";
    const hold = this.o.apiKey && this.o.apiKey.length >= 4 ? this.o.apiKey.length - 1 : 0;
    let pending = ""; // the last few characters wait, so a key split across two chunks is still caught
    const say = (d: string) => {
      pending = this.clean(pending + d);
      const out = pending.slice(0, Math.max(0, pending.length - hold));
      pending = pending.slice(out.length);
      if (out) this.emit({ kind: "text", text: out });
    };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let j: Json;
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(String(j.error.message ?? j.error).slice(0, 300));
        const d = j.choices?.[0]?.delta;
        if (!d) continue;
        if (typeof d.reasoning_content === "string" && d.reasoning_content) this.emit({ kind: "thought", text: this.clean(d.reasoning_content) });
        if (typeof d.content === "string" && d.content) { text += d.content; say(d.content); }
        for (const tc of d.tool_calls ?? []) {
          const i = typeof tc.index === "number" ? tc.index : 0;
          const cur = calls.get(i) ?? { id: "", name: "", args: "" };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (typeof tc.function?.arguments === "string") cur.args += tc.function.arguments;
          calls.set(i, cur);
        }
      }
    }
    if (pending) this.emit({ kind: "text", text: this.clean(pending) });
    return { text, calls: [...calls.values()].filter((c) => c.name).map((c) => ({ ...c, id: c.id || `call-${++this.n}` })) };
  }

  private async runTool(id: string, name: string, rawArgs: string, mode: string): Promise<{ text: string; image?: { mime: string; data: string }; images?: { mime: string; data: string }[] }> {
    let args: Json = {};
    try { args = rawArgs.trim() ? JSON.parse(rawArgs) : {}; } catch { this.emit({ kind: "tool", id, title: `${name} (bad arguments)`, status: "failed" }); return { text: "The arguments were not valid JSON. Try the call again." }; }
    const label = name === "read_file" ? `Read ${String(args.path ?? "")}` : name === "list_dir" ? `List ${String(args.path ?? ".")}` : name === "write_file" ? `Write ${String(args.path ?? "")}` : name;
    this.emit({ kind: "tool", id, title: label.slice(0, 280), status: "running" });
    let out: { text: string; ok: boolean; image?: { mime: string; data: string }; images?: { mime: string; data: string }[] };
    try { out = await this.dispatch(id, name, args, mode); } catch (e) { out = { text: e instanceof Error ? e.message : "That failed.", ok: false }; }
    const text = out.text.length > MAX_TOOL_OUTPUT ? `${out.text.slice(0, MAX_TOOL_OUTPUT)}\n… (cut)` : out.text;
    this.emit({ kind: "tool", id, title: label.slice(0, 280), status: out.ok ? "done" : "failed", detail: text.slice(0, 7000) });
    return { text, image: out.image, images: out.images };
  }

  private async dispatch(id: string, name: string, a: Json, mode: string): Promise<{ text: string; ok: boolean; image?: { mime: string; data: string }; images?: { mime: string; data: string }[] }> {
    if (this.o.deny && (name === "read_file" || name === "list_dir" || name === "write_file")) {
      const no = this.o.deny(name === "write_file" ? "Write" : name === "read_file" ? "Read" : "LS", { file_path: String(a.path ?? ".") });
      if (no) return { text: no, ok: false };
    }
    if (name === "read_file") {
      const p = confine(this.o.cwd, String(a.path ?? ""));
      if (!p) return { text: "That path is outside the workspace folder.", ok: false };
      if (!existsSync(p) || !statSync(p).isFile()) return { text: "No such file.", ok: false };
      const buf = readFileSync(p);
      if (buf.subarray(0, 4000).includes(0)) return { text: "That looks like a binary file, not text.", ok: false };
      const t = buf.toString("utf8");
      return { text: t.length > MAX_FILE_READ ? `${t.slice(0, MAX_FILE_READ)}\n… (file cut)` : t, ok: true };
    }
    if (name === "list_dir") {
      const p = confine(this.o.cwd, String(a.path ?? "."));
      if (!p || !existsSync(p) || !statSync(p).isDirectory()) return { text: "No such folder in the workspace.", ok: false };
      const rows = readdirSync(p, { withFileTypes: true }).filter((e) => e.name !== ".git").slice(0, 300).map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
      return { text: rows.join("\n") || "(empty)", ok: true };
    }
    if (name === "write_file") {
      if (mode === "read") return { text: "This chat is Read only, so nothing can be written.", ok: false };
      const p = confine(this.o.cwd, String(a.path ?? ""));
      const content = typeof a.content === "string" ? a.content : null;
      if (!p) return { text: "That path is outside the workspace folder.", ok: false };
      if (content === null) return { text: "content is required.", ok: false };
      if (content.length > MAX_FILE_WRITE) return { text: "That file is too large to write in one go.", ok: false };
      const rel = relative(realpathSync(this.o.cwd), p);
      // "Auto-accept edits" and the buddy's level both skip the card, but never for what is on the safety floor (a .env, a key, the .git folder).
      const skip = mode === "auto-edit" ? !floorHit("Write", { file_path: rel }, this.o.cwd) : !!this.o.auto?.("Write", { file_path: rel });
      if (!skip) {
        const existed = existsSync(p);
        const allowed = await this.ask(id, `${existed ? "Replace" : "Create"} ${relative(realpathSync(this.o.cwd), p)}`, content.slice(0, 6000));
        if (!allowed) return { text: "The user did not allow that write.", ok: false };
      }
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
      return { text: `Wrote ${content.length} characters to ${relative(realpathSync(this.o.cwd), p)}.`, ok: true };
    }
    if (!this.o.tools) return { text: `There is no tool called ${name}.`, ok: false };
    const r = await this.o.tools.invoke(name, a);
    return { text: r.text, ok: !r.isError, image: r.image, images: r.images };
  }

  private ask(id: string, title: string, detail: string): Promise<boolean> {
    return new Promise((resolveAsk) => {
      const approval = `ap-${id}`.slice(0, 64);
      this.approvals.set(approval, (optionId) => { this.emit({ kind: "approval.resolved", id: approval, allowed: optionId === "allow" }); resolveAsk(optionId === "allow"); });
      this.emit({ kind: "approval", id: approval, title, detail, options: [{ id: "allow", label: "Allow", allow: true }, { id: "deny", label: "Don't allow", allow: false }] });
    });
  }
}
