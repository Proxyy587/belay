// Races: one prompt, 2 to 5 contenders, each its own worktree (same base commit, own branch) and its own agent session.
// This decides who starts when (never above the agent limit; extras queue), follows each contender from the agent's events,
// compares them, and on a pick keeps one and archives the rest through the workspace guards. Never pushes, never forces.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Race as RaceSchema, MAX_CONTENDERS, MIN_CONTENDERS, type AgentEvent, type AgentId, type CompareFile, type Contender, type ContenderSpec, type Effort, type Race, type RaceCompare } from "@belay/protocol";
import type { Workspaces } from "../workspaces/service";
import { randomAlnum, validRelPath } from "../workspaces/names";
import { realVerify, type VerifyRunner } from "./verify";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

/** The part of the agent manager a race uses. */
export interface RaceAgents {
  send(req: { workspaceId: string; engine: AgentId; text: string; model?: string; mode?: string; effort?: Effort; account?: string }): Promise<{ ok: true } | { ok: false; why: string }>;
  stop(ws: string): boolean;
  release(ws: string): void;
  running(): number;
  limit(): number;
}

export interface RaceDeps {
  workspaces: Workspaces;
  agents: RaceAgents;
  /** races.json; omitted: kept in memory only. */
  file?: string;
  /** A race changed: tell every client. */
  push(race: Race): void;
  env?: Record<string, string | undefined>;
  verify?: VerifyRunner;
  now?: () => Date;
}

export interface CreateRace {
  projectId: string; title: string; prompt: string; base?: string; contenders: ContenderSpec[];
  verify?: string; verifyTimeoutSec?: number;
  /** True only for a race made from the user's own race form over the shell socket. A verify command runs outside the approval rope, so anything else (an agent's tool, a routine) is refused one. */
  fromUser?: boolean;
}

const NO_VERIFY = { state: "none", code: null, tail: "", ms: null } as const;
const ACTIVE = new Set(["queued", "working", "needs-you"]);
const TERMINAL = new Set(["done", "failed", "stopped"]);
const STATS_EVERY_MS = 1500;
const firstLine = (s: string) => s.trim().split("\n")[0]?.slice(0, 300) || "something went wrong";

/** `cancelling`: Belay stopped this one and the agent's closing `done` has not arrived yet, so late events must not reopen it. */
interface Runtime { raceId: string; approvals: Set<string>; lastStats: number; cancelling: boolean }

export class Races {
  private races: Race[] = [];
  private rt = new Map<string, Runtime>();
  private verifyAbort = new Map<string, AbortController>();
  private pumping: Promise<void> | null = null;
  private again = false;
  private busy = new Set<string>();
  private now: () => Date;
  private verifyRun: VerifyRunner;

  constructor(private d: RaceDeps) {
    this.now = d.now ?? (() => new Date());
    this.verifyRun = d.verify ?? realVerify(d.env ?? process.env);
    this.load();
  }

  // ---- persistence

  private load() {
    if (!this.d.file || !existsSync(this.d.file)) return;
    try {
      const j = JSON.parse(readFileSync(this.d.file, "utf8"));
      this.races = (Array.isArray(j?.races) ? j.races : []).flatMap((r: unknown) => { const p = RaceSchema.safeParse(r); return p.success ? [p.data] : []; });
    } catch { this.races = []; }
    // The agents of a race that was running when belayd quit are gone: nothing is left queued or working. The chats can be resumed by hand.
    const t = this.now().toISOString();
    for (const r of this.races) {
      for (const c of r.contenders) {
        if (ACTIVE.has(c.state)) { c.state = "stopped"; c.endedAt = c.startedAt ? t : null; c.note = "belayd restarted before this one finished"; }
        if (c.verify.state === "running") c.verify = { state: "failed", code: null, tail: "interrupted by a restart", ms: null };
        this.track(r, c);
      }
      this.settle(r);
    }
    this.save();
  }

