// The session store: one row per live agent session started anywhere (the user's own terminal included), fed by hook events.
// In memory only. Nothing here reads an agent's files (ADR 0004): everything comes from the hook payload the agent sent.
import { basename } from "node:path";
import type { HookAgent, PendingAsk, Session, SessionStatus } from "@belay/protocol";
import { mapEvent, SUBAGENT_EVENTS, type HookPayload, type Lifecycle } from "./events";
import { NEEDS_YOU, transition } from "./status";

/** One hook call as the shim forwards it (`belayd --hook`), after validation. */
export interface HookIn {
  agent: HookAgent;
  event: string;
  env: { termProgram?: string; bundleId?: string };
  payload: HookPayload;
}

interface Rec extends Omit<Session, "startedAt" | "updatedAt" | "pending"> {
  startedAt: number;
  updatedAt: number;
  pending: (Omit<PendingAsk, "holdUntil"> & { holdUntil: number | null }) | null;
}

export interface StoreOptions {
  now?: () => number;
  /** A session that says "working" and then goes silent this long reads as idle (the agent was probably killed). UNVERIFIED: 15 min. */
  staleWorkingMs?: number;
  /** Sessions with no event for this long are forgotten. */
  forgetMs?: number;
  max?: number;
  onChange?: (s: Session) => void;
  onRemove?: (id: string) => void;
}

const TERMINALS: Record<string, [string, string]> = {
  Apple_Terminal: ["Terminal", "com.apple.Terminal"],
  "iTerm.app": ["iTerm2", "com.googlecode.iterm2"],
  ghostty: ["Ghostty", "com.mitchellh.ghostty"],
  WarpTerminal: ["Warp", "dev.warp.Warp-Stable"],
  WezTerm: ["WezTerm", "com.github.wez.wezterm"],
  vscode: ["VS Code", "com.microsoft.VSCode"],
  kitty: ["kitty", "net.kovidgoyal.kitty"],
  Alacritty: ["Alacritty", "org.alacritty"],
};
const BUNDLE = /^[A-Za-z0-9][A-Za-z0-9.-]{1,118}$/;

export function terminalOf(env: HookIn["env"]): Session["terminal"] {
  const known = env.termProgram ? TERMINALS[env.termProgram] : undefined;
  // __CFBundleIdentifier names the app that launched the shell. UNVERIFIED that every terminal's children inherit it.
  const bundleId = env.bundleId && BUNDLE.test(env.bundleId) ? env.bundleId : known?.[1] ?? null;
  const name = known?.[0] ?? (env.termProgram ? env.termProgram.slice(0, 60) : null);
  if (!name && !bundleId) return null;
  return { name: name ?? bundleId!, bundleId };
}

function oneLine(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** One line about what a tool wants to do. Read as data, never as an instruction (ADR 0011). */
export function summarise(tool: string, input: unknown): string {
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>;
    for (const k of ["command", "file_path", "path", "url", "pattern", "query", "question", "description"]) {
      const v = str(o[k]);
      if (v) return oneLine(v, 200);
    }
    for (const v of Object.values(o)) { const s = str(v); if (s) return oneLine(s, 200); }
  }
  return oneLine(tool, 200);
}

export class SessionStore {
  private rows = new Map<string, Rec>();
  private now: () => number;
  constructor(private o: StoreOptions = {}) { this.now = o.now ?? Date.now; }

