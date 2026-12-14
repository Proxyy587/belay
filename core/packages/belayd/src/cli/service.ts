// What the `belay` command may ask of belayd (docs/cli.md, ADR 0037). Reads are answered at once from real state. Every change
// (create, archive, send) raises a card and goes ahead only on a person's "Allow": the same gate an agent's tool meets (ADR 0005).
// Nothing here answers a card, auto-allows, or reads credentials; replies carry no message text, tokens or environment.
import type { AgentId, CliOutcome, CliScriptName, CliWorkspace, EngineRow, PortEntry, Workspace } from "@belay/protocol";
import { danger, type Term, type Terminals } from "../tools/terminal";
import type { AgentManager } from "../agents/manager";
import type { Result, Workspaces } from "../workspaces/service";

export type Refusal = { code: "denied" | "invalid" | "missing" | "busy"; why: string };
type Out<T> = { ok: true; value: T } | ({ ok: false } & Refusal);
const bad = (code: Refusal["code"], why: string): Out<never> => ({ ok: false, code, why });

export interface CliDeps {
  workspaces: Workspaces;
  agents: AgentManager;
  engines(): Promise<EngineRow[]>;
  /** Archive with the server's side effects (terminals, browser tab, lease). */
  archive(id: string, removeWorktree: boolean): Promise<Result<Workspace>>;
  created(ws: Workspace): void;
  push(type: string, data: object): void;
  /** B-099: what the new commands reach. Each is optional so a bare service (tests, headless without a pty) still answers "not available". */
  terminals?: Terminals;
  listPorts?(id: string): Promise<Result<PortEntry[]>>;
  /** Open the project's script `name` in the workspace's own terminal (same path as the Run button). A string is the reason it cannot. */
  openScript?(ws: Workspace, name: CliScriptName): Term | string;
  /** How long a card with no conversation waits (default 10 minutes). Unanswered is a no. */
  askMs?: number;
}

export class CliService {
  private cards = new Map<string, { resolve(allow: boolean, by: string): void; timer: ReturnType<typeof setTimeout> }>();
  private n = 0;
  constructor(private d: CliDeps) {}

  private view(w: Workspace): CliWorkspace {
    const st = this.d.agents.state(w.id);
    const project = this.d.workspaces.project(w.projectId);
    return { id: w.id, title: w.title, project: project?.name ?? w.projectId, branch: w.branch, path: w.path, archived: w.archived, local: w.local, parent: w.parent ?? null, state: st.state, waiting: st.waiting, engine: st.engine ?? this.d.agents.engineFor(w.id) };
  }

  /** An id, or an exact (case-insensitive) title among workspaces still open. */
  private find(ref: string): Out<Workspace> {
    const all = this.d.workspaces.list().workspaces;
    const byId = all.find((w) => w.id === ref);
    if (byId) return { ok: true, value: byId };
    const hits = all.filter((w) => !w.archived && w.title.toLowerCase() === ref.toLowerCase());
    if (hits.length === 1) return { ok: true, value: hits[0]! };
    if (hits.length > 1) return bad("invalid", `${hits.length} workspaces are called "${ref}": use an id (belay workspaces list)`);
    return bad("missing", `no workspace "${ref}" (belay workspaces list)`);
  }

  private findProject(ref: string): Out<string> {
    const ps = this.d.workspaces.list().projects;
    const hit = ps.find((p) => p.id === ref || p.path === ref) ?? ps.filter((p) => p.name.toLowerCase() === ref.toLowerCase())[0];
    return hit ? { ok: true, value: hit.id } : bad("missing", `no project "${ref}" (belay workspaces list shows the projects' names)`);
  }

  /** Ask a person. In a workspace's own conversation when there is one (the very card an agent's tool raises), else in the app. */
  private async ask(thread: string | null, title: string, detail: string): Promise<boolean> {
    if (thread) return this.d.agents.ask(thread, { title, detail, always: true });
    return (await this.confirm(title, detail)).allow;
  }

  /** A card in the app with no conversation to sit in. `by` says how it ended: you, timeout, or belayd-restarted (belayd quit). Unanswered is a no. */
  confirm(title: string, detail: string, signal?: AbortSignal): Promise<{ allow: boolean; by: string }> {
    const id = `cli-${++this.n}`;
    return new Promise((resolve) => {
      const done = (allow: boolean, by: string) => {
        const c = this.cards.get(id);
        if (!c) return;
        clearTimeout(c.timer);
        this.cards.delete(id);
        this.d.push("cli.approval.resolved", { id });
        resolve({ allow, by });
      };
      const timer = setTimeout(() => done(false, "timeout"), this.d.askMs ?? 600_000);
      timer.unref?.();
      this.cards.set(id, { resolve: done, timer });
      if (signal?.aborted) return done(false, "cancelled");
      signal?.addEventListener("abort", () => done(false, "cancelled"), { once: true });
      this.d.push("cli.approval", { id, title: title.slice(0, 300), detail: detail.slice(0, 600) });
    });
  }

