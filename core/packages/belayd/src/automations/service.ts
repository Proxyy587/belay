// Automations (B-043): a prompt for the user's own agent, a trigger, a target and limits. This file decides everything: which
// trigger fires, whether a run may start (daily limit, one at a time, overlap policy), what the agent is told, and what the run
// history keeps. A run is an ordinary workspace plus an agent turn through `agent.send`: it asks like any other (ADR 0005), a run
// never gets a mode that skips questions, and whatever arrives with a trigger is passed to the agent as marked, untrusted data
// (ADR 0011, ADR 0034). A run blocked on a question shows as needs-you through the same approval the workspace already raises.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { Automation, AutomationRun, AutomationSpec, WebhookDelivery, type AgentEvent, type AutomationRow, type RunSource } from "@belay/protocol";
import type { Result } from "../crew/registry";
import { gitRun, type Run } from "../workspaces/git";
import { randomAlnum } from "../workspaces/names";
import { dueRuns, describeTimed, nextTimed, parseCron } from "./when";
import { DEFAULT_GUARD, DeliveryGuard, type GuardOptions } from "./guard";
import { SOURCES, deliveryId, verifySignature, matchesEvent, matchesFilters, untrustedBlock, type Incoming } from "./sources";
import type { Candidate } from "../notify/policy";
import { Debounce, ignored, newGitEvents, pathProblem, realWatch, snapshot, subjectOf, type Refs, type WatchFn } from "./watch";

export const MAX_AUTOMATIONS = 50;
export const MAX_RUNS_KEPT = 30;
const MAX_QUEUED = 3;
const GIT_POLL_MS = 30_000;
/** After a run ends, file changes for this long are the run's own doing and do not start another. */
const SETTLE_MS = 5000;

/** Modes that ask. An automation is unattended, so a mode that skips questions is never given to it (Claude: manual and plan). */
export const ASKING_MODES = ["manual", "default", "plan", "ask", "build", "untrusted"];

export interface ExecDeps {
  /** A fresh worktree for a project: the workspace id. */
  createWorkspace(projectId: string, title: string): Promise<Result<string>>;
  projectAlive(projectId: string): boolean;
  workspaceAlive(id: string): boolean;
  send(a: { workspaceId: string; engine: string; text: string; model?: string; mode?: string }): Promise<{ ok: true } | { ok: false; why: string }>;
  /** Stop the turn; false when nothing was running. */
  stop(workspaceId: string): boolean;
  changed(workspaceId: string): Promise<string[]>;
  /** The folder a gate command runs in: the project's folder, or the workspace's. */
  cwdOf?(target: AutomationSpec["target"]): string | undefined;
  emit(type: string, data: object): void;
}

/** What a run says to the notification policy (the policy, not this file, decides whether anything is shown). */
export type NotifyFn = (c: Candidate) => void;

export interface Options {
  file: string;
  exec: ExecDeps;
  socketPath: string;
  now?: () => Date;
  /** Event triggers: deliveries a minute per automation, and how long a delivery id is remembered. */
  hookRate?: Partial<GuardOptions>;
  run?: Run;
  watch?: WatchFn;
  notify?: NotifyFn;
  /** Runs a gate command (argv, no shell). `code` is null when it timed out or could not start. */
  gate?: GateFn;
}

export type GateFn = (argv: string[], cwd: string | undefined) => Promise<{ code: number | null; why?: string }>;
export const GATE_MS = 20_000;
export const MAX_DELIVERIES = 30;

/** Split a gate line into argv: spaces separate, single or double quotes group, a backslash escapes the next character. Null on an open quote. */
export function gateArgv(line: string): string[] | null {
  const out: string[] = [];
  let cur = "", has = false, q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { if (c === q) q = null; else if (c === "\\" && q === '"' && i + 1 < line.length) cur += line[++i]; else cur += c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (c === "\\" && i + 1 < line.length) { cur += line[++i]; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) { out.push(cur); cur = ""; has = false; } continue; }
    cur += c; has = true;
  }
  if (q) return null;
  if (has || cur) out.push(cur);
  return out;
}

