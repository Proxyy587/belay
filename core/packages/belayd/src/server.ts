// belayd's socket: newline-delimited protocol v1 over a 0600 Unix socket (ADR 0006). No TCP port.
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import { Envelope, ShellRequest, type EngineId, type EngineRow } from "@belay/protocol";
import type { Task } from "@belay/protocol";
import { Registry } from "./crew/registry";
import { Routines } from "./crew/routines";
import { Talk } from "./crew/talk";
import * as M from "./tasks/machine";
import { ENGINES } from "./engines/catalog";
import { connectPlan, shQuote, watchSignIn, type WatchOptions } from "./engines/connect";
import { Workspaces } from "./workspaces/service";
import { detectEngine, type Deps } from "./engines/detect";
import { insightFor, realControl, type ControlRunner } from "./engines/insight";
import { AgentManager } from "./agents/manager";
import { CustomAgents } from "./agents/custom";
import { Accounts, defaultId } from "./accounts/accounts";
import type { AccountAgent, AccountRow } from "@belay/protocol";
import type { Spawn } from "./agents/process";
import type { EngineInsight } from "@belay/protocol";
import { join } from "node:path";
import { mkdirSync as mkdirp } from "node:fs";
import { Rooms } from "./rooms/rooms";
import { DEFAULT_BUDGET_TOKENS, Notes } from "./notes/notes";
import { CATALOG, Connectors } from "./connectors/connectors";
import { ownServerCommand } from "./tools/mcp";

export interface ServerOptions {
  socketPath: string;
  deps: Deps;
  watch?: WatchOptions;
  /** Where workspaces.json lives (default: the socket's folder). */
  stateDir?: string;
  /** Managed worktree root (default ~/.belay/worktrees). */
  worktreeRoot?: string;
  /** Talks to a CLI's control protocol for engine insight (default: really spawns it). Injected by tests. */
  control?: ControlRunner;
  /** How long an engine's insight is kept before it is asked again (default 30 s). */
  insightTtlMs?: number;
  /** Starts an agent process (default: really spawns it). Injected by tests. */
  spawn?: Spawn;
  /** How many agent turns may run at once (default 6). */
  maxAgents?: number;
  /** The command that starts Belay's own MCP server for an agent session (default: this program with `--mcp`). Tests inject one. */
  mcpCommand?: () => string[];
}

type Conn = { buf: string };
const MAX_TASKS = 200;