  /** The person's answer from the app. Unknown ids are ignored. */
  answer(id: string, allow: boolean): boolean { const c = this.cards.get(id); if (!c) return false; c.resolve(allow, "you"); return true; }
  /** belayd is quitting: every waiting card is a no. */
  close() { for (const c of [...this.cards.values()]) c.resolve(false, "belayd-restarted"); }

  async status() {
    const l = this.d.workspaces.list();
    const open = l.workspaces.filter((w) => !w.archived);
    const states = open.map((w) => this.d.agents.state(w.id).state);
    return { projects: l.projects.length, workspaces: open.length, working: states.filter((s) => s === "working").length, blocked: states.filter((s) => s === "blocked").length, maxRunning: this.d.agents.limit() };
  }

  async agents() {
    const rows = await this.d.engines();
    const open = this.d.workspaces.list().workspaces.filter((w) => !w.archived);
    return {
      agents: rows.map((r) => ({ id: r.status.id, name: r.status.name, installed: r.status.installed, auth: r.status.auth, version: r.status.version })),
      sessions: open.map((w) => this.view(w)).filter((v) => v.state !== "idle" || v.engine).map((v) => ({ workspaceId: v.id, title: v.title, engine: v.engine, state: v.state, waiting: v.waiting })),
    };
  }

  workspaces(archived = false) { return this.d.workspaces.list().workspaces.filter((w) => archived || !w.archived).map((w) => this.view(w)); }

  async create(project: string, title: string, base?: string): Promise<Out<CliWorkspace>> {
    const p = this.findProject(project);
    if (!p.ok) return p;
    const name = this.d.workspaces.project(p.value)?.name ?? p.value;
    if (!(await this.ask(null, `A command-line tool wants to start a workspace: ${title}`, `Project ${name}${base ? `, from branch ${base}` : ""}. It gets its own git worktree and branch.`))) return bad("denied", "not allowed: the person said no, or did not answer in time");
    const made = await this.d.workspaces.createWorkspace(p.value, title, "", base, false);
    if (!made.ok) return bad("invalid", made.why);
    this.d.created(made.value);
    return { ok: true, value: this.view(made.value) };
  }

  async archive(ref: string, removeWorktree: boolean): Promise<Out<CliWorkspace>> {
    const w = this.find(ref);
    if (!w.ok) return w;
    if (w.value.archived) return bad("invalid", "that workspace is already archived");
    if (!(await this.ask(w.value.id, `A command-line tool wants to archive this workspace: ${w.value.title}`, removeWorktree ? "Its worktree folder is removed too; the branch and your project stay." : "Its work stays in its branch."))) return bad("denied", "not allowed: the person said no, or did not answer in time");
    const r = await this.d.archive(w.value.id, removeWorktree);
    return r.ok ? { ok: true, value: this.view(r.value) } : bad("invalid", r.why);
  }

  async send(ref: string, text: string, agent?: string): Promise<Out<{ id: string; state: CliWorkspace["state"] }>> {
    const w = this.find(ref);
    if (!w.ok) return w;
    if (w.value.archived) return bad("invalid", "that workspace is archived");
    const st = this.d.agents.state(w.value.id);
    if (st.state !== "idle") return bad("busy", st.state === "blocked" ? "that agent is waiting for a person's answer" : "that agent is still working: belay wait it first");
    let engine = (agent ?? this.d.agents.engineFor(w.value.id)) as AgentId | null;
    if (!engine) {
      const ready = (await this.d.engines()).find((r) => r.status.installed && r.status.auth !== "signed-out" && (r.status.id === "claude" || r.status.id === "opencode"));
      engine = ready ? (ready.status.id as AgentId) : null;
    }
    if (!engine) return bad("invalid", "no agent is ready: install and sign in to one, or pass --agent");
    if (!(await this.ask(w.value.id, `A command-line tool wants to message this agent`, text.slice(0, 500)))) return bad("denied", "not allowed: the person said no, or did not answer in time");
    const sent = await this.d.agents.send({ workspaceId: w.value.id, engine, text });
    if (!sent.ok) return bad("busy", sent.why);
    return { ok: true, value: { id: w.value.id, state: this.d.agents.state(w.value.id).state } };
  }