const realGate: GateFn = async (argv, cwd) => {
  try {
    const p = Bun.spawn(argv, { cwd, stdout: "ignore", stderr: "ignore", stdin: "ignore" });
    const timer = setTimeout(() => p.kill(), GATE_MS);
    const code = await p.exited;
    clearTimeout(timer);
    return p.killed ? { code: null, why: `timed out after ${GATE_MS / 1000} s` } : { code };
  } catch (e) { return { code: null, why: e instanceof Error ? e.message.slice(0, 100) : "could not start" }; }
};

interface Rec extends Automation { secret: string; anchor: string | null; checkedAt: string | null }
interface Payload { source: string; event: string; summary: string; body: string }

const ACTIVE = new Set(["queued", "running", "needs-you"]);
const busy = (why: string) => /already working|still working/.test(why);
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

/** The mode an automation run may use: asking modes only; Claude Code gets its asking mode named outright. */
export function safeMode(engine: string, mode: string | undefined): Result<string | undefined> {
  if (mode === undefined || mode === "") return ok(engine === "claude" ? "manual" : undefined);
  if (!ASKING_MODES.includes(mode)) return no("an automation can't run in a mode that skips questions: pick Ask first or Plan");
  return ok(mode);
}

export class Automations {
  private recs: Rec[] = [];
  private runs: AutomationRun[] = [];
  private deliveries: Record<string, WebhookDelivery[]> = {};
  private payloads = new Map<string, Payload>();
  private buffers = new Map<string, string>();
  private baselines = new Map<string, Refs>();
  private lastPoll = new Map<string, number>();
  private gitIssue = new Map<string, string>();
  private ended = new Map<string, number>();
  private watchers = new Map<string, { key: string; close(): void }>();
  private lastSave = 0;
  private now: () => Date;
  private guard: DeliveryGuard;
  private git: Run;
  private watchFn: WatchFn;

  constructor(private o: Options) {
    this.now = o.now ?? (() => new Date());
    this.guard = new DeliveryGuard({ ...DEFAULT_GUARD, ...o.hookRate }, () => this.now().getTime());
    this.git = o.run ?? gitRun;
    this.watchFn = o.watch ?? realWatch;
    this.load();
  }

  // ---------------------------------------------------------------- persistence

  private load() {
    try {
      const j = JSON.parse(readFileSync(this.o.file, "utf8"));
      for (const x of Array.isArray(j?.automations) ? j.automations : []) {
        const a = Automation.safeParse(x);
        if (a.success && typeof x.secret === "string" && x.secret.length >= 32) this.recs.push({ ...a.data, secret: x.secret, anchor: typeof x.anchor === "string" ? x.anchor : null, checkedAt: typeof x.checkedAt === "string" ? x.checkedAt : null });
      }
      for (const x of Array.isArray(j?.runs) ? j.runs : []) {
        const r = AutomationRun.safeParse(x);
        if (r.success && this.recs.some((a) => a.id === r.data.automationId)) this.runs.push(r.data);
      }
      const d = j?.deliveries;
      if (d && typeof d === "object") for (const [id, list] of Object.entries(d)) {
        if (!this.recs.some((a) => a.id === id) || !Array.isArray(list)) continue;
        this.deliveries[id] = list.flatMap((x) => { const p = WebhookDelivery.safeParse(x); return p.success ? [p.data] : []; }).slice(0, MAX_DELIVERIES);
      }
    } catch { this.recs = []; this.runs = []; this.deliveries = {}; }
    // Whatever was in flight when belayd stopped is over: say so rather than leave it looking alive.
    const t = this.now().toISOString();
    for (const r of this.runs) if (ACTIVE.has(r.status)) { r.status = "interrupted"; r.endedAt = t; r.waiting = null; r.note = "Belay stopped while this was in progress"; }
  }

