// What was said in each conversation, kept so it is still there after a restart (ADR 0031). Belay's own record of the words you
// and the agent exchanged, built from the same events the shell sees; the agent's own session files are never read (ADR 0004).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { friendlyError } from "./errors";
import type { AgentEvent, TranscriptLine } from "@belay/protocol";

/** The most lines kept per conversation, and the most conversations. The oldest go first. */
export const MAX_LINES = 300;
export const MAX_THREADS = 200;

export class Transcripts {
  private threads = new Map<string, TranscriptLine[]>();
  /** The agent line still being written, per thread. */
  private open = new Map<string, TranscriptLine>();

  constructor(private file?: string) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, TranscriptLine[]>;
        for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) this.threads.set(k, v.slice(-MAX_LINES));
      } catch { /* an unreadable history is an empty one, never a crash */ }
    }
  }

  lines(key: string): TranscriptLine[] { return this.threads.get(key) ?? []; }

  /** Move a thread from one session's words to another's (or to an empty page). The words of the session left are kept under its id. */
  switchSession(key: string, from: string | null, to: string | null) {
    if (from) this.threads.set(`${key}~${from}`, [...this.lines(key)]);
    this.threads.set(key, to ? [...(this.threads.get(`${key}~${to}`) ?? [])] : []);
    this.open.delete(key);
    this.save();
  }

  /** Keep a copy of the thread's words under a session's id, so that session can be reopened later (the words stay where they are). */
  archive(key: string, id: string) {
    this.threads.set(`${key}~${id}`, [...this.lines(key)]);
    this.save();
  }

  /** Start a thread with words that already happened elsewhere (a fork). Replaces whatever the thread had. */
  seed(key: string, lines: TranscriptLine[]) {
    this.open.delete(key);
    this.threads.set(key, lines.slice(-MAX_LINES).map((l) => ({ ...l, steps: l.steps.map((x) => ({ ...x })) })));
    this.save();
  }

  /** What you said. */
  user(key: string, text: string, turnId?: string) {
    this.open.delete(key);
    this.push(key, { role: "you", text: text.slice(0, 100_000), steps: [], ...(turnId ? { turnId } : {}) });
    this.save();
  }

  /** The words an agent's event adds. Only text, tool rows and the end of a turn are kept. */
  event(key: string, e: AgentEvent) {
    switch (e.kind) {
      case "text": {
        const line = this.agentLine(key);
        line.text = (line.text + e.text).slice(0, 100_000);
        break;
      }
      case "tool": {
        const hit = this.find(key, e.id);
        if (hit) { if (e.title) hit.label = e.title; hit.status = e.status; if (e.detail) hit.detail = e.detail.slice(0, 3000); }
        else if (e.title) { const line = this.agentLine(key); if (line.steps.length < 200) line.steps.push({ id: e.id, label: e.title, status: e.status, ...(e.detail ? { detail: e.detail.slice(0, 3000) } : {}) }); }
        break;
      }
      case "resumed":
        // "Continued on another agent" / "Belay restarted": a line of its own, so the next words start a new agent line.
        this.open.delete(key);
        this.push(key, { role: "agent", text: e.message, steps: [], ...(e.continuedOn ? { continuedOn: e.continuedOn } : {}) });
        this.save();
        break;
      case "done":
        this.open.delete(key);
        if (e.reason === "error") this.push(key, { role: "agent", text: e.friendly ?? friendlyError(e.errorKind, e.message), steps: [] });
        this.save();
        break;
      default: break;
    }
  }

  /** Cut the conversation back to just before the message of that turn (it is replaced by an edited one). False: no such line. */
  truncateFrom(key: string, turnId: string): boolean {
    const list = this.threads.get(key);
    const i = list ? list.findIndex((l) => l.turnId === turnId) : -1;
    if (!list || i < 0) return false;
    list.splice(i);
    this.open.delete(key);
    this.save();
    return true;
  }

  clear(key: string) { this.threads.delete(key); this.open.delete(key); this.save(); }

  private agentLine(key: string): TranscriptLine {
    let line = this.open.get(key);
    if (!line) { line = { role: "agent", text: "", steps: [] }; this.open.set(key, line); this.push(key, line); }
    return line;
  }

  private find(key: string, id: string) {
    const list = this.threads.get(key) ?? [];
    for (let i = list.length - 1; i >= 0 && i >= list.length - 20; i--) { const s = list[i]!.steps.find((x) => x.id === id); if (s) return s; }
    return undefined;
  }

  private push(key: string, line: TranscriptLine) {
    const list = this.threads.get(key) ?? [];
    list.push(line);
    if (list.length > MAX_LINES) list.splice(0, list.length - MAX_LINES);
    this.threads.delete(key); // re-insert so the most recently used thread is last
    this.threads.set(key, list);
    for (const k of this.threads.keys()) { if (this.threads.size <= MAX_THREADS) break; this.threads.delete(k); this.open.delete(k); }
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.threads)), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* losing history must never stop a conversation */ }
  }
}