  private view(r: Rec): Session {
    const iso = (t: number) => new Date(t).toISOString();
    const { startedAt, updatedAt, pending, ...rest } = r;
    return { ...rest, startedAt: iso(startedAt), updatedAt: iso(updatedAt), pending: pending ? { ...pending, holdUntil: pending.holdUntil ? iso(pending.holdUntil) : null } : null };
  }
  list(): Session[] { return [...this.rows.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((r) => this.view(r)); }
  get(id: string): Session | null { const r = this.rows.get(id); return r ? this.view(r) : null; }
  /** Sessions that need you: the Dock badge. */
  attention(): number { let n = 0; for (const r of this.rows.values()) if (NEEDS_YOU.has(r.status)) n++; return n; }

  private emit(r: Rec) { this.o.onChange?.(this.view(r)); }
  private drop(id: string) { if (this.rows.delete(id)) this.o.onRemove?.(id); }

  /**
   * Apply one hook call. Returns the session it touched (null when it says nothing about a session) and whether the
   * call is a permission question the gateway may hold (`ask`).
   */
  ingest(h: HookIn, requestId: string): { session: Session | null; ask: boolean } {
    const sid = str(h.payload.session_id) ?? str(h.payload.sessionId);
    if (!sid || sid.length > 200) return { session: null, ask: false };
    const id = `${h.agent}:${sid}`;
    const t = this.now();
    // Sub-agent activity never drives the parent's status; it only moves the count (Paradev does the same).
    const isSub = str(h.payload.agent_id) !== null || SUBAGENT_EVENTS.has(h.event);
    let r = this.rows.get(id);
    if (!r) {
      if (h.event === "SessionEnd") return { session: null, ask: false };
      r = {
        id, agent: h.agent, cwd: (str(h.payload.cwd) ?? "").slice(0, 4096), project: "", status: "idle", activity: null,
        startedAt: t, updatedAt: t, subagents: 0, terminal: terminalOf(h.env), pending: null,
      };
      r.project = r.cwd ? basename(r.cwd).slice(0, 200) : "";
      this.rows.set(id, r);
      this.evict();
    }
    r.updatedAt = t;
    const cwd = str(h.payload.cwd);
    if (cwd && cwd !== r.cwd) { r.cwd = cwd.slice(0, 4096); r.project = basename(cwd).slice(0, 200); }
    r.terminal = r.terminal ?? terminalOf(h.env);

    if (SUBAGENT_EVENTS.has(h.event) || (isSub && h.event !== "PermissionRequest")) {
      if (h.event === "SubagentStart") r.subagents++;
      if (h.event === "SubagentStop") r.subagents = Math.max(0, r.subagents - 1);
      this.emit(r);
      return { session: this.view(r), ask: false };
    }

    const ev: Lifecycle | null = mapEvent(h.event, h.payload);
    if (ev === null) { this.emit(r); return { session: this.view(r), ask: false }; }
    const next = transition(r.status, ev, false);
    if (next === null) { this.drop(id); return { session: null, ask: false }; }
    r.status = next;
    const tool = str(h.payload.tool_name) ?? "";
    if (ev === "PermissionRequest") {
      r.pending = { requestId, tool: tool || h.event, summary: summarise(tool, h.payload.tool_input ?? h.payload.message ?? h.payload), holdable: false, holdUntil: null };
      r.activity = oneLine(`wants ${r.pending.tool}: ${r.pending.summary}`, 300);
    } else {
      if (ev !== "Attached") r.pending = null;
      if (ev === "Start") r.activity = h.event === "UserPromptSubmit" ? null : tool ? oneLine(tool, 80) : r.activity;
      if (ev === "Stop") r.activity = str(h.payload.last_assistant_message) ? oneLine(String(h.payload.last_assistant_message), 300) : null;
      if (ev === "Failed") r.activity = oneLine(str(h.payload.error_details) ?? str(h.payload.error_message) ?? str(h.payload.error) ?? "the turn failed", 300);
    }
    this.emit(r);
    return { session: this.view(r), ask: ev === "PermissionRequest" };
  }

  /** The gateway is (or is no longer) holding this question open. */
  setHold(id: string, requestId: string, until: number | null) {
    const r = this.rows.get(id);
    if (!r?.pending || r.pending.requestId !== requestId) return;
    r.pending = { ...r.pending, holdable: until !== null, holdUntil: until };
    this.emit(r);
  }

  /** You answered a held question: the agent carries on. */
  answered(id: string, requestId: string) {
    const r = this.rows.get(id);
    if (!r || r.pending?.requestId !== requestId) return;
    r.pending = null; r.status = "working"; r.activity = null; r.updatedAt = this.now();
    this.emit(r);
  }

  /** You looked at it: a finished session stops asking for attention. Only `review` and `failed` clear. */
  seen(id: string): boolean {
    const r = this.rows.get(id);
    if (!r) return false;
    if (r.status === "review" || r.status === "failed") { r.status = "idle"; r.updatedAt = this.now(); this.emit(r); }
    return true;
  }
  dismiss(id: string): boolean { if (!this.rows.has(id)) return false; this.drop(id); return true; }

  /** Quiet housekeeping: a "working" session that went silent reads idle; very old rows are forgotten. */
  sweep() {
    const t = this.now(), stale = this.o.staleWorkingMs ?? 15 * 60_000, forget = this.o.forgetMs ?? 12 * 3600_000;
    for (const r of [...this.rows.values()]) {
      if (t - r.updatedAt > forget) { this.drop(r.id); continue; }
      if (r.status === "working" && t - r.updatedAt > stale) { r.status = "idle"; this.emit(r); }
    }
  }

  private evict() {
    const max = this.o.max ?? 100;
    if (this.rows.size <= max) return;
    const order: SessionStatus[] = ["idle", "review", "working", "failed", "permission"];
    const victim = [...this.rows.values()].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.updatedAt - b.updatedAt)[0];
    if (victim) this.drop(victim.id);
  }
}
