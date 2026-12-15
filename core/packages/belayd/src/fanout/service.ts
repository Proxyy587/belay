// Fan-out (T-47): "fix these N in parallel". One finding becomes one workspace (its own worktree and branch) and one agent, all in a group
// whose state is one list: who is working, who is waiting on you (the one approvals queue), what each changed and whether it reached
// outside its worktree. Starting agents is the same `agent.send` as typing a message, so every level, floor rule and project policy applies.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import type { Finding, FanoutGroup, FanoutItem, Workspace } from "@belay/protocol";
import type { Run } from "../workspaces/git";
import type { Result, Workspaces } from "../workspaces/service";
import type { ScopeLog } from "./scope";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const no = (why: string): Result<never> => ({ ok: false, why });

interface Stored { id: string; projectId: string; createdAt: string; engine: string; items: { workspaceId: string; title: string; file?: string; line?: number }[] }

export interface FanoutOptions {
  file: string;
  ws: Workspaces;
  git: Run;
  scope: ScopeLog;
  /** Start an agent on a workspace with this message (the same path as typing it). */
  send: (req: { workspaceId: string; engine: string; text: string; mode?: string }) => Promise<{ ok: true } | { ok: false; why: string }>;
  stateOf: (workspaceId: string) => { state: "idle" | "working" | "blocked"; waiting: string | null };
  /** Stop and let go of a workspace made for a finding whose agent could not start. */
  discard: (workspaceId: string) => Promise<unknown>;
  now?: () => Date;
}

export const MAX_FANOUT = 12;

/** What one agent is told. Plain words: its finding, where it is, and the rules of working in parallel. */
export function promptFor(f: Finding, index: number, total: number, instruction: string): string {
  const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
  return [
    instruction.trim() || "Fix this one finding.",
    "",
    `Finding ${index + 1} of ${total}: ${f.title}`,
    where ? `Where: ${where}` : "",
    f.detail.trim(),
    "",
    `You are one of ${total} agents working on separate findings at the same time, each in its own worktree and branch. Work only in this worktree: do not read or change files in the project folder or in any other worktree. Make the smallest change that resolves this finding, run the project's checks, then commit it on this branch with a clear message. Do not push.`,
  ].filter((l, i, a) => l !== "" || (a[i - 1] ?? "") !== "").join("\n").trim();
}

export class Fanouts {
  private groups: Stored[] = [];
  constructor(private o: FanoutOptions) { this.load(); }

  private load() {
    try { const j = JSON.parse(readFileSync(this.o.file, "utf8")); this.groups = Array.isArray(j?.groups) ? j.groups.filter((g: Stored) => g && typeof g.id === "string" && Array.isArray(g.items)) : []; } catch { this.groups = []; }
  }
  private save() {
    mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.o.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ groups: this.groups.slice(-40) }, null, 1), { mode: 0o600 });
    renameSync(tmp, this.o.file);
    chmodSync(this.o.file, 0o600);
  }

  async start(req: { projectId: string; findings: Finding[]; engine: string; mode?: string; base?: string; instruction: string }): Promise<Result<{ group: FanoutGroup; skipped: string[] }>> {
    if (!this.o.ws.project(req.projectId)) return no("no such project");
    // The same finding twice is one agent.
    const seen = new Set<string>();
    const findings = req.findings.filter((f) => { const k = `${f.title}|${f.file ?? ""}|${f.line ?? ""}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_FANOUT);
    if (!findings.length) return no("no findings to work on");
    const items: Stored["items"] = [];
    const skipped: string[] = [];
    for (const [i, f] of findings.entries()) {
      const w = await this.o.ws.createWorkspace(req.projectId, f.title, "", req.base);
      if (!w.ok) { skipped.push(`${f.title.slice(0, 80)}: ${w.why}`); continue; }
      const sent = await this.o.send({ workspaceId: w.value.id, engine: req.engine, text: promptFor(f, i, findings.length, req.instruction), mode: req.mode });
      if (!sent.ok) {
        skipped.push(`${f.title.slice(0, 80)}: ${sent.why}`);
        await this.o.discard(w.value.id).catch(() => {});
        // The agent cannot start (not installed, signed out): the next ones will not either, so say it once.
        if (/not installed|not signed in|removed/.test(sent.why)) { for (const rest of findings.slice(i + 1)) skipped.push(`${rest.title.slice(0, 80)}: not started`); break; }
        continue;
      }
      items.push({ workspaceId: w.value.id, title: f.title, ...(f.file ? { file: f.file } : {}), ...(f.line ? { line: f.line } : {}) });
    }
    if (!items.length) return no(skipped[0] ? `No agent could start. ${skipped[0]}` : "No agent could start.");
    const stored: Stored = { id: `fo-${randomBytes(4).toString("hex")}`, projectId: req.projectId, createdAt: (this.o.now?.() ?? new Date()).toISOString(), engine: req.engine, items };
    this.groups.push(stored);
    this.save();
    return ok({ group: await this.view(stored), skipped });
  }

  async list(projectId: string): Promise<Result<FanoutGroup[]>> {
    if (!this.o.ws.project(projectId)) return no("no such project");
    const mine = this.groups.filter((g) => g.projectId === projectId).slice(-20).reverse();
    return ok(await Promise.all(mine.map((g) => this.view(g))));
  }

  private async view(g: Stored): Promise<FanoutGroup> {
    const project = this.o.ws.project(g.projectId);
    const items = await Promise.all(g.items.map(async (it): Promise<FanoutItem> => {
      const w: Workspace | undefined = this.o.ws.workspace(it.workspaceId);
      const gone = !w || w.archived;
      let dirty = 0, ahead = 0;
      if (w && !gone) {
        const st = await this.o.ws.status(w.id);
        dirty = st.ok ? st.value.files.length : 0;
        if (project) { const r = await this.o.git(["rev-list", "--count", `${w.base}..${w.branch}`], project.path); ahead = r.code === 0 ? Number(r.stdout.trim()) || 0 : 0; }
      }
      const st = gone ? { state: "idle" as const, waiting: null } : this.o.stateOf(it.workspaceId);
      return { workspaceId: it.workspaceId, title: it.title, branch: w?.branch ?? "", ...(it.file ? { file: it.file } : {}), ...(it.line ? { line: it.line } : {}), state: st.state, waiting: st.waiting, dirty, ahead, alarms: this.o.scope.count(it.workspaceId), archived: gone };
    }));
    return { id: g.id, projectId: g.projectId, createdAt: g.createdAt, engine: g.engine, items, waiting: items.filter((i) => i.state === "blocked").length };
  }
}