export function startServer({ socketPath, deps, watch, stateDir, worktreeRoot, control, insightTtlMs = 30_000, spawn, maxAgents, mcpCommand }: ServerOptions) {
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
  if (existsSync(socketPath)) {
    // Only ever remove a stale socket, never some other file at that path.
    if (!lstatSync(socketPath).isSocket()) throw new Error(`${socketPath} exists and is not a socket`);
    unlinkSync(socketPath);
  }

  // The crew starts as beepo alone; buddies and tasks exist only because you (or a buddy you made) asked (docs/buddies.md).
  const registry = new Registry();
  const talk = new Talk(registry);
  const routines = new Routines();
  const workspaces = new Workspaces({ stateDir: stateDir ?? dirname(socketPath), root: worktreeRoot });
  const tasks = new Map<string, Task>();
  const clients = new Set<import("bun").Socket<Conn>>();
  const watching = new Map<EngineId, AbortController>();

  const row = async (id: EngineId): Promise<EngineRow> => {
    const status = await detectEngine(ENGINES.find((e) => e.id === id)!, deps);
    return { status, step: connectPlan(status) };
  };
  const rows = () => Promise.all(ENGINES.map((e) => row(e.id)));

  // Insight asks the CLI itself, so it is kept briefly and one question at a time per engine.
  const probeDir = join(stateDir ?? dirname(socketPath), "probe");
  const insightCache = new Map<EngineId, { at: number; insight: EngineInsight }>();
  const insightRuns = new Map<EngineId, Promise<EngineInsight>>();
  const insight = (id: EngineId, refresh: boolean): Promise<EngineInsight> => {
    const hit = insightCache.get(id);
    if (!refresh && hit && Date.now() - hit.at < insightTtlMs) return Promise.resolve(hit.insight);
    const running = insightRuns.get(id);
    if (running) return running;
    const run = (async () => {
      const status = (await row(id)).status;
      const got = await insightFor(status, { ...deps, control: control ?? realControl, probeDir, now: () => new Date() });
      insightCache.set(id, { at: Date.now(), insight: got });
      return got;
    })().finally(() => insightRuns.delete(id));
    insightRuns.set(id, run);
    return run;
  };
  const send = (s: import("bun").Socket<Conn>, id: string, type: string, data: object) => s.write(JSON.stringify({ v: 1, id, type, data }) + "\n");
  const broadcast = (data: object) => clients.forEach((c) => send(c, "", "engines.updated", data));
  const push = (type: string, data: object) => clients.forEach((c) => send(c, "", type, { type, ...data }));
  const state = stateDir ?? dirname(socketPath);
  const custom = new CustomAgents({ file: join(state, "custom-agents.json"), probeDir: join(state, "probe", "custom"), env: deps.env, home: deps.home, spawn });
  /** A chat with a buddy itself runs in the buddy's own folder (never inside one of your projects), so what it makes there stays there. */
  const buddyHome = (id: string): string | null => {
    if (!registry.get(id)) return null;
    const dir = join(state, "buddies", id);
    mkdirp(dir, { recursive: true, mode: 0o700 });
    return dir;
  };
  const accounts = new Accounts({ file: join(state, "accounts.json"), home: deps.home });
  const notes = new Notes(join(state, "notes.json"));
  const connectors = new Connectors({ file: join(state, "connectors.json"), envFile: join(state, "connectors-env.json"), env: deps.env, home: deps.home, probeDir: join(state, "probe", "connectors") });
  const ownMcp = mcpCommand ?? ownServerCommand;
  /** The buddy a conversation belongs to: the buddy's own chat, a room member's thread, or a workspace's buddy. */
  const buddyOfThread = (thread: string): string | null => {
    if (registry.get(thread)) return thread;
    const r = rooms.threadInfo(thread);
    if (r) return r.buddy;
    const b = workspaces.workspace(thread)?.buddy;
    return b && registry.get(b) ? b : null;
  };
  /** What the agent's own CLI says with this account's folder set: the CLI owns the login, Belay only asks (ADR 0032). */
  const accountStatus = async (id: string) => {
    const agent = accounts.agentOf(id)!;
    const env = accounts.env(id);
    return detectEngine(ENGINES.find((e) => e.id === agent)!, { ...deps, env: { ...deps.env, ...(env.ok ? env.value : {}) } });
  };
  const accountRows = async (): Promise<AccountRow[]> => {
    const specs = (["claude", "codex"] as const).flatMap((agent) => [
      { id: defaultId(agent), agent, name: "System login", label: null as string | null },
      ...accounts.profiles().filter((a) => a.agent === agent).map((a) => ({ id: a.id, agent, name: a.name, label: accounts.tilde(a.dir) as string | null })),
    ]);
    return Promise.all(specs.map(async (sp) => {
      const st = await accountStatus(sp.id);
      return { ...sp, isDefault: accounts.defaultFor(sp.agent) === sp.id, auth: st.auth, plan: st.plan, method: st.method };
    }));
  };
  const pushAccounts = async () => push("accounts.result", { accounts: await accountRows(), found: accounts.found() });
  const accountInsightCache = new Map<string, { at: number; insight: EngineInsight }>();
  const accountWatch = new Map<string, AbortController>();
  const agents = new AgentManager({
    custom, accounts, transcriptFile: join(state, "chats.json"),
    workspacePath: (id) => { const w = workspaces.workspace(id); if (w) return w.archived ? null : w.path; const r = rooms.threadInfo(id); return buddyHome(r ? r.buddy : id); },
    engine: async (id) => (await row(id)).status,
    // A room member's thread belongs to its room: its events go to the room, not to a chat window.
    push: (workspaceId, event) => (rooms.threadInfo(workspaceId) ? rooms.onEvent(workspaceId, event) : push("agent.event", { workspaceId, event })),
    context: (thread) => { const b = buddyOfThread(thread); return b ? notes.prompt(b) : null; },
    mcp: (thread) => {
      const b = buddyOfThread(thread);
      if (!b) return null;
      const inRoom = rooms.threadInfo(thread) !== null;
      const own = { command: ownMcp(), env: { BELAY_SOCKET: socketPath, BELAY_THREAD: thread, BELAY_ROOM: inRoom ? "1" : "0" } };
      return { own, servers: connectors.forBuddy(b) };
    },
    env: deps.env, home: deps.home, spawn, maxRunning: maxAgents,
    stateFile: join(stateDir ?? dirname(socketPath), "agent-sessions.json"),
  });
  const rooms: Rooms = new Rooms({
    file: join(state, "rooms.json"),
    buddyName: (id) => registry.get(id)?.name ?? null,
    send: async (thread, text, run) => agents.send({ workspaceId: thread, text, engine: run.engine, model: run.model, mode: run.mode, effort: run.effort, account: run.account }),
    stop: (thread) => { agents.stop(thread); },
    approve: (thread, approvalId, optionId) => agents.approve(thread, approvalId, optionId),
    push: (type, data) => push(type, data),
  });
  const roster = () => ({ buddies: registry.buddies, states: Object.fromEntries(registry.buddies.map((b) => [b.id, "idle"])), notes: talk.notes() });
  const world = async (): Promise<M.World> => ({ engineReady: (await rows()).some((r) => r.status.auth === "signed-in"), tradingEnabled: false, now: new Date() });
  const put = (t: Task) => {
    tasks.set(t.id, t);
    // Finished tasks are forgotten oldest first, so a long-running core (or a noisy routine) can't grow without bound.
    for (const [id, old] of tasks) { if (tasks.size <= MAX_TASKS) break; if (["done", "stopped", "failed", "blocked"].includes(old.status)) tasks.delete(id); }
    push("task.updated", { task: t });
    return t;
  };
  const routineState = () => ({
    routines: routines.all,
    nextRun: Object.fromEntries(routines.all.map((r) => [r.id, routines.next(r)?.toISOString() ?? null])),
    when: Object.fromEntries(routines.all.map((r) => [r.id, routines.words(r)])),
  });
  /** A routine's time came (or you pressed run now): it makes a task, which waits for your OK to its plan like any other. */
  const fire = async (r: { buddy: string; goal: string }) => put(M.create(r.buddy, r.goal, undefined, await world()));
  // Every task ends: a clock enforces the time limit and fires due routines while the core runs.
  const clock = setInterval(() => {
    for (const t of tasks.values()) { const n = M.tick(t, new Date()); if (n !== t) put(n); }
    const due = routines.due();
    if (due.length) { due.forEach((r) => fire(r).catch(() => {})); push("crew.routines", routineState()); }
  }, 15_000);
  clock.unref();

  /** After the user runs the sign-in command in Terminal: re-ask that account's CLI until it says signed in, then tell the shell. */
  function watchAccount(id: string) {
    accountWatch.get(id)?.abort();
    const ac = new AbortController();
    accountWatch.set(id, ac);
    void watchSignIn(async () => (await accountStatus(id)).auth, { ...watch, signal: ac.signal }).then(async () => {
      if (accountWatch.get(id) === ac) accountWatch.delete(id);
      accountInsightCache.delete(id);
      await pushAccounts();
    });
  }

  async function handle(s: import("bun").Socket<Conn>, line: string) {
    let env;
    try { env = Envelope.parse(JSON.parse(line)); } catch { return send(s, "", "error", { type: "error", message: "bad envelope" }); }
    const parsed = ShellRequest.safeParse({ type: env.type, ...(env.data as object | undefined) });
    if (!parsed.success) return send(s, env.id, "error", { type: "error", message: `unknown request ${env.type}` });
    const req = parsed.data;
    const refuse = (why: string) => send(s, env.id, "workspace.refused", { type: "workspace.refused", why });
    const roomNo = (sock: typeof s, id: string, why: string) => send(sock, id, "room.refused", { type: "room.refused", why });
    const noteNo = (why: string) => push("notes.refused", { why });
    const notesNow = (buddy: string, to?: typeof s, id?: string) => {
      const data = { type: "notes.result", buddy, notes: notes.list(buddy), proposals: notes.proposals(buddy), budgetTokens: DEFAULT_BUDGET_TOKENS };
      return to ? send(to, id ?? "", "notes.result", data) : push("notes.result", data);
    };
    switch (req.type) {
      case "ping": return send(s, env.id, "pong", { type: "pong" });
      case "engines.insight": return send(s, env.id, "engines.insight.result", { type: "engines.insight.result", insight: await insight(req.id, req.refresh === true) });
      case "agent.send": {
        const r = await agents.send(req);
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why });
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "agent.history": return send(s, env.id, "agent.history.result", { type: "agent.history.result", workspaceId: req.workspaceId, lines: agents.transcripts.lines(req.workspaceId) });
      case "agent.limit": agents.setMax(req.max); return send(s, env.id, "pong", { type: "pong" });
      case "accounts.list": return send(s, env.id, "accounts.result", { type: "accounts.result", accounts: await accountRows(), found: accounts.found() });
      case "accounts.add": {
        const r = accounts.add(req.agent, req.name, req.dir);
        if (!r.ok) return push("accounts.refused", { why: r.why });
        const st = (await row(req.agent)).status;
        if (!st.installed || !st.path) { accounts.remove(r.value.id); return push("accounts.refused", { why: `${st.name} is not installed.` }); }
        await pushAccounts();
        const acct = (await accountRows()).find((a) => a.id === r.value.id)!;
        send(s, env.id, "accounts.login", { type: "accounts.login", account: acct, command: accounts.loginCommand(r.value, st.path) });
        watchAccount(r.value.id);
        return;
      }
      case "accounts.signin": {
        const agent = accounts.agentOf(req.id);
        if (!agent) return push("accounts.refused", { why: "That account is gone." });
        const st = (await row(agent)).status;
        if (!st.installed || !st.path) return push("accounts.refused", { why: `${st.name} is not installed.` });
        const a = accounts.get(req.id);
        const def = ENGINES.find((e) => e.id === agent)!;
        const command = a ? accounts.loginCommand(a, st.path) : [st.path, ...def.login].map(shQuote).join(" ");
        const acct = (await accountRows()).find((x) => x.id === req.id)!;
        send(s, env.id, "accounts.login", { type: "accounts.login", account: acct, command });
        watchAccount(req.id);
        return;
      }
      case "accounts.remove": accountWatch.get(req.id)?.abort(); accounts.remove(req.id); accountInsightCache.delete(req.id); return pushAccounts();
      case "accounts.default": if (!accounts.setDefault(req.id)) return push("accounts.refused", { why: "That account is gone." }); return pushAccounts();
      case "accounts.rename": { const r = accounts.rename(req.id, req.name); if (!r.ok) return push("accounts.refused", { why: r.why }); return pushAccounts(); }
      case "accounts.insight": {
        const agent = accounts.agentOf(req.id);
        if (!agent) return push("accounts.refused", { why: "That account is gone." });
        const hit = accountInsightCache.get(req.id);
        if (!req.refresh && hit && Date.now() - hit.at < insightTtlMs) return send(s, env.id, "accounts.insight.result", { type: "accounts.insight.result", id: req.id, insight: hit.insight });
        const envv = accounts.env(req.id);
        const st = await accountStatus(req.id);
        const got = await insightFor(st, { ...deps, env: { ...deps.env, ...(envv.ok ? envv.value : {}) }, control: control ?? realControl, probeDir, now: () => new Date() });
        accountInsightCache.set(req.id, { at: Date.now(), insight: got });
        return send(s, env.id, "accounts.insight.result", { type: "accounts.insight.result", id: req.id, insight: got });
      }
      case "agents.custom.list": return send(s, env.id, "agents.custom.result", { type: "agents.custom.result", agents: custom.list() });
      case "agents.custom.add": case "agents.custom.refresh": {
        const r = req.type === "agents.custom.add" ? await custom.add(req.name, req.command) : await custom.refresh(req.id);
        if (!r.ok) return send(s, env.id, "agents.custom.refused", { type: "agents.custom.refused", why: r.why });
        return push("agents.custom.result", { agents: custom.list() });
      }
      case "agents.custom.remove": custom.remove(req.id); return push("agents.custom.result", { agents: custom.list() });
      case "agent.stop": agents.stop(req.workspaceId); return send(s, env.id, "pong", { type: "pong" });
      case "agent.approve":
        if (!agents.approve(req.workspaceId, req.approvalId, req.optionId)) return push("agent.refused", { workspaceId: req.workspaceId, why: "that question is no longer waiting" });
        return send(s, env.id, "pong", { type: "pong" });
      case "engines.list": return send(s, env.id, "engines.list.result", { type: "engines.list.result", engines: await rows() });
      case "crew.list":
        send(s, env.id, "crew.roster", { type: "crew.roster", ...roster() });
        return send(s, env.id, "crew.routines", { type: "crew.routines", ...routineState() });
      case "crew.routine.create": {
        if (!registry.get(req.buddy)) return send(s, env.id, "crew.refused", { type: "crew.refused", why: `${req.buddy} is not on your crew` });
        const r = routines.create(req.buddy, req.goal, req.schedule);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.routines", routineState());
      }
      case "crew.routine.remove": routines.remove(req.id); return push("crew.routines", routineState());
      case "crew.routine.pause": routines.setPaused(req.id, req.paused); return push("crew.routines", routineState());
      case "crew.routine.runNow": { const r = routines.runNow(req.id); if (r) await fire(r); return; }
      case "crew.buddy.create": {
        const r = registry.create(req.by, req.spec);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        push("crew.created", { buddy: r.value, by: req.by });
        return push("crew.roster", roster());
      }
      case "crew.buddy.remove": {
        const r = registry.remove(req.by, req.id);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        for (const id of r.value) { rooms.forgetBuddy(id); notes.forget(id); connectors.forgetBuddy(id); talk.forget(id); routines.removeFor(id); for (const t of tasks.values()) if (t.buddy === id) put(M.stop(t)); push("crew.removed", { id, by: req.by }); }
        push("crew.routines", routineState());
        return push("crew.roster", roster());
      }
      case "crew.tell": {
        const r = talk.tell(req.from, req.to, req.text);
        return r.ok ? push("crew.message", { message: r.value }) : send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
      }
      case "crew.share": {
        const r = talk.share(req.by, req.key, req.text);
        return r.ok ? push("crew.roster", roster()) : send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
      }
      case "task.create": {
        if (!registry.get(req.buddy)) return send(s, env.id, "crew.refused", { type: "crew.refused", why: `${req.buddy} is not on your crew` });
        if (!req.goal.trim()) return send(s, env.id, "crew.refused", { type: "crew.refused", why: "say what the task is" });
        put(M.create(req.buddy, req.goal, req.limits, await world()));
        return;
      }
      case "task.approve": case "task.deny": case "task.stop": case "task.pause": {
        const t = tasks.get(req.id);
        if (!t) return send(s, env.id, "crew.refused", { type: "crew.refused", why: "no such task" });
        const w = await world();
        const next = req.type === "task.stop" ? M.stop(t)
          : req.type === "task.pause" ? M.pause(t, req.paused)
          : req.type === "task.approve" ? (t.status === "needs-plan-ok" ? M.approvePlan(t, w) : M.approveStep(t))
          : (t.status === "needs-plan-ok" ? M.stop(t) : M.denyStep(t));
        put(next);
        return;
      }
      // ---- rooms ----
      case "room.list": return send(s, env.id, "room.list.result", { type: "room.list.result", rooms: rooms.all() });
      case "room.history": return send(s, env.id, "room.history.result", { type: "room.history.result", roomId: req.roomId, messages: rooms.history(req.roomId) });
      case "room.create": { const r = rooms.create(req.name, req.members); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.rename": { const r = rooms.rename(req.roomId, req.name); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.remove": if (!rooms.remove(req.roomId)) roomNo(s, env.id, "that room is gone"); return;
      case "room.member.add": { const r = rooms.addMember(req.roomId, req.buddy); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.member.remove": { const r = rooms.removeMember(req.roomId, req.buddy); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.member.mute": { const r = rooms.mute(req.roomId, req.buddy, req.muted); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.send": { const r = await rooms.userSays(req.roomId, req.text, req.run); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.stop": rooms.stopAll(req.roomId); return;
      case "room.approve": if (!rooms.approve(req.roomId, req.buddy, req.approvalId, req.optionId)) roomNo(s, env.id, "that question is no longer waiting"); return;
      // ---- notes ----
      case "notes.list": return notesNow(req.buddy, s, env.id);
      case "notes.add": { const r = notes.add(req.buddy, req.kind, req.text, req.pinned); return r.ok ? notesNow(req.buddy) : noteNo(r.why); }
      case "notes.edit": { const r = notes.edit(req.buddy, req.id, { kind: req.kind, text: req.text }); return r.ok ? notesNow(req.buddy) : noteNo(r.why); }
      case "notes.delete": notes.remove(req.buddy, req.id); return notesNow(req.buddy);
      case "notes.pin": notes.pin(req.buddy, req.id, req.pinned); return notesNow(req.buddy);
      case "notes.proposal.accept": {
        const p = notes.proposals().find((x) => x.id === req.id);
        const r = notes.accept(req.id, { kind: req.kind, text: req.text });
        return r.ok && p ? notesNow(p.buddy) : noteNo(r.ok ? "that suggestion is gone" : r.why);
      }
      case "notes.proposal.dismiss": { const p = notes.dismiss(req.id); return p ? notesNow(p.buddy) : undefined; }
      // ---- connectors ----
      case "connectors.list": return send(s, env.id, "connectors.result", { type: "connectors.result", connectors: connectors.view() });
      case "connectors.catalog": return send(s, env.id, "connectors.catalog.result", { type: "connectors.catalog.result", templates: CATALOG });
      case "connectors.add": {
        const r = connectors.add(req.name, req.command, req.url, req.env);
        return r.ok ? push("connectors.result", { connectors: connectors.view() }) : send(s, env.id, "connectors.refused", { type: "connectors.refused", why: r.why });
      }
      case "connectors.env": if (!connectors.setEnv(req.id, req.env)) return send(s, env.id, "connectors.refused", { type: "connectors.refused", why: "That connector is gone." }); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.remove": connectors.remove(req.id); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.enable": if (!connectors.enable(req.id, req.buddy, req.enabled)) return send(s, env.id, "connectors.refused", { type: "connectors.refused", why: "That connector is gone." }); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.probe": return send(s, env.id, "connectors.probe.result", { type: "connectors.probe.result", probe: await connectors.probe(req.id) });
      // ---- Belay's own MCP tools (called by an agent through the `belay` MCP server) ----
      case "tool.call": {
        const text = (v: unknown) => (typeof v === "string" ? v : "");
        const reply = (ok: boolean, t: string) => send(s, env.id, "tool.result", { type: "tool.result", ok, text: t });
        if (req.name === "remember") {
          const b = buddyOfThread(req.thread);
          if (!b) return reply(false, "No buddy is attached to this chat, so there is nowhere to keep a note.");
          const p = notes.propose(b, text(req.args.kind), text(req.args.text));
          if (!p.ok) return reply(false, p.why);
          push("notes.proposal", { proposal: p.value });
          return reply(true, "Suggested to the user. They will keep it, edit it or dismiss it: do not assume it is saved.");
        }
        const r = await rooms.handoff(req.thread, text(req.args.to), text(req.args.task));
        return reply(r.ok, r.text);
      }
      case "workspace.list": return send(s, env.id, "workspace.list.result", { type: "workspace.list.result", ...workspaces.list() });
      case "workspace.project.add": {
        const r = await workspaces.addProject(req.path);
        return r.ok ? send(s, env.id, "workspace.project.add.result", { type: "workspace.project.add.result", project: r.value }) : refuse(r.why);
      }
      case "workspace.project.remove": {
        const r = workspaces.removeProject(req.id);
        return r.ok ? send(s, env.id, "workspace.project.remove.result", { type: "workspace.project.remove.result", id: r.value }) : refuse(r.why);
      }
      case "workspace.create": {
        const r = await workspaces.createWorkspace(req.projectId, req.title, req.buddy, req.base, req.local);
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.create.result", { type: "workspace.create.result", workspace: r.value });
        return push("workspace.updated", { workspace: r.value });
      }
      case "workspace.status": {
        const r = await workspaces.status(req.id);
        return r.ok ? send(s, env.id, "workspace.status.result", { type: "workspace.status.result", status: r.value }) : refuse(r.why);
      }
      case "workspace.diff": {
        const r = await workspaces.diff(req.id, req.path);
        return r.ok ? send(s, env.id, "workspace.diff.result", { type: "workspace.diff.result", ...r.value }) : refuse(r.why);
      }
      case "workspace.commit": {
        const r = await workspaces.commit(req.id, req.message);
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.commit.result", { type: "workspace.commit.result", ...r.value });
        return push("workspace.updated", { workspace: workspaces.workspace(req.id)! });
      }
      case "workspace.archive": {
        const r = await workspaces.archive(req.id, req.removeWorktree);
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.archive.result", { type: "workspace.archive.result", workspace: r.value });
        return push("workspace.updated", { workspace: r.value });
      }
      case "engines.cancel": watching.get(req.id)?.abort(); return send(s, env.id, "pong", { type: "pong" });
      case "engines.signin": {
        const r = await row(req.id);
        const waiting = r.step.kind === "signin";
        send(s, env.id, "engines.signin.result", { type: "engines.signin.result", row: r, watching: waiting });
        if (waiting && !watching.has(req.id)) {
          const ac = new AbortController();
          watching.set(req.id, ac);
          // The user runs the vendor's command in Terminal; re-read the CLI's own status until it says signed in.
          void watchSignIn(async () => (await row(req.id)).status.auth, { ...watch, signal: ac.signal }).then(async () => {
            watching.delete(req.id);
            broadcast({ type: "engines.updated", engines: await rows() });
          });
        }
        return;
      }
    }
  }

  const server = Bun.listen<Conn>({
    unix: socketPath,
    socket: {
      open(s) { s.data = { buf: "" }; clients.add(s); },
      close(s) { clients.delete(s); },
      data(s, chunk) {
        s.data.buf += chunk.toString();
        if (s.data.buf.length > 1_000_000) return s.end();
        let nl: number;
        while ((nl = s.data.buf.indexOf("\n")) >= 0) {
          const line = s.data.buf.slice(0, nl);
          s.data.buf = s.data.buf.slice(nl + 1);
          if (line.trim()) handle(s, line).catch(() => send(s, "", "error", { type: "error", message: "request failed" }));
        }
      },
    },
  });
  chmodSync(socketPath, 0o600);
  return {
    socketPath,
    stop() { clearInterval(clock); accountWatch.forEach((a) => a.abort()); agents.closeAll(); watching.forEach((a) => a.abort()); server.stop(true); if (existsSync(socketPath)) unlinkSync(socketPath); },
  };
}