  private save() {
    if (!this.d.file) return;
    try {
      mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.d.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ races: this.races }, null, 1), { mode: 0o600 });
      renameSync(tmp, this.d.file);
      chmodSync(this.d.file, 0o600);
    } catch { /* a lost record only costs the history */ }
  }

  private track(r: Race, c: Contender) { if (!this.rt.has(c.workspaceId)) this.rt.set(c.workspaceId, { raceId: r.id, approvals: new Set(), lastStats: 0, cancelling: false }); }

  // ---- reading

  /** A copy with elapsed time filled in from the clock. */
  private view(r: Race): Race {
    const now = this.now().getTime();
    const copy: Race = JSON.parse(JSON.stringify(r));
    for (const c of copy.contenders) {
      if (c.startedAt) c.elapsedMs = Math.max(0, (c.endedAt ? Date.parse(c.endedAt) : now) - Date.parse(c.startedAt));
    }
    return copy;
  }

  list(): Race[] { return this.races.map((r) => this.view(r)); }
  get(id: string): Race | undefined { const r = this.races.find((x) => x.id === id); return r && this.view(r); }
  private find(id: string) { return this.races.find((x) => x.id === id); }

  private emit(r: Race) { this.save(); this.d.push(this.view(r)); }

  /** running while anyone is queued, working, waiting for you or being verified; finished otherwise; picked stays picked. */
  private settle(r: Race) {
    if (r.status === "picked") return;
    r.status = r.contenders.some((c) => ACTIVE.has(c.state) || c.verify.state === "running") ? "running" : "finished";
  }

  // ---- creating and starting

  async create(req: CreateRace): Promise<Result<Race>> {
    const n = req.contenders.length;
    if (n < MIN_CONTENDERS || n > MAX_CONTENDERS) return no(`a race needs ${MIN_CONTENDERS} to ${MAX_CONTENDERS} contenders`);
    const prompt = req.prompt.trim();
    if (!prompt) return no("write the prompt they all get");
    const verify = req.verify?.trim() || null;
    if (verify && !req.fromUser) return no("a verify command can only come from your own race form");
    if (verify && /[\0\r\n]/.test(verify)) return no("the verify command must be one line");
    const base = await this.d.workspaces.resolveBase(req.projectId, req.base);
    if (!base.ok) return base;
    const first = prompt.split("\n").find((l) => l.trim())?.trim() ?? prompt;
    const title = (req.title.trim() || (first.length > 60 ? first.slice(0, 57).trim() + "…" : first)).slice(0, 60);
    const stem = title.slice(0, 34).trim() || "race";

    // Every contender starts from the very same commit, so their diffs are comparable.
    const made: { n: number; ws: string; branch: string }[] = [];
    for (let i = 1; i <= n; i++) {
      const w = await this.d.workspaces.createWorkspace(req.projectId, `${stem} ${i}`, "", base.value.sha);
      if (!w.ok) {
        for (const m of made) await this.d.workspaces.archive(m.ws, true); // branches are kept; nothing else is
        return no(w.why);
      }
      made.push({ n: i, ws: w.value.id, branch: w.value.branch });
    }
    let id = `race-${randomAlnum(6)}`;
    while (this.races.some((r) => r.id === id)) id = `race-${randomAlnum(6)}`;
    const race: Race = {
      id, projectId: req.projectId, title, prompt, base: base.value.base, baseSha: base.value.sha, createdAt: this.now().toISOString(),
      status: "running", winner: null, verifyCommand: verify, verifyTimeoutSec: req.verifyTimeoutSec ?? 120,
      contenders: req.contenders.map((s, i): Contender => ({
        n: i + 1, workspaceId: made[i]!.ws, engine: s.engine, model: s.model ?? null, mode: s.mode ?? null, effort: s.effort ?? null, account: s.account ?? null,
        branch: made[i]!.branch, state: "queued", startedAt: null, endedAt: null, elapsedMs: 0, files: 0, additions: 0, deletions: 0,
        costUsd: null, contextPercent: null, note: null, verify: { ...NO_VERIFY },
      })),
    };
    this.races.push(race);
    for (const c of race.contenders) this.track(race, c);
    this.emit(race);
    void this.pump();
    return ok(this.view(race));
  }

  /** Start queued contenders while there is room under the agent limit. One send at a time, so the limit is never overrun. */
  pump(): Promise<void> {
    if (this.pumping) { this.again = true; return this.pumping; }
    this.pumping = (async () => {
      do {
        this.again = false;
        await this.pumpOnce();
      } while (this.again);
    })().finally(() => { this.pumping = null; });
    return this.pumping;
  }

  private async pumpOnce() {
    for (const r of this.races) {
      if (r.status === "picked") continue;
      for (const c of r.contenders) {
        if (c.state !== "queued") continue;
        if (this.d.agents.running() >= this.d.agents.limit()) return;
        // Marked working before the send: the agent's first events may arrive before the send call returns.
        c.state = "working"; c.startedAt = this.now().toISOString(); c.endedAt = null; c.note = null;
        const res = await this.d.agents.send({
          workspaceId: c.workspaceId, engine: c.engine, text: r.prompt, model: c.model ?? undefined, mode: c.mode ?? undefined,
          effort: c.effort ?? undefined, account: c.account ?? undefined,
        });
        if (!res.ok) {
          if (this.d.agents.running() >= this.d.agents.limit()) { c.state = "queued"; c.startedAt = null; this.emit(r); return; }
          c.state = "failed"; c.endedAt = this.now().toISOString(); c.note = res.why.slice(0, 600);
          this.settle(r); this.emit(r);
          continue;
        }
        if ((c.state as string) === "stopped") this.d.agents.stop(c.workspaceId); // stopped while the send was in flight
        this.emit(r);
      }
    }
  }

  /** A turn ended somewhere: a slot is free. */
  turnEnded() { void this.pump(); }

  // ---- following the agents

  observe(ws: string, e: AgentEvent) {
    const rt = this.rt.get(ws);
    const r = rt && this.find(rt.raceId);
    const c = r?.contenders.find((x) => x.workspaceId === ws);
    if (!rt || !r || !c || r.status === "picked" && r.winner !== ws) return;
    if (c.state === "queued" || (c.state === "stopped" && rt.cancelling && e.kind !== "done")) return;
    let changed = false;
    const reopen = () => {
      if (TERMINAL.has(c.state)) { c.state = "working"; c.endedAt = null; c.note = null; if (c.verify.state !== "none") c.verify = { ...NO_VERIFY }; changed = true; }
    };
    switch (e.kind) {
      case "approval":
        reopen(); rt.approvals.add(e.id);
        if (c.state !== "needs-you") { c.state = "needs-you"; changed = true; }
        break;
      case "approval.resolved":
        rt.approvals.delete(e.id);
        if (c.state === "needs-you" && rt.approvals.size === 0) { c.state = "working"; changed = true; }
        break;
      case "started": case "text": case "thought": case "tool":
        reopen();
        if (e.kind === "tool" && e.status !== "running" && this.now().getTime() - rt.lastStats > STATS_EVERY_MS) void this.refreshStats(r, c);
        break;
      case "done": {
        rt.approvals.clear(); rt.cancelling = false;
        c.endedAt = this.now().toISOString();
        if (e.reason === "end") { c.state = "done"; if (r.verifyCommand && r.status !== "picked") c.verify = { state: "running", code: null, tail: "", ms: null }; }
        else if (e.reason === "error") { c.state = "failed"; c.note = (e.message ?? "the agent reported an error").slice(0, 600); }
        else { c.state = "stopped"; c.note ??= "stopped"; }
        changed = true;
        void this.finish(r, c);
        break;
      }
    }
    if (changed) { this.settle(r); this.emit(r); }
  }

  private async refreshStats(r: Race, c: Contender) {
    const rt = this.rt.get(c.workspaceId);
    if (rt) rt.lastStats = this.now().getTime();
    const ch = await this.d.workspaces.changesSince(c.workspaceId, r.baseSha);
    if (!ch.ok) return; // the folder may be archived: keep the last numbers
    c.files = ch.value.files.length; c.additions = ch.value.additions; c.deletions = ch.value.deletions;
    this.emit(r);
  }

  /** A contender's turn ended: count its changes, then run the user's verify command in its worktree. */
  private async finish(r: Race, c: Contender) {
    await this.refreshStats(r, c);
    if (c.state === "done" && r.verifyCommand && r.status !== "picked") await this.runVerify(r, c);
    else if (c.verify.state === "running" && !this.verifyAbort.has(c.workspaceId)) c.verify = { ...NO_VERIFY };
    this.settle(r); this.emit(r);
  }

  private async runVerify(r: Race, c: Contender) {
    const w = this.d.workspaces.managed(c.workspaceId); // the workspace's own folder, inside Belay's root, and nowhere else
    if (!w.ok) { c.verify = { state: "failed", code: null, tail: w.why, ms: null }; return; }
    const ac = new AbortController();
    this.verifyAbort.set(c.workspaceId, ac);
    c.verify = { state: "running", code: null, tail: "", ms: null };
    this.settle(r); this.emit(r);
    const t0 = this.now().getTime();
    const out = await this.verifyRun(r.verifyCommand!, w.value.path, r.verifyTimeoutSec * 1000, ac.signal);
    this.verifyAbort.delete(c.workspaceId);
    const ms = Math.max(0, this.now().getTime() - t0);
    const tail = out.output.slice(-3900);
    if (ac.signal.aborted) c.verify = { state: "failed", code: null, tail: "stopped", ms };
    else if (out.timedOut) c.verify = { state: "timeout", code: null, tail, ms };
    else c.verify = { state: out.code === 0 ? "passed" : "failed", code: out.code, tail, ms };
  }

  // ---- stopping

  /** Stop everyone: queued ones never start, working ones are cancelled (a waiting approval is refused), verification is cut off. */
  stop(id: string): Result<Race> {
    const r = this.find(id);
    if (!r) return no("no such race");
    const t = this.now().toISOString();
    for (const c of r.contenders) {
      this.verifyAbort.get(c.workspaceId)?.abort();
      if (c.state === "queued") { c.state = "stopped"; c.note = "stopped before it started"; }
      else if (c.state === "working" || c.state === "needs-you") { c.state = "stopped"; c.endedAt = t; c.note = "stopped"; this.d.agents.stop(c.workspaceId); const rt = this.rt.get(c.workspaceId); if (rt) { rt.approvals.clear(); rt.cancelling = true; } }
    }
    this.settle(r); this.emit(r);
    return ok(this.view(r));
  }

  // ---- comparing

  async compare(id: string): Promise<Result<RaceCompare>> {
    const r = this.find(id);
    if (!r) return no("no such race");
    if (r.status === "picked") return no("this race is settled; its other contenders were archived");
    const per = await Promise.all(r.contenders.map(async (c) => ({ c, ch: await this.d.workspaces.changesSince(c.workspaceId, r.baseSha) })));
    const byPath = new Map<string, { ws: string; status: CompareFile["by"][string]["status"]; additions: number; deletions: number }[]>();
    for (const { c, ch } of per) {
      if (!ch.ok) continue;
      for (const f of ch.value.files) byPath.set(f.path, [...(byPath.get(f.path) ?? []), { ws: c.workspaceId, status: f.status, additions: f.additions, deletions: f.deletions }]);
    }
    const files: CompareFile[] = [];
    for (const [path, list] of [...byPath].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 500)) {
      const overlap = list.length > 1;
      let same = false;
      if (overlap) { const fps = await Promise.all(list.map((x) => this.d.workspaces.fingerprint(x.ws, path))); same = fps.every((f) => f === fps[0] && f !== "?"); }
      files.push({ path, touchedBy: list.map((x) => x.ws), overlap, same, by: Object.fromEntries(list.map((x) => [x.ws, { status: x.status, additions: x.additions, deletions: x.deletions }])) });
    }
    return ok({
      raceId: r.id, base: r.base, baseSha: r.baseSha,
      contenders: per.map(({ c, ch }) => ({ workspaceId: c.workspaceId, n: c.n, engine: c.engine, model: c.model, state: c.state, files: ch.ok ? ch.value.files : [], additions: ch.ok ? ch.value.additions : c.additions, deletions: ch.ok ? ch.value.deletions : c.deletions })),
      files, overlapCount: files.filter((f) => f.overlap).length,
    });
  }

  async diff(id: string, workspaceId: string, path?: string) {
    const r = this.find(id);
    if (!r) return no("no such race");
    if (!r.contenders.some((c) => c.workspaceId === workspaceId)) return no("that workspace is not in this race");
    const d = await this.d.workspaces.diffSince(workspaceId, r.baseSha, path);
    return d.ok ? ok({ ...d.value, id: r.id, workspaceId }) : d;
  }

  // ---- picking

  /**
   * Keep `winner`. Files named in `files` are copied from other contenders into it first (a plain checkout of their branch, no force; the
   * winner's own version stays in a snapshot commit). Then every other contender is stopped, saved as a commit on its own branch, and archived
   * with the normal guards (inside the managed root, no --force); one that cannot be removed safely is listed in `kept` and its folder stays.
   */
  async pick(id: string, winner: string, files: { from: string; path: string }[]): Promise<Result<{ race: Race; kept: { workspaceId: string; why: string }[] }>> {
    const r = this.find(id);
    if (!r) return no("no such race");
    if (r.status === "picked") return no("a winner was already picked");
    if (this.busy.has(id)) return no("a pick is already in progress");
    const win = r.contenders.find((c) => c.workspaceId === winner);
    if (!win) return no("that workspace is not in this race");
    const m = this.d.workspaces.managed(winner);
    if (!m.ok) return no(`the winner's folder can't be used: ${m.why}`);
    const sources = new Set<string>();
    for (const f of files) {
      const src = r.contenders.find((c) => c.workspaceId === f.from);
      if (!src || src.workspaceId === winner) return no("files can only come from the other contenders");
      if (!validRelPath(f.path)) return no(`the file path ${f.path.slice(0, 80)} is not allowed`);
      if (src.state === "working" || src.state === "needs-you" || src.state === "queued") return no(`${src.engine} ${src.n} is still going: stop it before taking its files`);
      sources.add(src.workspaceId);
    }
    if (files.length && (win.state === "working" || win.state === "needs-you")) return no("the winner is still working: wait for it or stop it before taking files from others");
    this.busy.add(id);
    try {
      if (files.length) {
        for (const s of [winner, ...sources]) {
          const snap = await this.d.workspaces.snapshot(s, "belay race: snapshot before picking files");
          if (!snap.ok) return no(snap.why);
        }
        const bySource = new Map<string, string[]>();
        for (const f of files) bySource.set(f.from, [...(bySource.get(f.from) ?? []), f.path]);
        for (const [from, paths] of bySource) {
          const src = r.contenders.find((c) => c.workspaceId === from)!;
          const t = await this.d.workspaces.takeFiles(winner, src.branch, paths);
          if (!t.ok) return no(t.why);
        }
      }
      const kept: { workspaceId: string; why: string }[] = [];
      const t = this.now().toISOString();
      for (const c of r.contenders) {
        if (c.workspaceId === winner) continue;
        this.verifyAbort.get(c.workspaceId)?.abort();
        if (ACTIVE.has(c.state)) { c.state = "stopped"; c.endedAt = c.startedAt ? t : null; c.note = "stopped when another contender was picked"; }
        this.d.agents.release(c.workspaceId);
        const snap = await this.d.workspaces.snapshot(c.workspaceId, "belay race: snapshot before archiving");
        if (!snap.ok) { kept.push({ workspaceId: c.workspaceId, why: snap.why }); continue; }
        await this.refreshStats(r, c);
        const arch = await this.d.workspaces.archive(c.workspaceId, true);
        if (!arch.ok) kept.push({ workspaceId: c.workspaceId, why: arch.why });
      }
      r.winner = winner; r.status = "picked";
      this.emit(r);
      return ok({ race: this.view(r), kept });
    } finally { this.busy.delete(id); }
  }
}