  /** Real session state. `until` says what the caller expects; a blocked agent is never waited on past its question. */
  async wait(ref: string, _until: "settled" | "blocked", timeoutSeconds: number, signal?: AbortSignal): Promise<Out<{ id: string; outcome: CliOutcome; state: CliWorkspace["state"]; waiting: string | null; changed: number }>> {
    const w = this.find(ref);
    if (!w.ok) return w;
    const got = await this.d.agents.settled(w.value.id, timeoutSeconds * 1000, signal);
    const st = this.d.agents.state(w.value.id);
    const files = w.value.archived ? null : await this.d.workspaces.status(w.value.id);
    const outcome: CliOutcome = got === "idle" ? "settled" : got;
    return { ok: true, value: { id: w.value.id, outcome, state: st.state, waiting: st.waiting, changed: files?.ok ? files.value.files.length : 0 } };
  }

  // ---- B-099 ----
  private live(ref: string): Out<Workspace> {
    const w = this.find(ref);
    if (w.ok && w.value.archived) return bad("invalid", "that workspace is archived");
    return w;
  }
  private term(ws: Workspace, id: string): Out<Term> {
    const t = this.d.terminals?.get(id);
    return t && t.thread === ws.id ? { ok: true, value: t } : bad("missing", `no terminal ${id.slice(0, 12)} in that workspace (belay terminals list ${ws.id})`);
  }

  terminals(ref: string): Out<{ id: string; rows: { id: string; name: string; cwd: string; exit: number | null }[] }> {
    const w = this.live(ref);
    if (!w.ok) return w;
    const rows = (this.d.terminals?.list(w.value.id) ?? []).map((t) => ({ id: t.id, name: t.name, cwd: t.cwd, exit: t.exit }));
    return { ok: true, value: { id: w.value.id, rows } };
  }

  /** What the shell shows a person (escape codes gone). Read only; the same text the app's terminal pane shows. */
  readTerminal(ref: string, id: string, lines: number): Out<{ text: string; exit: number | null }> {
    const w = this.live(ref);
    if (!w.ok) return w;
    const t = this.term(w.value, id);
    if (!t.ok) return t;
    return { ok: true, value: { text: this.d.terminals!.text(t.value, lines).slice(-100_000), exit: t.value.exit } };
  }

  /** Typing into a shell is a command: always a card, in that workspace, with the exact text. A risky one says why, as the agent's own tool does. */
  async sendTerminal(ref: string, id: string, text: string, enter: boolean): Promise<Out<{ id: string }>> {
    const w = this.live(ref);
    if (!w.ok) return w;
    const t = this.term(w.value, id);
    if (!t.ok) return t;
    if (t.value.exit !== null) return bad("invalid", `that terminal has ended (exit ${t.value.exit})`);
    const why = danger(text);
    if (!(await this.ask(w.value.id, `A command-line tool wants to type into terminal ${t.value.name}${why ? `: this ${why}` : ""}`, text.slice(0, 600)))) return bad("denied", "not allowed: the person said no, or did not answer in time");
    if (t.value.exit !== null) return bad("invalid", "that terminal ended while waiting");
    this.d.terminals!.send(t.value, text, enter);
    return { ok: true, value: { id } };
  }

  async ports(ref: string): Promise<Out<{ id: string; ports: PortEntry[] }>> {
    const w = this.live(ref);
    if (!w.ok) return w;
    if (!this.d.listPorts) return bad("invalid", "port listing is not available here");
    const r = await this.d.listPorts(w.value.id);
    return r.ok ? { ok: true, value: { id: w.value.id, ports: r.value } } : bad("invalid", r.why);
  }

  /** The project's own script, in the workspace's terminal. Which text may run was decided when the user approved it; this only asks to start it now. */
  async runScript(ref: string, name: CliScriptName): Promise<Out<{ id: string; name: CliScriptName; terminalId: string }>> {
    const w = this.live(ref);
    if (!w.ok) return w;
    if (!this.d.openScript) return bad("invalid", "scripts are not available here");
    const { scripts } = this.d.workspaces.effectiveScripts(w.value.projectId);
    const text = name === "setup" ? [scripts.install, scripts.setup].filter(Boolean).join("\n") : scripts[name];
    if (!text) return bad("invalid", `this project has no ${name} script, or its repository script is not approved yet`);
    if (!(await this.ask(w.value.id, `A command-line tool wants to run the ${name} script for this workspace`, text.slice(0, 600)))) return bad("denied", "not allowed: the person said no, or did not answer in time");
    const t = this.d.openScript(w.value, name);
    return typeof t === "string" ? bad("invalid", t) : { ok: true, value: { id: w.value.id, name, terminalId: t.id } };
  }

  /** The agent's last `n` replies, oldest first. The one command that returns the agent's own words (docs/cli.md). */
  replies(ref: string, last: number): Out<{ id: string; replies: string[] }> {
    const w = this.find(ref);
    if (!w.ok) return w;
    const agent = this.d.agents.transcripts.lines(w.value.id).filter((l) => l.role === "agent" && l.text.trim());
    return { ok: true, value: { id: w.value.id, replies: agent.slice(-last).map((l) => l.text) } };
  }
}