  private save(force = true) {
    const t = this.now().getTime();
    if (!force && t - this.lastSave < 60_000) return;
    this.lastSave = t;
    try {
      mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.o.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, automations: this.recs, runs: this.runs, deliveries: this.deliveries }), { mode: 0o600 });
      renameSync(tmp, this.o.file);
      chmodSync(this.o.file, 0o600);
    } catch { /* a lost write costs history, never a run */ }
  }

  // ---------------------------------------------------------------- the list

  get(id: string) { return this.recs.find((a) => a.id === id); }
  runsOf(id: string): AutomationRun[] { return this.runs.filter((r) => r.automationId === id).reverse(); }
  /** The last webhook deliveries to `id`, newest first. */
  deliveriesOf(id: string): WebhookDelivery[] { return this.deliveries[id] ?? []; }
  logDelivery(id: string, d: { status: number; event: string | null; note: string; runId: string | null }) {
    if (!this.get(id)) return;
    const list = this.deliveries[id] ??= [];
    list.unshift({ at: this.now().toISOString(), status: d.status, event: d.event ? d.event.slice(0, 100) : null, note: d.note.slice(0, 200), runId: d.runId as WebhookDelivery["runId"] });
    list.length = Math.min(list.length, MAX_DELIVERIES);
    this.save(false);
  }
  private activeRun(id: string) { return this.runs.find((r) => r.automationId === id && ACTIVE.has(r.status)); }
  private running(id: string) { return this.runs.find((r) => r.automationId === id && (r.status === "running" || r.status === "needs-you")); }

  private midnight(): number { const n = this.now(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime(); }
  private runsToday(id: string): number { const m = this.midnight(); return this.runs.filter((r) => r.automationId === id && r.status !== "skipped" && r.status !== "missed" && Date.parse(r.at) >= m).length; }

  private whenWords(a: Automation): string {
    const t = a.trigger;
    switch (t.kind) {
      case "manual": return "manual";
      case "schedule": return describeTimed(t);
      case "webhook": return `when ${t.source === "webhook" ? "a webhook arrives" : `${SOURCES[t.source].label} sends`}${t.event ? ` ${t.event}` : ""}`;
      case "files": return `when files change in ${t.path}`;
      case "git": return t.on === "tag" ? "on a new tag" : `on a new commit${t.branch ? ` to ${t.branch}` : ""}`;
    }
  }

  private issue(a: Automation): string | null {
    if (a.trigger.kind === "files") return pathProblem(a.trigger.path);
    if (a.trigger.kind === "git") return this.gitIssue.get(a.id) ?? null;
    if (a.target.kind === "project" && !this.o.exec.projectAlive(a.target.projectId)) return "its project was removed";
    if (a.target.kind === "workspace" && !this.o.exec.workspaceAlive(a.target.workspaceId)) return "its workspace is gone or archived";
    return null;
  }

  row(a: Rec): AutomationRow {
    const { secret: _s, anchor, checkedAt: _c, ...pub } = a;
    const mine = this.runsOf(a.id);
    const next = a.enabled && a.trigger.kind === "schedule" ? nextTimed(a.trigger, this.now(), anchor ? new Date(anchor) : null) : null;
    return { ...pub, when: this.whenWords(a), next: next?.toISOString() ?? null, active: mine.find((r) => ACTIVE.has(r.status)) ?? null, last: mine.find((r) => !ACTIVE.has(r.status)) ?? null, runsToday: this.runsToday(a.id), issue: this.issue(a) };
  }

  state() { return { automations: this.recs.map((a) => this.row(a)), socket: this.o.socketPath }; }
  private emitState() { this.o.exec.emit("automation.state", this.state()); }
  private emitRun(r: AutomationRun) { this.o.exec.emit("automation.run.updated", { run: r }); this.emitState(); }

  // ---------------------------------------------------------------- create, change, remove

  private check(spec: AutomationSpec): Result<AutomationSpec> {
    const name = spec.name.trim();
    if (!name) return no("give the automation a name");
    if (!spec.prompt.trim()) return no("say what the agent should do");
    const mode = safeMode(spec.agent.engine, spec.agent.mode);
    if (!mode.ok) return mode;
    const t = spec.trigger;
    if (t.kind === "schedule") {
      if ((t.schedule === undefined) === (t.cron === undefined)) return no("give a schedule or a cron line, not both");
      if (t.cron !== undefined && !parseCron(t.cron)) return no("that cron line is not valid");
      if (t.schedule?.kind === "event") return no("an automation schedule is a time, not an event");
      if (t.schedule?.kind === "every" && t.schedule.minutes < 5) return no("an automation can run at most every 5 minutes");
      if (t.schedule?.kind === "once" && Date.parse(t.schedule.at) <= this.now().getTime()) return no("that time has already passed");
    }
    if (t.kind === "files" && !isAbsolute(t.path)) return no("give the full path to the folder to watch");
    if (t.kind === "git") {
      if (!isAbsolute(t.repo)) return no("give the full path to the repository");
      if (t.branch !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(t.branch)) return no("that branch name is not allowed");
    }
    if (t.kind === "webhook" && t.event !== undefined && !/^[A-Za-z0-9_.:*-]+$/.test(t.event)) return no("that event type has characters that are not allowed");
    if (spec.gate !== undefined) {
      const g = spec.gate.trim();
      if (g && !gateArgv(g)?.length) return no("the gate command has an open quote");
    }
    if (spec.target.kind === "project" && !this.o.exec.projectAlive(spec.target.projectId)) return no("that project is not added yet");
    if (spec.target.kind === "workspace" && !this.o.exec.workspaceAlive(spec.target.workspaceId)) return no("that workspace is gone or archived");
    const gate = spec.gate?.trim() || undefined;
    return ok({ ...spec, gate, name: name.slice(0, 80), agent: { ...spec.agent, mode: mode.value } });
  }

  create(input: unknown): Result<AutomationRow> {
    const p = AutomationSpec.safeParse(input);
    if (!p.success) return no("that automation is not complete");
    if (this.recs.length >= MAX_AUTOMATIONS) return no(`that's ${MAX_AUTOMATIONS} automations; remove one first`);
    const c = this.check(p.data);
    if (!c.ok) return c;
    let id = `au-${randomAlnum(6)}`;
    while (this.get(id)) id = `au-${randomAlnum(6)}`;
    const secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const now = this.now().toISOString();
    const rec: Rec = { ...c.value, id, createdAt: now, secret, anchor: now, checkedAt: now };
    this.recs.push(rec);
    this.changed();
    return ok(this.row(rec));
  }

  update(id: string, input: unknown): Result<AutomationRow> {
    const a = this.get(id);
    if (!a) return no("that automation is gone");
    const p = AutomationSpec.safeParse(input);
    if (!p.success) return no("that automation is not complete");
    const c = this.check(p.data);
    if (!c.ok) return c;
    Object.assign(a, c.value);
    // Editing the time restarts its clock: nothing is owed for before the edit.
    a.anchor = a.checkedAt = this.now().toISOString();
    this.baselines.delete(id);
    this.changed();
    return ok(this.row(a));
  }

  setEnabled(id: string, enabled: boolean): Result<AutomationRow> {
    const a = this.get(id);
    if (!a) return no("that automation is gone");
    a.enabled = enabled;
    // Switching on does not owe the time it was off.
    if (enabled) { a.anchor = a.checkedAt = this.now().toISOString(); this.baselines.delete(id); }
    this.changed();
    return ok(this.row(a));
  }

  remove(id: string): boolean {
    const a = this.get(id);
    if (!a) return false;
    for (const r of this.runs.filter((x) => x.automationId === id && ACTIVE.has(x.status))) this.stopRun(r.id);
    this.recs = this.recs.filter((x) => x.id !== id);
    this.runs = this.runs.filter((r) => r.automationId !== id);
    delete this.deliveries[id];
    this.baselines.delete(id);
    this.changed();
    return true;
  }

  rotate(id: string): Result<string> {
    const a = this.get(id);
    if (!a) return no("that automation is gone");
    a.secret = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.save();
    return ok(a.secret);
  }

  secretInfo(id: string) {
    const a = this.get(id);
    if (!a) return null;
    const path = `/hook/${id}`, sock = this.o.socketPath.replace(/'/g, "'\\''");
    const ev = a.trigger.kind === "webhook" && a.trigger.event && !a.trigger.event.includes("*") ? a.trigger.event : "thing.happened";
    return {
      id, secret: a.secret, socket: this.o.socketPath, path,
      curl: `curl --unix-socket '${sock}' -X POST http://localhost${path} -H 'Authorization: Bearer ${a.secret}' -H 'X-Belay-Event: ${ev}' -d '{}'`,
      cli: `BELAY_TRIGGER_SOCKET='${sock}' BELAY_TRIGGER_SECRET='${a.secret}' belay-trigger ${id} --event ${ev} --data '{}'`,
    };
  }

  /** Constant-time check of a webhook's bearer secret. Unknown ids and wrong secrets look the same. */
  authorize(id: string, bearer: string | null): boolean {
    const a = this.get(id);
    const want = new TextEncoder().encode(a?.secret ?? "x".repeat(48));
    const got = new TextEncoder().encode(bearer ?? "");
    let diff = want.length ^ got.length;
    for (let i = 0; i < want.length; i++) diff |= want[i]! ^ (got[i] ?? 0);
    return !!a && diff === 0;
  }

  /** A delivery with no bearer may still be signed with this automation's secret. "none" and "invalid" are both a 401 to the caller. */
  verify(id: string, i: Incoming): "valid" | "invalid" | "none" {
    const a = this.get(id);
    if (!a) return "invalid";
    if (a.trigger.kind !== "webhook") return "none";
    return verifySignature(a.trigger.source, i.headers, i.raw, a.secret, this.now().getTime());
  }

  private changed() { this.save(); this.syncWatchers(); this.emitState(); }

  // ---------------------------------------------------------------- triggers

  private skipped(a: Rec, source: RunSource, cause: string | null, why: string, status: "skipped" | "missed" = "skipped"): AutomationRun {
    const last = this.runs.filter((r) => r.automationId === a.id).at(-1);
    const t = this.now().toISOString();
    if (last && last.status === status && last.note === why) {
      last.repeat = Math.min(100_000, last.repeat + 1);
      last.at = t;
      last.cause = cause;
      this.emitRun(last);
      return last;
    }
    const r = this.newRun(a, source, status, cause);
    r.note = why;
    r.endedAt = t;
    this.keep(a.id);
    this.save();
    this.emitRun(r);
    return r;
  }

  private newRun(a: Rec, source: RunSource, status: AutomationRun["status"], cause: string | null): AutomationRun {
    const r: AutomationRun = { id: `run-${randomAlnum(8)}`, automationId: a.id, status, source, at: this.now().toISOString(), startedAt: null, endedAt: null, workspaceId: null, outcome: null, files: [], waiting: null, note: null, cause: cause ? cause.slice(0, 200) : null, repeat: 1 };
    this.runs.push(r);
    return r;
  }

  private keep(id: string) {
    const mine = this.runs.filter((r) => r.automationId === id);
    let extra = mine.length - MAX_RUNS_KEPT;
    for (const r of mine) { if (extra <= 0) break; if (!ACTIVE.has(r.status)) { this.runs = this.runs.filter((x) => x !== r); extra--; } }
  }

  /** Ask for a run. Applies the rules in order: switched off (not for Run now), daily limit, one at a time with the overlap policy. */
  async trigger(id: string, source: RunSource, cause: string | null = null, payload?: Payload): Promise<Result<AutomationRun>> {
    const a = this.get(id);
    if (!a) return no("that automation is gone");
    if (!a.enabled && source !== "manual") return ok(this.skipped(a, source, cause, "it is switched off"));
    if (this.runsToday(id) >= a.limits.maxRunsPerDay) return ok(this.skipped(a, source, cause, `reached its limit of ${a.limits.maxRunsPerDay} runs a day`));
    if (source !== "manual") a.anchor = this.now().toISOString();
    // The gate is the cheap check before the expensive agent: a manual "Run now" is you saying yes, so it skips the check.
    if (a.gate && source !== "manual") {
      const argv = gateArgv(a.gate);
      if (!argv?.length) return ok(this.skipped(a, source, cause, "its gate command is not valid"));
      const g = await (this.o.gate ?? realGate)(argv, this.o.exec.cwdOf?.(a.target));
      if (g.code !== 0) return ok(this.skipped(a, source, cause, g.code === null ? `gate command ${g.why ?? "did not finish"}` : `gate command exited ${g.code}: nothing to do`));
    }
    if (this.activeRun(id)) {
      if (a.limits.overlap === "skip") return ok(this.skipped(a, source, cause, "the last run is still going"));
      if (this.runs.filter((r) => r.automationId === id && r.status === "queued").length >= MAX_QUEUED) return ok(this.skipped(a, source, cause, "too many are already waiting"));
      const q = this.newRun(a, source, "queued", cause);
      q.note = "waiting for the run in progress";
      if (payload) this.payloads.set(q.id, payload);
      this.save(); this.emitRun(q);
      return ok(q);
    }
    const r = this.newRun(a, source, "queued", cause);
    if (payload) this.payloads.set(r.id, payload);
    await this.start(r);
    return ok(r);
  }

  private prompt(a: Automation, run: AutomationRun): string {
    const p = this.payloads.get(run.id);
    return p ? `${a.prompt.trim()}\n${untrustedBlock(p)}` : a.prompt.trim();
  }

  private async start(r: AutomationRun) {
    const a = this.get(r.automationId);
    if (!a) return;
    r.status = "running";
    r.startedAt ??= this.now().toISOString();
    r.note = null;
    this.emitRun(r);
    if (!r.workspaceId) {
      if (a.target.kind === "project") {
        const w = await this.o.exec.createWorkspace(a.target.projectId, `${a.name} ${this.now().toISOString().slice(0, 16).replace("T", " ")}`.slice(0, 100));
        if (!w.ok) return this.finish(r, "failed", w.why);
        r.workspaceId = w.value;
      } else {
        if (!this.o.exec.workspaceAlive(a.target.workspaceId)) return this.finish(r, "failed", "its workspace is gone or archived");
        r.workspaceId = a.target.workspaceId;
      }
    }
    this.buffers.set(r.id, "");
    const sent = await this.o.exec.send({ workspaceId: r.workspaceId, engine: a.agent.engine, text: this.prompt(a, r), model: a.agent.model, mode: a.agent.mode });
    if (sent.ok) { this.save(); return; }
    // No free agent slot, or the workspace's agent is mid-turn: wait for a turn, never fail for it.
    if (busy(sent.why)) { r.status = "queued"; r.note = "waiting for a free agent"; this.emitRun(r); return; }
    return this.finish(r, "failed", sent.why);
  }

  private finish(r: AutomationRun, status: AutomationRun["status"], note: string | null, outcome: string | null = null) {
    r.status = status;
    r.note = note;
    r.outcome = outcome;
    r.waiting = null;
    r.endedAt = this.now().toISOString();
    this.payloads.delete(r.id);
    this.buffers.delete(r.id);
    this.ended.set(r.automationId, this.now().getTime());
    this.keep(r.automationId);
    this.save();
    this.emitRun(r);
    this.tell(r, status, outcome);
    void this.pump();
  }

  /** The workspace belongs to a run in progress, so the agent layer should not also announce it. */
  ownsWorkspace(workspaceId: string): boolean { return this.runs.some((r) => r.workspaceId === workspaceId && ACTIVE.has(r.status)); }

  private tell(r: AutomationRun, status: AutomationRun["status"], outcome: string | null) {
    const a = this.get(r.automationId);
    if (!a || !this.o.notify) return;
    const link = { automationId: a.id, runId: r.id, ...(r.workspaceId ? { workspaceId: r.workspaceId } : {}) };
    if (status === "done") this.o.notify({ kind: "finished", title: `${a.name} finished`, body: (outcome ?? "").trim().slice(0, 300), result: outcome, link, routineId: a.id });
    else if (status === "failed") this.o.notify({ kind: "failed", title: `${a.name} failed`, body: (r.note ?? "it did not finish").slice(0, 300), link, routineId: a.id });
  }

  /** Start the oldest waiting run of each automation that has nothing running. */
  async pump() {
    for (const a of this.recs) {
      if (this.running(a.id)) continue;
      const next = this.runs.find((r) => r.automationId === a.id && r.status === "queued");
      if (next) await this.start(next);
    }
  }

  stopRun(runId: string): boolean {
    const r = this.runs.find((x) => x.id === runId);
    if (!r || !ACTIVE.has(r.status)) return false;
    if (r.status === "queued" || !r.workspaceId || !this.o.exec.stop(r.workspaceId)) this.finish(r, "stopped", "stopped by you");
    return true;
  }

  // ---------------------------------------------------------------- the agent's side

  onAgentEvent(workspaceId: string, e: AgentEvent) {
    const r = this.runs.find((x) => x.workspaceId === workspaceId && (x.status === "running" || x.status === "needs-you"));
    if (!r) return;
    switch (e.kind) {
      case "text": this.buffers.set(r.id, ((this.buffers.get(r.id) ?? "") + e.text).slice(-20_000)); return;
      case "approval":
        r.status = "needs-you"; r.waiting = e.title; this.save(); this.emitRun(r);
        this.o.notify?.({ kind: "approval", title: `${this.get(r.automationId)?.name ?? "A routine"} needs you`, body: e.title.slice(0, 300), link: { automationId: r.automationId, runId: r.id, ...(r.workspaceId ? { workspaceId: r.workspaceId } : {}) }, routineId: r.automationId });
        return;
      case "approval.resolved": if (r.status === "needs-you") { r.status = "running"; r.waiting = null; this.emitRun(r); } return;
      case "done": {
        const text = (this.buffers.get(r.id) ?? "").trim();
        const status = e.reason === "end" ? "done" : e.reason === "cancelled" ? "stopped" : "failed";
        const note = status === "done" ? null : status === "stopped" ? "stopped" : (e.message ?? "the agent reported an error");
        void this.o.exec.changed(workspaceId).catch(() => [] as string[]).then((files) => {
          r.files = files.slice(0, 100).map((f) => f.slice(0, 300));
          this.finish(r, status, note, (text || e.message || "").slice(-4000) || null);
        });
        return;
      }
      default: return;
    }
  }

  // ---------------------------------------------------------------- time, files, git, webhooks

  /** Called every few seconds by the core's clock. */
  async tick(at: Date = this.now()) {
    for (const a of this.recs) {
      if (!a.enabled) continue;
      const t = a.trigger;
      if (t.kind === "schedule") {
        const since = new Date(a.checkedAt ?? a.createdAt);
        const due = dueRuns(t, since, at, a.anchor ? new Date(a.anchor) : null);
        a.checkedAt = at.toISOString();
        if (due.kind === "on-time") await this.fire(a, "schedule", null);
        else if (due.kind === "missed") {
          const cause = `missed ${due.count} while the Mac was off or asleep`;
          if (t.catchUp === "once") await this.fire(a, "catch-up", cause);
          else { a.anchor = at.toISOString(); this.skipped(a, "schedule", cause, "missed while the Mac was asleep (catch-up is off)", "missed"); }
        }
      } else if (t.kind === "git") await this.pollGit(a, at);
    }
    await this.pump();
    this.save(false);
  }

  private async fire(a: Rec, source: RunSource, cause: string | null) {
    await this.trigger(a.id, source, cause);
    if (a.trigger.kind === "schedule" && a.trigger.schedule?.kind === "once") { a.enabled = false; this.changed(); }
  }

  private async pollGit(a: Rec, at: Date) {
    const t = a.trigger;
    if (t.kind !== "git") return;
    if (at.getTime() - (this.lastPoll.get(a.id) ?? 0) < GIT_POLL_MS) return;
    this.lastPoll.set(a.id, at.getTime());
    const snap = await snapshot(this.git, t.repo);
    if (!snap) { this.gitIssue.set(a.id, "that is not a git repository"); return; }
    this.gitIssue.delete(a.id);
    const prev = this.baselines.get(a.id);
    this.baselines.set(a.id, snap);
    // The first look only learns where things are: commits made while Belay was closed are not replayed.
    if (!prev) return;
    for (const ev of newGitEvents(prev, snap, t.on, t.branch).slice(0, 3)) {
      const subject = await subjectOf(this.git, t.repo, ev.sha);
      const what = ev.on === "tag" ? `new tag ${ev.ref}` : `new commit on ${ev.ref} (${ev.sha.slice(0, 7)})`;
      await this.trigger(a.id, "git", what, { source: "git", event: ev.on === "tag" ? "git.tag" : "git.commit", summary: what, body: JSON.stringify({ ref: ev.ref, sha: ev.sha, previous: ev.previous, subject }) });
    }
  }

  /** Folder watchers follow the list: one per enabled files automation, closed when it changes or goes. */
  syncWatchers() {
    const want = new Map<string, string>();
    for (const a of this.recs) if (a.enabled && a.trigger.kind === "files" && !pathProblem(a.trigger.path)) want.set(a.id, `${a.trigger.path}\0${a.trigger.debounceMs}`);
    for (const [id, w] of this.watchers) if (want.get(id) !== w.key) { w.close(); this.watchers.delete(id); }
    for (const [id, key] of want) {
      if (this.watchers.has(id)) continue;
      const a = this.get(id)!;
      if (a.trigger.kind !== "files") continue;
      const deb = new Debounce(a.trigger.debounceMs, (paths) => void this.fileEvent(id, paths));
      try {
        const w = this.watchFn(a.trigger.path, (rel) => { if (!ignored(rel)) deb.poke(rel); });
        this.watchers.set(id, { key, close: () => { deb.cancel(); w.close(); } });
      } catch { /* shown as the row's issue on the next look */ }
    }
  }

  async fileEvent(id: string, paths: string[]) {
    const a = this.get(id);
    if (!a || !a.enabled) return;
    // A run's own edits (or the quiet moment after) must not start the next run.
    if (this.activeRun(id) || this.now().getTime() - (this.ended.get(id) ?? 0) < SETTLE_MS) return;
    const shown = paths.slice(0, 20);
    const what = `${paths.length} file${paths.length === 1 ? "" : "s"} changed`;
    await this.trigger(id, "files", what, { source: "files", event: "files.changed", summary: what, body: JSON.stringify({ changed: shown, more: Math.max(0, paths.length - shown.length) }) });
  }

  /** A webhook arrived for `id` (already authorised). Matches the declared or derived event type and the filters. */
  async deliver(id: string, i: Incoming): Promise<{ status: number; body: Record<string, unknown> }> {
    const r = await this.deliverInner(id, i);
    const b = r.body as { event?: string; matched?: boolean; runId?: string; error?: string; duplicate?: boolean; ignored?: string; status?: string; note?: string | null };
    const note = r.status === 429 ? "too many deliveries"
      : b.error ? b.error
      : b.duplicate ? "already seen (duplicate delivery)"
      : b.matched === false ? "no event or filter matched"
      : b.ignored ? `matched, ${b.ignored}`
      : b.runId ? (b.status === "skipped" ? `matched, run skipped: ${b.note ?? ""}` : "started a run") : "accepted";
    this.logDelivery(id, { status: r.status, event: b.event ?? i.declared ?? null, note, runId: b.runId ?? null });
    return r;
  }

  private async deliverInner(id: string, i: Incoming): Promise<{ status: number; body: Record<string, unknown> }> {
    const a = this.get(id);
    if (!a || a.trigger.kind !== "webhook") return { status: 400, body: { error: "this automation has no webhook trigger" } };
    const src = SOURCES[a.trigger.source];
    const wait = this.guard.take(id);
    if (wait > 0) return { status: 429, body: { error: `too many deliveries: wait ${wait} s`, retryAfter: wait } };
    const n = src.normalize(i);
    if (!n.ok) return { status: 400, body: { error: n.why } };
    if (!matchesEvent(a.trigger.event, n.value.event) || !matchesFilters(a.trigger.filters, i.body)) return { status: 202, body: { ok: true, matched: false, event: n.value.event } };
    if (!a.enabled) return { status: 202, body: { ok: true, matched: true, ignored: "switched off" } };
    const did = deliveryId(src.id, i.headers);
    if (did && this.guard.seen(id, did)) return { status: 200, body: { ok: true, duplicate: true } };
    const r = await this.trigger(id, "webhook", n.value.summary, { source: src.id, event: n.value.event, summary: n.value.summary, body: i.raw });
    return r.ok ? { status: 202, body: { ok: true, matched: true, runId: r.value.id, status: r.value.status, note: r.value.note } } : { status: 404, body: { error: r.why } };
  }

  close() { for (const w of this.watchers.values()) w.close(); this.watchers.clear(); this.save(); }
}
