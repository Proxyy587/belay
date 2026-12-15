// belayd's socket: newline-delimited protocol v1 over a 0600 Unix socket (ADR 0006). No TCP port.
import { chmodSync, existsSync, lstatSync, mkdirSync, statSync, unlinkSync } from "node:fs";
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
import { basename, dirname, isAbsolute } from "node:path";
import { handleFiles } from "./files/handler";
import { readRepoConfig } from "./workspaces/repoconfig";
import { Envelope, ShellRequest, type AgentId, type EngineId, type EngineRow } from "@belay/protocol";
import type { AgentEvent, Task } from "@belay/protocol";
import { Registry } from "./crew/registry";
import { MAX_ROUTINES, Routines } from "./crew/routines";
import { FLOOR } from "./agents/floor";
import { RoutineRuns } from "./crew/routine-runs";
import { RoutineRunner } from "./crew/routine-runner";
import { autoRoute } from "./crew/autoroute";
import { modelRouter } from "./crew/model-route";
import { parseWords } from "./crew/words";
import { Talk } from "./crew/talk";
import * as M from "./tasks/machine";
import { loadTasks, saveTasks } from "./tasks/store";
import { ENGINES } from "./engines/catalog";
import { buildSetup } from "./engines/setup";
import { runTest, type TestDeps } from "./engines/testcall";
import { testAdapterFor } from "./engines/testcall-adapters";
import { findBinary } from "./engines/detect";
import { connectPlan, shQuote, watchSignIn, type WatchOptions } from "./engines/connect";
import { Workspaces } from "./workspaces/service";
import { Board } from "./workspaces/board";
import { Races } from "./races/service";
import { GitFlow, makeGhRun } from "./workspaces/gitflow";
import { WorktreeKit } from "./workspaces/kit";
import { describe as describePolicy, loadPolicy, policyDeny, savePolicy, suggestPolicy } from "./agents/policy";
import { ChecksService, runCheck, realExec } from "./checks/service";
import { detectChecks } from "./checks/detect";
import { ScopeLog, scopeBreach } from "./fanout/scope";
import { Fanouts } from "./fanout/service";
import { MergeBack } from "./fanout/merge";
import { deleteRecipe, loadRecipes, review as reviewRecipe, runRecipe, saveRecipe } from "./fanout/recipes";
import { Pulls } from "./workspaces/pulls";
import { HostFlow } from "./hosts/flow";
import { HostTokens, type HostOptions } from "./hosts/host";
import { CiFix, ciPrompt, fixChecksPrompt } from "./workspaces/ci";
import { PrThreads, threadsPrompt } from "./workspaces/threads";
import { PrWatcher } from "./workspaces/prwatch";
import { Ports } from "./workspaces/ports";
import { ReviewStore } from "./workspaces/review";
import { TurnDiffs } from "./workspaces/turndiffs";
import { commitDiff, listCommits } from "./workspaces/commits";
import { gitRun } from "./workspaces/git";
import { Checkpoints } from "./workspaces/checkpoints";
import { detectEngine, type Deps } from "./engines/detect";
import { insightFor, realControl, type ControlRunner } from "./engines/insight";
import { AgentManager } from "./agents/manager";
import { CustomAgents } from "./agents/custom";
import { AcpRegistry, type RegistryDeps } from "./agents/registry";
import { Accounts, defaultId } from "./accounts/accounts";
import { Automations } from "./automations/service";
import { startWebhook } from "./automations/webhook";
import { parseWhen, nextTimed, describeTimed } from "./automations/when";
import type { AccountAgent, AccountRow } from "@belay/protocol";
import type { Spawn } from "./agents/process";
import type { EngineInsight } from "@belay/protocol";
import { join } from "node:path";
import { doctor as runDoctor, render as renderDoctor, realTcpOpen } from "./cli/doctor";
import { osId, pathsFor } from "./platform";
import { NotifyPolicy, bannerAnswers, type Candidate } from "./notify/policy";
import { mkdirSync as mkdirp, readFileSync, writeFileSync } from "node:fs";
import { Rooms } from "./rooms/rooms";
import { Workflows } from "./workflows/engine";
import { parseWorkflow } from "./workflows/parse";
import { ROLE_TEMPLATES, templateList } from "./packs/templates";
import { ABOUT_ME, DEFAULT_BUDGET_TOKENS, Notes } from "./notes/notes";
import { ALL_TEMPLATES, Connectors } from "./connectors/connectors";
import { Logins, realGhLogin, type GhLogin } from "./connectors/logins";
import { browserOpener } from "./platform/browser";
import { buddyTools } from "./tools/buddy";
import { Suggestions } from "./notes/suggestions";
import { ToolSelections, offered } from "./tools/selection";
import { ToolHost, REACHES, type Reach } from "./tools/host";
import { ToolServer } from "./tools/socket";
import { clearStale, listenAt } from "./transport";
import { CliService } from "./cli/service";
import { helperTools } from "./tools/helpers";
import { Terminals, terminalTools } from "./tools/terminal";
import { Bridges } from "./bridges/service";
import { openScript } from "./cli/scriptrun";
import { runListed, runRun, runSetup, runTeardown } from "./workspaces/scripts";
import * as panelGit from "./workspaces/panelgit";
import { LayoutStore } from "./tools/layouts";
import { Browser, browserTools, checkUrl, navScript } from "./tools/browser";
import { PaneBridge } from "./tools/pane";
import { DevServers } from "./loop/devserver";
import { loopTools } from "./loop/tools";
import { EventLog } from "./agents/cursor";
import { Computer, blockedFromFile, computerTools } from "./tools/computer";
import { agentGateTools, gitTools } from "./tools/git";
import { toolkitTools } from "./tools/toolkit";
import { vaultTools } from "./tools/vault";
import { Vault } from "./vault/vault";
import { exportBackup, openBackup, restoreBackup } from "./backup/backup";
import { importNotes } from "./notes/import";
import { buildPack, freeName, parsePack } from "./packs/pack";
import { buildTeam, installTeam, parseTeam, previewTeam } from "./packs/team";
import { SPRITES, slug } from "./crew/registry";
import { personaFor } from "./crew/persona";
import { Skills, TEMPLATES } from "./skills/skills";
import { Providers } from "./providers/providers";
import { skillTools } from "./tools/skills";
import { Reports } from "./reports/reports";
import { RunLog, RUNS_SHOWN } from "./runs/runs";
import { aggregate } from "./agents/usage";
import { FailoverPolicy, Limits, providerMeter } from "./agents/failover";
import { buildBriefing, findTurn, linesUpToTurn } from "./agents/fork";
import { Router } from "./router/router";
import { Reminders } from "./reminders/reminders";
import { Web } from "./web/web";
import { PtyClient } from "./tools/ptyclient";
import { drain, writeAll } from "./tools/sockwrite";
import { Issues } from "./issues/service";
import { LinearIssues, LinearKey, type Fetch as LinearFetch } from "./issues/linear";
import { HookGateway } from "./sessions/gateway";
import type { SecretStore } from "./platform/secrets";
import { RemoteService } from "./remote/service";
import { Plugins } from "./plugins/service";
import { SessionStore } from "./sessions/store";
import { apply as applyHooks, preview as previewHooks, stateOf, targets as hookTargets } from "./sessions/installer";

export interface ServerOptions {
  socketPath: string;
  deps: Deps;
  watch?: WatchOptions;
  /** Where workspaces.json lives (default: the socket's folder). */
  stateDir?: string;
  /** The OS keychain for secrets (T-15). Default none: secrets stay in 0600 files (tests never touch a real keychain). main.ts passes one. */
  secrets?: SecretStore | null;
  /** Managed worktree root (default ~/.belay/worktrees). */
  worktreeRoot?: string;
  /** Talks to a CLI's control protocol for engine insight (default: really spawns it). Injected by tests. */
  control?: ControlRunner;
  /** How long an engine's insight is kept before it is asked again (default 30 s). */
  insightTtlMs?: number;
  /** Starts an agent process (default: really spawns it). Injected by tests. */
  spawn?: Spawn;
  /** Builds the adapter a provider test call talks to (default: the real chat adapters). Injected by tests. */
  testAdapter?: TestDeps["adapter"];
  /** How many agent turns may run at once (default 6). */
  maxAgents?: number;
  /** The automations webhook socket (default: hooks.sock beside the state). */
  hooksPath?: string;
  /** Milliseconds between clock ticks (default 15000); tests make it small. */
  tickMs?: number;
  /** How long after start an interrupted turn is picked up again (default 2 s). */
  resumeDelayMs?: number;
  /** The session bus (B-016): the hook socket the agents' hooks talk to. Default: `agent-hooks.sock` beside the socket (not the automations webhook `hooks.sock`). */
  hooksSocketPath?: string;
  /** Whose settings the hook installer edits (default: deps.home). Tests pass a temp folder, never the real home. */
  hooksHome?: string;
  /** The program and arguments that mean "belayd --hook" in the commands the installer writes. */
  shim?: string[];
  /** Answer-from-Belay hold, off by default. */
  hold?: { enabled: boolean; seconds: number };
  /** How often an open pull request pane is polled (default 30 s). Only watched workspaces are polled. */
  prPollMs?: number;
  /** Where `gh` is searched (default: PATH plus the usual Homebrew folders). Injected by tests. */
  ghDirs?: string[];
  /** Linear's GraphQL endpoint and fetch (tests point them at a fake server). */
  linear?: { url?: string; fetch?: LinearFetch };
  /** The ACP registry: fetch, url and TTL (tests inject a fake fetch; never the network). */
  acpRegistry?: Pick<RegistryDeps, "fetch" | "url" | "ttlMs" | "now">;
  /** Git hosts other than GitHub: tests point the clients at a fake local server. */
  gitHosts?: HostOptions;
  /** How long a card waits for an answer (default 10 min). */
  cardTtlMs?: number;
  /** The command that starts the MCP shim for an agent (default: this program with --mcp). Tests inject a harmless one. */
  mcpCommand?: string[];
  /** Run the agent's browser without a window (tests). */
  headlessBrowser?: boolean;
  /** Keep shells in a separate process so they outlive this one (default off; `main.ts` turns it on). */
  ptyd?: boolean;
  /** Start the paired-device listener now, whatever remote.json says (`belayd --headless --listen`). */
  remoteOverride?: import("./remote/service").RemoteConfig;
  /** Test seams for the chat bridges (B-101): where the bot APIs are and how fast to poll. */
  /** How long a card waits with nobody able to answer, and how long it waits at all, before it is refused. Tests shorten them. */
  orphanMs?: number; askTimeoutMs?: number;
  bridgesOptions?: Pick<import("./bridges/service").BridgesDeps, "apiBase" | "pollSeconds" | "pollMs" | "fetch">;
  /** Test seams for browser sign-in (ADR 0053): the network, the browser opener, `gh auth login`, and how long the browser step may take. */
  oauth?: { fetch?: (url: string, init?: RequestInit) => Promise<Response>; open?: (url: string) => Promise<boolean>; ghLogin?: GhLogin; timeoutMs?: number };
}

/** How the installed hook starts belayd: the compiled binary itself, or `bun <main.ts>` in development. UNVERIFIED for a compiled binary. */
/** Told to an agent that keeps its conversation after "edit an earlier message": what it remembers past that point did not happen. */
const REWIND_NOTE = "Note from Belay: the user rewound the project files to how they were before an earlier message and replaced that message with the one below. Treat everything you did after that earlier message as undone: the files no longer contain it.";

export function defaultShim(): string[] {
  const compiled = typeof Bun !== "undefined" && Bun.main.startsWith("/$bunfs");
  return compiled ? [process.execPath] : [process.execPath, Bun.main];
}

/** This same program, started as the MCP shim: `bun main.ts --mcp` in development, `belayd --mcp` when compiled. */
export function defaultMcpCommand(): string[] {
  const exe = process.execPath;
  return /(^|\/)bun$/.test(exe) ? [exe, Bun.main] : [exe];
}

type Conn = { buf: string };
const MAX_TASKS = 200;

export function startServer({ socketPath, deps, watch, stateDir, secrets, worktreeRoot, control, insightTtlMs = 30_000, spawn, testAdapter, maxAgents, prPollMs = 30_000, ghDirs, linear, gitHosts, cardTtlMs, mcpCommand, headlessBrowser, ptyd, hooksPath, tickMs = 15_000, resumeDelayMs = 2000, hooksSocketPath, hooksHome, shim, hold, remoteOverride, bridgesOptions, acpRegistry, orphanMs, askTimeoutMs, oauth }: ServerOptions) {
  // Only ever removes a stale socket or endpoint file, never some other file at that path.
  clearStale(socketPath);

  // The crew starts as beepo alone; buddies and tasks exist only because you (or a buddy you made) asked (docs/buddies.md).
  const registry = new Registry(join(stateDir ?? dirname(socketPath), "crew.json"), join(stateDir ?? dirname(socketPath), "crew-history.json"));
  const talk = new Talk(registry);
  const dataDir = stateDir ?? dirname(socketPath);
  const routines = new Routines(undefined, join(dataDir, "routines.json"));
  const workspaces = new Workspaces({ stateDir: stateDir ?? dirname(socketPath), root: worktreeRoot, home: deps.home });
  const tasksFile = join(dataDir, "tasks.json");
  const tasks = loadTasks(tasksFile);
  M.resumeCounter(tasks.values());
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
  const send = (s: import("bun").Socket<Conn>, id: string, type: string, data: object) => writeAll(s, JSON.stringify({ v: 1, id, type, data }) + "\n");
  const push1 = (s: import("bun").Socket<Conn>, type: string, data: object) => send(s, "", type, data);
  /** Terminals each connection is watching, so a closed connection stops them. */
  const waiters = new WeakMap<import("bun").Socket<Conn>, Set<AbortController>>();
  const termViews = new WeakMap<import("bun").Socket<Conn>, Map<string, () => void>>();
  const broadcast = (data: object) => clients.forEach((c) => send(c, "", "engines.updated", data));
  const push = (type: string, data: object) => clients.forEach((c) => send(c, "", type, { type, ...data }));
  const state = stateDir ?? dirname(socketPath);
  // Belay's folder holds chats, secrets' wrappers and sockets: only its owner may even list it. Done only for a folder that is plainly
  // Belay's own (a state dir passed in, or the app's folder), never for a shared one such as /tmp that a bare socket path might sit in.
  if (stateDir || /^(Belay|belay|headless)$/.test(basename(state))) { try { if (statSync(state).uid === process.getuid?.()) chmodSync(state, 0o700); } catch { /* not ours to change */ } }
  // Notification policy: everything that might interrupt you goes through it; the shell only renders `notify.show`.
  const notifyPolicy = new NotifyPolicy(join(state, "notifications.json"));
  const notify = (c: Candidate) => { const d = notifyPolicy.decide(c); if (d.show) push("notify.show", { notice: d.notice }); return d.show ? d.notice : null; };
  /** Chat bridges (B-101): they only ever get what the policy above let through. */
  let bridges: Bridges | undefined;
  const turnText = new Map<string, string>();
  const noticed = new Set<string>();
  /** A chat turn's own events: a question for you, or a turn that ended. Routine runs are announced by the routine, not here. */
  const notifyAgent = (workspaceId: string, e: AgentEvent) => {
    if (automations.ownsWorkspace(workspaceId)) return;
    const w = workspaces.workspace(workspaceId);
    const buddy = buddyOfThread(workspaceId);
    const who = (buddy && registry.get(buddy)?.name) || w?.title || "An agent";
    if (e.kind === "text") { turnText.set(workspaceId, ((turnText.get(workspaceId) ?? "") + e.text).slice(-4000)); return; }
    if (e.kind === "approval") { const ans = bannerAnswers(e.options); const n = notify({ kind: "approval", title: `${who} needs you`, body: e.title, buddy, link: { workspaceId }, ...(ans ? { approval: { workspaceId, approvalId: e.id, ...ans } } : {}) }); if (n) void bridges?.card(workspaceId, e, n, buddy); return; }
    if (e.kind !== "done") return;
    const text = (turnText.get(workspaceId) ?? "").trim();
    turnText.delete(workspaceId);
    const n = e.reason === "end" ? notify({ kind: "finished", title: `${who} finished`, body: text.slice(-300), result: text, buddy, link: { workspaceId } })
      : e.reason !== "cancelled" ? notify({ kind: "failed", title: `${who} stopped`, body: e.message ?? "the agent reported an error", buddy, link: { workspaceId } }) : null;
    if (n) void bridges?.text(n, buddy);
  };
  /** A crew task that needs you or ended; each status is announced once. */
  const notifyTask = (t: Task) => {
    const key = `${t.id}:${t.status}`;
    if (noticed.has(key)) return;
    const name = registry.get(t.buddy)?.name ?? "A Crew buddy";
    const link = { taskId: t.id };
    if (t.status === "needs-you" || t.status === "needs-plan-ok") notify({ kind: "approval", title: `${name} needs you`, body: t.note ?? t.goal, buddy: t.buddy, link });
    else if (t.status === "done") { const did = t.steps.filter((x) => x.status === "done").map((x) => x.label).join(", "); notify({ kind: "finished", title: `${name} finished`, body: did || t.goal, result: did, buddy: t.buddy, link }); }
    else if (t.status === "failed") notify({ kind: "failed", title: `${name} could not finish`, body: t.note ?? t.goal, buddy: t.buddy, link });
    else return;
    noticed.add(key);
    if (noticed.size > 500) noticed.delete(noticed.values().next().value!);
  };
  // Session bus: live sessions from the agents' hooks, wherever the agent was started.
  const sessionStore = new SessionStore({
    onChange: (session) => push("session.updated", { session, attention: sessionStore.attention() }),
    onRemove: (id) => push("session.removed", { id, attention: sessionStore.attention() }),
  });
  const gateway = new HookGateway({ socketPath: hooksSocketPath ?? join(dirname(socketPath), "agent-hooks.sock"), store: sessionStore, hold });
  const sweeper = setInterval(() => sessionStore.sweep(), 60_000);
  sweeper.unref();
  const hookTargetsNow = () => hookTargets(hooksHome ?? deps.home, shim ?? defaultShim());
  const hookStates = () => (["claude", "codex"] as const).map((a) => stateOf(hookTargetsNow()[a]));
  const sessionsResult = () => ({ type: "sessions.result", sessions: sessionStore.list(), hold: { ...gateway.hold }, attention: sessionStore.attention() });
  const reviews = new ReviewStore(join(state, "reviews.json"));
  const turnDiffs = new TurnDiffs({ dir: join(state, "turndiffs"), cwdOf: (id) => workspaces.workspace(id)?.path ?? null });
  /** Review comments the user sent while the agent was working: they go as the next message, never as an interruption. */
  const queuedReviews = new Map<string, { engine: string; model?: string; mode?: string; effort?: string; account?: string }>();
  const flushQueuedReview = async (ws: string) => {
    const q = queuedReviews.get(ws);
    if (!q) return;
    queuedReviews.delete(ws);
    const p = reviews.prompt(ws);
    if (!p) return;
    const r = await agents.send({ workspaceId: ws, engine: q.engine as never, text: p.text, model: q.model, mode: q.mode, effort: q.effort as never, account: q.account });
    if (!r.ok) return;
    reviews.markSent(ws, p.ids);
    push("workspace.review.result", { id: ws, comments: reviews.list(ws) });
  };
  const ghRun = makeGhRun(deps.env, deps.home, ghDirs);
  const hostTokens = new HostTokens(join(state, "git-host-tokens.json"));
  const hostFlow = new HostFlow({ ws: workspaces, git: gitRun, tokens: hostTokens, host: gitHosts });
  /** "Commit and open PR" waits here, per workspace, for the push to be answered. In memory only: a restart forgets it, which is safe. */
  const afterPush = new Map<string, { title: string; body: string; at: number }>();
  const flow = new GitFlow({ ws: workspaces, git: gitRun, gh: ghRun, onPending: (a) => push("workspace.action.pending", { action: a }), ttlMs: cardTtlMs, hosts: hostFlow });
  hostFlow.attach(flow);
  const checkpoints = new Checkpoints({ ws: workspaces, git: gitRun });
  const pulls = new Pulls({ ws: workspaces, git: gitRun, gh: ghRun, flow, hosts: hostFlow });
  const ci = new CiFix({ ws: workspaces, flow, gh: ghRun, redact: (t) => vault.redact(t) });
  const prThreads = new PrThreads({ ws: workspaces, git: gitRun, gh: ghRun, flow });
  /** Connected hosts plus the ones your projects need, with a project count. Token values never appear. */
  const hostEntries = async () => {
    const map = new Map<string, { kind: "gitlab" | "bitbucket" | "forgejo" | "azure"; hostname: string; connected: boolean; projects: number }>();
    for (const c of hostTokens.connected()) map.set(`${c.kind}:${c.hostname}`, { ...c, connected: true, projects: 0 });
    for (const p of workspaces.list().projects) {
      const info = await hostFlow.infoOf(p.path);
      if (!info) continue;
      const e = map.get(`${info.kind}:${info.hostname}`) ?? { kind: info.kind, hostname: info.hostname, connected: false, projects: 0 };
      e.projects += 1;
      map.set(`${info.kind}:${info.hostname}`, e);
    }
    return [...map.values()].slice(0, 50);
  };
  const ports = new Ports({ ws: workspaces, flow });
  const linearKey = new LinearKey(join(state, "linear-key.json"));
  const issues = new Issues({
    gh: ghRun, git: gitRun, linearKey, linear: new LinearIssues(linearKey, linear?.fetch, linear?.url), linksFile: join(state, "issue-links.json"), cwd: deps.home,
    projects: () => workspaces.list().projects, createWorkspace: (p, t, b, base, local) => workspaces.createWorkspace(p, t, b, base, local),
  });
  /** What an agent's git tools may do: make a card. They get no way to answer it. */
  const agentGit = agentGateTools(flow);
  // A pull request is polled only while a pane for it is open (workspace.pr.watch), and only changed answers are pushed.
  const prWatch = new Map<string, Set<import("bun").Socket<Conn>>>();
  const prLast = new Map<string, string>();
  let prTimer: ReturnType<typeof setInterval> | null = null;
  const prPush = async (id: string, force: boolean) => {
    const r = await flow.prStatus(id);
    if (!r.ok) return;
    const body = { id, gh: r.value.gh, pr: r.value.pr, compareUrl: r.value.compareUrl, note: r.value.note };
    const key = JSON.stringify(body);
    if (!force && prLast.get(id) === key) return;
    prLast.set(id, key);
    for (const c of prWatch.get(id) ?? []) send(c, "", "workspace.pr.status.result", { type: "workspace.pr.status.result", ...body });
  };
  // The open pane polls at prPollMs, and four times slower while the shell says Belay is not in front.
  let prBeat = 0;
  const prTick = () => { if (notifyPolicy.appBackground && ++prBeat % 4 !== 0) return; for (const id of prWatch.keys()) void prPush(id, false).catch(() => {}); };
  // "Watch this PR": polled even with no pane open, slower in the background and when nothing changes; notices go through the policy.
  const prWatcher = new PrWatcher({
    file: join(state, "pr-watch.json"), baseMs: Math.max(prPollMs, 1000), background: () => notifyPolicy.appBackground,
    status: async (id) => { const r = await flow.prStatus(id); return r.ok ? { ok: true as const, value: { pr: r.value.pr } } : r; },
    workspace: (id) => { const w = workspaces.workspace(id); return w && !w.archived ? { id: w.id, title: w.title, buddy: w.buddy } : null; },
    notify,
  });
  prWatcher.onChange = () => push("workspace.pr.notify.state", { ids: prWatcher.list() });
  prWatcher.start();
  const prUnwatch = (s: import("bun").Socket<Conn>, id?: string) => {
    for (const [wid, set] of prWatch) if (!id || wid === id) { set.delete(s); if (set.size === 0) { prWatch.delete(wid); prLast.delete(wid); } }
    if (prWatch.size === 0 && prTimer) { clearInterval(prTimer); prTimer = null; }
  };
  const custom = new CustomAgents({ file: join(state, "custom-agents.json"), probeDir: join(state, "probe", "custom"), env: deps.env, home: deps.home, spawn });
  const acpList = new AcpRegistry({ file: join(state, "acp-registry.json"), ...acpRegistry });
  /** A chat with a buddy itself runs in the buddy's own folder (never inside one of your projects), so what it makes there stays there. */
  const buddyHome = (id: string): string | null => {
    const b = registry.get(id);
    if (!b) return null;
    // The folder you gave the buddy, when it is still there; otherwise its own folder inside Belay's state.
    if (b.folder && isDir(b.folder)) return b.folder;
    const dir = join(state, "buddies", id);
    mkdirp(dir, { recursive: true, mode: 0o700 });
    return dir;
  };
  const accounts = new Accounts({ file: join(state, "accounts.json"), home: deps.home });
  const notes = new Notes(join(state, "notes.json"));
  const suggestions = new Suggestions(join(state, "suggestions.json"));
  const openUrl = oauth?.open ?? browserOpener();
  const connectors = new Connectors({
    file: join(state, "connectors.json"), envFile: join(state, "connectors-env.json"), secrets, env: deps.env, home: deps.home, probeDir: join(state, "probe", "connectors"),
    authFile: join(state, "connectors-oauth.json"), open: openUrl, fetch: oauth?.fetch, authTimeoutMs: oauth?.timeoutMs,
    authChanged: (id, f) => { push("connectors.result", { connectors: connectors.view() }); push("connectors.signin.result", { id, ok: !f && connectors.auth.state(id) === "signed-in", error: f?.message ?? null, kind: f?.kind ?? null }); },
  });
  connectors.auth.startTimer();
  /** The buddy a conversation belongs to: the buddy's own chat, a room member's thread, or a workspace's buddy. */
  const buddyOfThread = (thread: string): string | null => {
    if (registry.get(thread)) return thread;
    const r = rooms.threadInfo(thread);
    if (r) return r.buddy;
    const wf = workflows.threadInfo(thread);
    if (wf) return wf.buddy;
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
  // eslint-disable-next-line prefer-const
  let races: Races;
  let remote: RemoteService;
  // The tools lent to agents (docs/agent-integration.md §11). Which reaches are on is remembered; the computer is off until you turn it on.
  const toolsFile = join(state, "tools.json");
  let saved: Partial<Record<Reach, boolean>> = {};
  try { saved = JSON.parse(readFileSync(toolsFile, "utf8")); } catch { /* defaults */ }
  const toolHost = new ToolHost(saved);
  const eventLog = new EventLog();
  const toolSelections = new ToolSelections(join(state, "tool-selection.json"));
  toolHost.visible = (thread, name) => { const b = buddyOfThread(thread); return !b || offered(toolSelections.get(b), name); };
  const skills = new Skills(join(state, "skills"), undefined, join(state, "skills.json"));
  const note = (thread: string, kind: Reach, title: string, detail?: string) => push("tools.activity", { workspaceId: thread, kind, title, detail: detail ?? null });
  const cwdOf = (thread: string) => { const w = workspaces.workspace(thread); if (w) return w.archived ? null : w.path; const r = rooms.threadInfo(thread) ?? workflows.threadInfo(thread); return buddyHome(r ? r.buddy : thread); };
  const providers = new Providers({ file: join(state, "providers.json"), keyFile: join(state, "providers-keys.json"), secrets });
  // Provider setup: every AI in one list, and a tiny test call (T-04). Neither runs an install or a sign-in.
  const setupList = () => buildSetup({
    engines: rows, custom: () => custom.list(), providers: () => providers.list(),
    resolveCommand: (program) => (isAbsolute(program) ? (deps.isExecutable(program) ? program : null) : findBinary([program], deps)),
    probe: (p) => providers.probe(p.baseUrl, providers.keyOf(p.id)),
  });
  const testDeps: TestDeps = {
    setup: setupList,
    models: async (p) => (p.kind === "api-key" ? providers.get(p.id)?.models ?? [] : p.kind === "acp-custom" ? custom.get(p.id)?.models.map((m) => m.id) ?? [] : (await insight(p.id as EngineId, false)).models.items.map((m) => m.id)),
    adapter: testAdapter ?? testAdapterFor({ env: deps.env, home: deps.home, spawn, dir: join(state, "probe", "test"), providers, custom }),
  };
  const ptyClient = ptyd ? new PtyClient({ socketPath: join(state, "ptyd.sock"), command: mcpCommand ?? defaultMcpCommand() }) : null;
  const termLayouts = new LayoutStore(join(state, "terminal-layouts.json"));
  const terminals = new Terminals({ env: deps.env, pty: ptyClient?.spawner() });
  // Shells a previous run left in the daemon come back with their output and keep running.
  if (ptyClient) void ptyClient.list().then((rows) => terminals.adopt(rows, (tid, on) => ptyClient.pty(tid, on))).catch(() => undefined);
  const browser = new Browser({ profileDir: join(state, "browser"), headless: headlessBrowser });
  // The in-app pane: commands go to the app as pushes and come back as `pane.result`. A workspace has one; a buddy chat does not.
  const pane = new PaneBridge({
    send: (c) => { if (!clients.size) return false; push("pane.command", c); return true; },
    status: (st) => push("pane.status", st),
    canDrive: (thread) => !!workspaces.workspace(thread) && clients.size > 0,
  });
  const computer = new Computer({
    onIntent: (thread, i) => push("computer.intent", { workspaceId: thread, ...i }),
    logDir: state, blocked: blockedFromFile(join(state, "computer-blocked.json")),
    onChange: (thread, active, why) => note(thread, "computer", active ? "Mac lease started" : "Mac lease ended", active ? undefined : why),
    onHold: (thread, held) => note(thread, "computer", held ? "You have control of the Mac" : "The agent has the Mac again"),
    // Every action is shown to you (activity feed) and kept in the run, with the small before and after pictures.
    onLog: (e) => {
      const pics = e.before || e.after ? ` before: ${e.before ?? "none"}; after: ${e.after ?? "none"}` : "";
      note(e.thread, "computer", e.ok ? e.what : `${e.what} (failed)`, pics.trim() || undefined);
      runs.step(e.thread, e.ok ? e.what : `${e.what} (failed)`, e.ok ? "done" : "failed", `${e.app}${e.window ? ` - ${e.window}` : ""}.${pics}${e.error ? ` ${e.error}` : ""}`);
    },
  });
  // The build loop: dev servers Belay watches and restarts, and "check my work" (AGENT-F, ADR 0052).
  const devs = new DevServers({
    terminals, env: deps.env, note: (thread, text) => note(thread, "terminal", text),
    listPorts: async (thread) => { const r = await ports.list(thread); return r.ok ? r.value.map((p) => p.port) : []; },
  });
  const toolSocket = join(state, "tools.sock");
  const toolServer = new ToolServer(toolSocket, toolHost);
  toolServer.start();
  const runs = new RunLog(join(state, "runs.json"), undefined, () => push("runs.result", { runs: runs.list().slice(0, RUNS_SHOWN) }));
  const router = new Router(join(state, "router.json"));
  const failoverPolicy = new FailoverPolicy(join(state, "failover.json"));
  const failoverLimits = new Limits();
  // T-47: a read or write outside a workspace's own folder is remembered, shown to the user, and noted in the run log. It never blocks.
  const scopeLog = new ScopeLog();
  const agents: AgentManager = new AgentManager({
    onScope: (thread, tool, input, cwd) => {
      const b = scopeBreach(tool, input, cwd, deps.env);
      if (!b) return;
      const alarm = scopeLog.add(thread, b, tool);
      if (!alarm) return;
      runs.step(thread, `Reached outside its worktree: ${b.access} ${b.path}`, "failed", `${tool} touched a file that is not in this workspace's folder.`);
      push("scope.alarm", { alarm });
    },
    runs, router, prefsFile: join(state, "agent-prefs.json"), failover: { policy: failoverPolicy, limits: failoverLimits, heldFile: join(state, "agent-held.json") },
    onBlocked: (workspaceId, rule, line) => push("policy.blocked", { workspaceId, rule, line }),
    onLoad: () => { push("agent.load.result", agents.load()); pushFailover(false); },
    tools: { server: toolServer, command: mcpCommand ?? defaultMcpCommand(), socketPath: toolSocket, note },
    custom, providers, accounts, transcriptFile: join(state, "chats.json"), subagentsFile: join(state, "subagents.json"), rulesFile: join(state, "agent-rules.json"), attachDir: join(state, "attachments"), control,
    workspacePath: (id) => cwdOf(id),
    // Level per buddy; the floor lives in agents/rules.ts. A card nobody can answer is refused after a grace (never allowed).
    levelOf: (thread) => { const b = buddyOfThread(thread); return b ? workflows.levelFor(thread, registry.get(b)?.autonomy) : undefined; },
    canAnswer: () => clients.size > 0 || !!bridges?.state().bridges.some((b) => b.running) || (() => { const r = remote?.state(); return !!r && !!r.listening && r.devices.length > 0; })(),
    ...(orphanMs !== undefined ? { orphanMs: orphanMs } : {}),
    ...(askTimeoutMs !== undefined ? { askTimeoutMs: askTimeoutMs } : {}),
    persona: (thread) => { const b = buddyOfThread(thread); return b ? personaFor(registry.get(b)) : null; },
    defaults: (thread) => { const b = registry.get(thread); return b?.provider ? { engine: b.provider, model: b.model } : null; },
    engine: async (id) => (await row(id)).status,
    push: (workspaceId, event) => { if (rooms.threadInfo(workspaceId)) rooms.onEvent(workspaceId, event, { seq: eventLog.append(workspaceId, event), epoch: eventLog.epoch }); else push("agent.event", { workspaceId, event, seq: eventLog.append(workspaceId, event), epoch: eventLog.epoch }); { const mine = routineRunner.owns(workspaceId); routineRunner.observe(workspaceId, event); if (!mine) notifyAgent(workspaceId, event); } workflows.observe(workspaceId, event); races?.observe(workspaceId, event); remote?.observe(workspaceId, event); bridges?.observe(workspaceId, event); automations.onAgentEvent(workspaceId, event); },
    context: (thread) => { const b = buddyOfThread(thread); if (!b) return null; return [notes.prompt(ABOUT_ME, 400, true), notes.prompt(b), skills.prompt(b)].filter(Boolean).join("\n\n") || null; },
    connectors: (thread) => { const b = buddyOfThread(thread); return b ? connectors.forBuddy(b) : []; },
    onTurnStart: (ws, turnId, prompt) => turnDiffs.begin(ws, turnId, prompt),
    onTurnEnd: async (ws, turnId) => { const t = turnId ? await turnDiffs.end(ws, turnId) : null; if (t) push("turn.diff.updated", { id: ws, turn: t }); },
    afterTurn: (ws) => { races?.turnEnded(); void flushQueuedReview(ws); },
    // Files are saved before your message reaches the agent. Only Belay's own worktrees have checkpoints; a buddy chat or Local workspace has none.
    beforeTurn: async (ws, turnId, text) => {
      if (!workspaces.managed(ws).ok) return;
      const c = await checkpoints.take(ws, text, "turn", turnId);
      if (c.ok) { const l = await checkpoints.list(ws); if (l.ok) push("checkpoint.list.result", { id: ws, checkpoints: l.value }); }
    },
    env: deps.env, home: deps.home, spawn, maxRunning: maxAgents,
    stateFile: join(stateDir ?? dirname(socketPath), "agent-sessions.json"),
  });
  const failoverState = () => ({
    type: "failover.state" as const, config: failoverPolicy.get(), limits: failoverLimits.rows(),
    paused: agents.heldList().map((h) => ({ workspaceId: h.workspaceId, engine: h.engine, preview: h.text.replace(/\s+/g, " ").slice(0, 120), resumesAt: new Date(h.resumeAt).toISOString() })),
  });
  // Held messages and limits change under the agent manager; the shell's Settings and Usage pages hear of it here (only when it changed).
  let lastFailover = "";
  function pushFailover(force: boolean) {
    const st = failoverState(), j = JSON.stringify(st);
    if (!force && j === lastFailover) return;
    lastFailover = j;
    push("failover.state", st);
  }
  races = new Races({ workspaces, agents, file: join(state, "races.json"), env: deps.env, push: (race) => push("race.updated", { race }) });
  agents.onStop = (thread) => { computer.revoke(thread); queuedReviews.delete(thread); };
  const rooms: Rooms = new Rooms({
    file: join(state, "rooms.json"),
    buddyName: (id) => registry.get(id)?.name ?? null,
    send: async (thread, text, run) => agents.send({ workspaceId: thread, text, engine: run.engine, model: run.model, mode: run.mode, effort: run.effort, account: run.account }),
    stop: (thread) => { agents.stop(thread); },
    approve: (thread, approvalId, optionId) => agents.approve(thread, approvalId, optionId),
    push: (type, data) => push(type, data),
    route: (text, members, level) => {
      const cands = members.map((id) => registry.get(id)).filter((b): b is NonNullable<typeof b> => !!b).map((b) => ({ buddy: b.id, name: b.name, job: b.job, description: b.description, autonomy: b.autonomy }));
      return autoRoute(text, cands, level, modelRouter(testDeps));
    },
  });
  const reports = new Reports(join(state, "reports"));
  const reportsNow = () => ({ reports: reports.list(), dir: reports.dir });
  const reminders = new Reminders({
    file: join(state, "reminders.json"),
    fire: (reminder) => push("reminders.fired", { reminder }),
    changed: () => push("reminders.result", { reminders: reminders.list() }),
  });
  reminders.tick();
  const vault = new Vault(join(state, "vault.json"), join(state, "vault.key"), undefined, secrets);
  toolHost.redact = (t) => vault.redact(t);
  toolHost.add(
    ...vaultTools({ vault, browser }),
    ...skillTools({ skills, buddyOf: buddyOfThread }),
    ...toolkitTools({ web: new Web(), reports, reminders, wrote: () => push("reports.result", reportsNow()) }),
    ...buddyTools({
      notes, buddyOf: buddyOfThread, rooms, proposed: (proposal) => push("notes.proposal", { proposal }),
      suggest: (by, goal, step) => {
        const r = suggestions.propose(by, goal, step);
        if (r.ok) push("suggestion.result", { suggestions: suggestions.list() });
        return r.ok ? { ok: true } : r;
      },
      make: (by, name, job, context) => {
        const taken = (n: string) => { const id = slug(n); return id.length < 2 || id.startsWith("ws-") || id === "about-me" || !!registry.get(id); };
        // Characters cycle; a repeat only gets a new name (ADR 0027).
        const sprite = SPRITES.filter((x) => x !== "beepo")[registry.buddies.length % (SPRITES.length - 1)]!;
        const made = registry.create(by, { name: freeName(name, taken), sprite, job });
        if (!made.ok) return made;
        push("crew.created", { buddy: made.value, by });
        push("crew.roster", roster());
        for (const line of context) notes.add(made.value.id, "fact", line, true);
        return { ok: true, name: made.value.name, id: made.value.id };
      },
    }),
    ...helperTools({ agents, workspaces, created: (workspace) => push("workspace.updated", { workspace }) }),
    ...terminalTools({ terminals, cwdOf, wake: (t, text) => agents.wake(t, text) }),
    ...browserTools({ browser, pane, devUrl: (t) => devs.urlOf(t) }),
    ...loopTools({ devs, terminals, browser, pane, cwdOf }),
    ...computerTools({ computer }),
    ...gitTools({ workspaces, flow }),
  );
  /** Archive and let go of what the workspace held (shells, browser tab, Mac lease): one path for the app and the command line. */
  const archiveWs = async (id: string, removeWorktree: boolean, force = false) => {
    const before = workspaces.workspace(id);
    if (before && !before.archived) await runTeardown(before, workspaces, terminals, deps.env);
    const r = await workspaces.archive(id, removeWorktree, force);
    if (r.ok) { checks.forget(id); scopeLog.forget(id); turnDiffs.forget(id); void checkpoints.forget(id).catch(() => {}); terminals.closeThread(id); void browser.closeTab(id); computer.revoke(id); eventLog.forget(id); push("workspace.updated", { workspace: r.value }); }
    return r;
  };
  // One-click worktrees (T-41) and the project policy (T-40, ADR 0052).
  const worktreeKit = new WorktreeKit({ ws: workspaces, git: gitRun, archive: (id, rm, force) => archiveWs(id, rm, force), agentOf: (id) => ({ buddy: buddyOfThread(id) ?? workspaces.workspace(id)?.buddy ?? "", running: agents.isRunning(id) }) });
  // Checks panel (T-42), fan-out, recipes and merge-back (T-47).
  const checks = new ChecksService({
    folder: (id) => { const w = workspaces.live(id); return w.ok ? w.value.path : null; },
    push: (type, data) => push(type, data),
    refuse: (command, cwd) => policyDeny("Bash", { command }, cwd)?.reason ?? null,
    fingerprint: async (cwd) => (await gitRun(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd)).stdout,
  });
  const fanouts = new Fanouts({
    file: join(stateDir ?? dirname(socketPath), "fanouts.json"), ws: workspaces, git: gitRun, scope: scopeLog,
    send: (r) => agents.send({ workspaceId: r.workspaceId, engine: r.engine as never, text: r.text, mode: r.mode }, { queue: true }),
    stateOf: (id) => agents.state(id),
    discard: (id) => archiveWs(id, true, true),
  });
  const mergeBack = new MergeBack({
    ws: workspaces, git: gitRun,
    checks: async (dir) => Promise.all(detectChecks(dir).map((d) => runCheck(d, dir, realExec, { refuse: (c) => policyDeny("Bash", { command: c }, dir)?.reason ?? null }))),
  });
  const policyResult = (projectId: string) => {
    const p = workspaces.project(projectId);
    if (!p) return null;
    const l = loadPolicy(p.path);
    return { type: "policy.result", projectId, found: l.file !== null, file: l.file, policy: l.policy, error: l.error ?? null, line: describePolicy(l) };
  };
  const board = new Board({ stateDir: stateDir ?? dirname(socketPath), ws: workspaces, run: gitRun, archive: archiveWs });
  const cli = new CliService({ askMs: askTimeoutMs, workspaces, agents, engines: rows, archive: archiveWs, created: (workspace) => push("workspace.updated", { workspace }), push: (type, data) => push(type, data), terminals, listPorts: (id) => ports.list(id), openScript: (w, name) => openScript(w, name, workspaces, terminals, deps.env) });
  // Workflows and `belay orchestrate` workers (ADR 0048). A worker is a thread of its own at its buddy's level; approval steps are the normal cards.
  const workflows: Workflows = new Workflows({
    file: join(state, "workflows.json"),
    buddy: (id) => { const b = registry.get(id); return b ? { name: b.name, level: b.autonomy } : null; },
    send: async (thread, buddy, text) => {
      const r = await agents.send({ workspaceId: thread, engine: (registry.get(buddy)?.provider ?? "claude") as AgentId, text, failover: true });
      return r.ok ? { ok: true } : { ok: false, why: r.why };
    },
    stop: (thread) => { agents.stop(thread); },
    ask: (title, detail, signal) => cli.confirm(title, detail, signal),
    push: (type, data) => push(type, data),
  });
  // Paired devices (ADR 0041): the network listener is off unless the user turned it on (or started `--headless --listen`).
  remote = new RemoteService({
    stateDir: state, override: remoteOverride,
    workspaces: () => cli.workspaces(false).map((w) => ({ id: w.id, title: w.title, project: w.project, branch: w.branch, state: w.state, waiting: w.waiting })),
    approve: (ws, id, option) => agents.approve(ws, id, option),
    changed: () => push("remote.state", remote.state()),
  });
  bridges = new Bridges({
    file: join(state, "bridges.json"), ...bridgesOptions,
    answer: (w, id, o) => remote.answer(w, id, o),
    status: () => { const l = cli.workspaces(false); return `${l.length} open workspace${l.length === 1 ? "" : "s"}: ${l.filter((w) => w.state === "working").length} working, ${l.filter((w) => w.state === "blocked").length} waiting for you.`; },
    changed: () => push("bridges.state", bridges!.state()),
  });
  const logins = new Logins({
    dir: state, env: deps.env, secrets, fetch: oauth?.fetch, open: openUrl, gh: ghRun, ghLogin: oauth?.ghLogin ?? realGhLogin(deps.env, deps.home, ghDirs), timeoutMs: oauth?.timeoutMs,
    bridges: bridges, linear: { get connected() { return linearKey.connected; }, set: (k) => linearKey.set(k), clear: () => linearKey.clear() },
    changed: () => { void logins.list().then((l) => push("logins.result", { logins: l })); },
  });
  logins.startTimer();
  const plugins = new Plugins({ stateDir: state, home: hooksHome ?? deps.home });
  const hooks = hooksPath ?? join(state, "hooks.sock");
  const automations: Automations = new Automations({
    file: join(state, "automations.json"), socketPath: hooks, notify,
    exec: {
      // An automation's workspace belongs to beepo, so a question it raises lights the same needs-you the rest of Belay uses.
      createWorkspace: async (projectId, title) => {
        const r = await workspaces.createWorkspace(projectId, title, "beepo");
        if (r.ok) { runSetup(r.value, workspaces, terminals, deps.env); push("workspace.updated", { workspace: r.value }); }
        return r.ok ? { ok: true, value: r.value.id } : r;
      },
      projectAlive: (id) => workspaces.list().projects.some((p) => p.id === id),
      workspaceAlive: (id) => { const w = workspaces.workspace(id); return !!w && !w.archived; },
      send: (a) => agents.send({ workspaceId: a.workspaceId, engine: a.engine, text: a.text, model: a.model, mode: a.mode }),
      stop: (id) => agents.stop(id),
      changed: async (id) => { const r = await workspaces.status(id); return r.ok ? r.value.files.map((f) => f.path) : []; },
      cwdOf: (t) => t.kind === "project" ? workspaces.list().projects.find((p) => p.id === t.projectId)?.path : workspaces.workspace(t.workspaceId)?.path,
      emit: (type, data) => push(type, data),
    },
  });
  automations.syncWatchers();
  const webhook = startWebhook(automations, hooks);
  const roster = () => ({ buddies: registry.buddies, states: Object.fromEntries(registry.buddies.map((b) => [b.id, "idle"])), notes: talk.notes() });
  const world = async (): Promise<M.World> => ({ engineReady: (await rows()).some((r) => r.status.auth === "signed-in"), tradingEnabled: false, now: new Date() });
  const put = (t: Task) => {
    tasks.set(t.id, t);
    // Finished tasks are forgotten oldest first, so a long-running core (or a noisy routine) can't grow without bound.
    for (const [id, old] of tasks) { if (tasks.size <= MAX_TASKS) break; if (["done", "stopped", "failed", "blocked"].includes(old.status)) tasks.delete(id); }
    saveTasks(tasksFile, tasks);
    push("task.updated", { task: t });
    notifyTask(t);
    return t;
  };
  const routineRuns = new RoutineRuns(join(dataDir, "routine-runs.json"));
  const routineState = () => ({
    routines: routines.all,
    nextRun: Object.fromEntries(routines.all.map((r) => [r.id, routines.next(r)?.toISOString() ?? null])),
    when: Object.fromEntries(routines.all.map((r) => [r.id, routines.words(r)])),
    activity: routineRunner.activity(),
  });
  /** A routine's time came (or you pressed Run now): its goal goes to the buddy as a chat turn and the run is recorded (T-08). */
  // Failure marks and mutes left for routines or automations deleted before this fix (or while belayd was off) go now.
  notifyPolicy.prune(new Set([...routines.all.map((r) => r.id), ...automations.state().automations.map((a) => a.id)]));
  routines.onRemove = (id) => { routineRunner.forget(id); notifyPolicy.forgetRoutine(id); };
  const routineRunner: RoutineRunner = new RoutineRunner({
    now: () => new Date(), routines, runs: routineRuns,
    send: async (thread, text) => {
      const b = registry.get(thread);
      const r = await agents.send({ workspaceId: thread, engine: (b?.provider ?? "claude") as AgentId, text, failover: true });
      return r.ok ? { ok: true } : { ok: false, why: r.why, full: r.full };
    },
    busy: (thread) => agents.isRunning(thread) || agents.state(thread).state === "blocked",
    fresh: (thread) => agents.useSession(thread, null),
    lines: (thread) => agents.transcripts.lines(thread).length,
    sessionId: (thread) => agents.sessionIdOf(thread),
    cost: (thread) => runs.list(thread)[0]?.cost ?? null,
    name: (buddy) => registry.get(buddy)?.name ?? "A Crew buddy",
    notify: (c) => { const n = notify(c); if (n) void bridges?.text(n, c.buddy); },
    changed: () => push("crew.routines", routineState()),
    emit: (run) => push("crew.routine.run", { run }),
  });
  // Every task ends: a clock enforces the time limit and starts due routines while the core runs.
  const clock = setInterval(() => {
    for (const t of tasks.values()) { const n = M.tick(t, new Date()); if (n !== t) put(n); }
    void automations.tick().catch(() => {});
    routineRunner.tick();
  }, tickMs);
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
    if (!parsed.success) {
      // Say which of the two it is: a type nobody serves, or a known type whose fields are wrong (the first problem, never the value itself).
      const known = (ShellRequest.options as { shape: { type: { value: string } } }[]).some((o) => o.shape.type.value === env.type);
      const first = parsed.error.issues[0];
      return send(s, env.id, "error", { type: "error", message: known ? `invalid request ${env.type.slice(0, 64)}: ${first ? `${first.path.join(".") || "request"} ${first.message}`.slice(0, 200) : "bad fields"}` : `unknown request ${env.type.slice(0, 64)}` });
    }
    const req = parsed.data;
    const refuseRace = (why: string) => send(s, env.id, "race.refused", { type: "race.refused", why });
    const refuse = (why: string) => send(s, env.id, "workspace.refused", { type: "workspace.refused", why });
    const roomNo = (sock: typeof s, id: string, why: string) => send(sock, id, "room.refused", { type: "room.refused", why });
    const noteNo = (why: string) => push("notes.refused", { why });
    const browserView = async (workspaceId: string, sock: Parameters<typeof send>[0], id: string) => {
      const info = await browser.info(workspaceId);
      let png: string | null = null;
      if (info) { try { png = await browser.screenshot(await browser.tab(workspaceId)); } catch { /* no picture */ } }
      return send(sock, id, "browser.view.result", { type: "browser.view.result", workspaceId, url: info?.url ?? null, title: info?.title ?? null, png });
    };
    const notesNow = (buddy: string, to?: typeof s, id?: string) => {
      const data = { type: "notes.result", buddy, notes: notes.list(buddy), proposals: notes.proposals(buddy), budgetTokens: DEFAULT_BUDGET_TOKENS };
      return to ? send(to, id ?? "", "notes.result", data) : push("notes.result", data);
    };
    switch (req.type) {
      case "ping": return send(s, env.id, "pong", { type: "pong" });
      case "notify.get": return send(s, env.id, "notify.settings", { type: "notify.settings", settings: notifyPolicy.settings });
      case "notify.set": notifyPolicy.set(req.settings); return push("notify.settings", { settings: notifyPolicy.settings });
      case "doctor.run": {
        // This process is the engine that is answering, so "does belayd answer" is yes; everything else is read fresh.
        const checks = await runDoctor({ deps, socket: socketPath, stateDir: state, defaultStateDir: pathsFor(osId(), deps.home, deps.env).appDir, tcpOpen: realTcpOpen, belayAnswers: async () => true, env: deps.env });
        const r = renderDoctor(checks);
        return send(s, env.id, "doctor.result", { type: "doctor.result", checks, failed: r.failed, warned: r.warned, summary: r.text.at(-1) ?? "" });
      }
      case "notify.reply": {
        // Same path as typing in the chat: the agent that thread already uses, a message over the limit waits for a place.
        const engine = (agents.engineFor(req.workspaceId) ?? registry.get(req.workspaceId)?.provider ?? "claude") as AgentId;
        const r = await agents.send({ workspaceId: req.workspaceId, engine, text: req.text, failover: true }, { queue: true });
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why, ...(r.errorKind ? { errorKind: r.errorKind } : {}) });
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "notify.focus": notifyPolicy.setFocus({ appFocused: req.appFocused, workspaceId: req.workspaceId }, s); return;
      case "notify.never": notifyPolicy.never(req.text); return push("notify.settings", { settings: notifyPolicy.settings });
      case "notify.tell": notifyPolicy.tell(req.text); return push("notify.settings", { settings: notifyPolicy.settings });
      case "notify.stop-routine":
        notifyPolicy.muteRoutine(req.routineId);
        automations.setEnabled(req.routineId, false);
        return push("notify.settings", { settings: notifyPolicy.settings });
      case "plugin.list": return send(s, env.id, "plugin.state", { type: "plugin.state", plugins: plugins.state() });
      case "plugin.preview": {
        const r = await plugins.preview({ source: req.source, id: req.id, agents: req.agents });
        return r.ok ? send(s, env.id, "plugin.preview.result", { type: "plugin.preview.result", plan: r.value }) : send(s, env.id, "plugin.refused", { type: "plugin.refused", why: r.why });
      }
      case "plugin.install": case "plugin.enable": case "plugin.disable": case "plugin.remove": {
        const r = req.type === "plugin.install" ? await plugins.install(req.source, req.planId, req.agents)
          : req.type === "plugin.enable" ? plugins.enable(req.id, req.agent, req.planId)
          : req.type === "plugin.disable" ? plugins.disable(req.id, req.agent) : plugins.remove(req.id);
        return r.ok ? push("plugin.state", { plugins: r.value }) : send(s, env.id, "plugin.refused", { type: "plugin.refused", why: r.why });
      }
      case "bridges.state.get": return send(s, env.id, "bridges.state", bridges!.state());
      case "bridges.configure": bridges!.configure(req.kind, req.enabled, req.token, req.allow); return push("bridges.state", bridges!.state());
      case "bridges.token.clear": bridges!.clearToken(req.kind); return;
      case "bridges.buddy.set": bridges!.setBuddy(req.buddy, req.off); return;
      case "bridges.test": await bridges!.test(req.kind); return;
      case "remote.state.get": return send(s, env.id, "remote.state", remote.state());
      case "remote.config.set": remote.configure({ enabled: req.enabled, host: req.host, port: req.port }); return push("remote.state", remote.state());
      case "remote.pair.start": remote.startPairing(); return push("remote.state", remote.state());
      case "remote.device.revoke": remote.revoke(req.id); return push("remote.state", remote.state());
      case "cli.status": return send(s, env.id, "cli.status.result", { type: "cli.status.result", protocol: 1, ...(await cli.status()) });
      case "cli.agents": return send(s, env.id, "cli.agents.result", { type: "cli.agents.result", ...(await cli.agents()) });
      case "cli.workspaces": return send(s, env.id, "cli.workspaces.result", { type: "cli.workspaces.result", workspaces: cli.workspaces(req.archived) });
      case "cli.workspace.create": case "cli.workspace.archive": {
        const r = req.type === "cli.workspace.create" ? await cli.create(req.project, req.title, req.base) : await cli.archive(req.workspace, req.removeWorktree);
        return r.ok ? send(s, env.id, "cli.workspace.result", { type: "cli.workspace.result", workspace: r.value }) : send(s, env.id, "cli.refused", { type: "cli.refused", code: r.code, why: r.why });
      }
      case "cli.send": {
        const r = await cli.send(req.workspace, req.text, req.agent);
        return r.ok ? send(s, env.id, "cli.send.result", { type: "cli.send.result", workspaceId: r.value.id, state: r.value.state }) : send(s, env.id, "cli.refused", { type: "cli.refused", code: r.code, why: r.why });
      }
      case "cli.wait": {
        // A closed connection stops the wait, so an abandoned `belay wait` leaves nothing polling.
        const ac = new AbortController();
        const gone = waiters.get(s) ?? new Set<AbortController>();
        gone.add(ac); waiters.set(s, gone);
        const r = await cli.wait(req.workspace, req.until, req.timeoutSeconds, ac.signal);
        gone.delete(ac);
        if (ac.signal.aborted) return;
        return r.ok ? send(s, env.id, "cli.wait.result", { type: "cli.wait.result", workspaceId: r.value.id, outcome: r.value.outcome, state: r.value.state, waiting: r.value.waiting, changed: r.value.changed }) : send(s, env.id, "cli.refused", { type: "cli.refused", code: r.code, why: r.why });
      }
      case "cli.terminals": case "cli.terminal.read": case "cli.terminal.send": case "cli.ports": case "cli.script.run": case "cli.replies": {
        const no = (r: { code: string; why: string }) => send(s, env.id, "cli.refused", { type: "cli.refused", code: r.code, why: r.why });
        if (req.type === "cli.terminals") { const r = cli.terminals(req.workspace); return r.ok ? send(s, env.id, "cli.terminals.result", { type: "cli.terminals.result", workspaceId: r.value.id, terminals: r.value.rows }) : no(r); }
        if (req.type === "cli.terminal.read") { const r = cli.readTerminal(req.workspace, req.id, req.lines); return r.ok ? send(s, env.id, "cli.terminal.read.result", { type: "cli.terminal.read.result", id: req.id, ...r.value }) : no(r); }
        if (req.type === "cli.terminal.send") { const r = await cli.sendTerminal(req.workspace, req.id, req.text, req.enter); return r.ok ? send(s, env.id, "cli.terminal.send.result", { type: "cli.terminal.send.result", id: r.value.id }) : no(r); }
        if (req.type === "cli.ports") { const r = await cli.ports(req.workspace); return r.ok ? send(s, env.id, "cli.ports.result", { type: "cli.ports.result", workspaceId: r.value.id, ports: r.value.ports.map((p) => ({ port: p.port, pid: p.pid, process: p.process, label: p.label })) }) : no(r); }
        if (req.type === "cli.script.run") { const r = await cli.runScript(req.workspace, req.name); return r.ok ? send(s, env.id, "cli.script.run.result", { type: "cli.script.run.result", workspaceId: r.value.id, name: r.value.name, terminalId: r.value.terminalId }) : no(r); }
        const r = cli.replies(req.workspace, req.last);
        return r.ok ? send(s, env.id, "cli.replies.result", { type: "cli.replies.result", workspaceId: r.value.id, replies: r.value.replies }) : no(r);
      }
      case "cli.answer": cli.answer(req.id, req.allow); return;
      // ---- workflows and orchestrate workers (ADR 0048). Starting anything raises a card first; no answer is a no. ----
      case "workflow.list": return send(s, env.id, "workflow.list.result", { type: "workflow.list.result", runs: workflows.list() });
      case "workflow.get": { const r = workflows.get(req.id); return r ? send(s, env.id, "workflow.get.result", { type: "workflow.get.result", run: r }) : send(s, env.id, "workflow.refused", { type: "workflow.refused", code: "missing", why: "no such workflow run" }); }
      case "workflow.cancel": { const r = workflows.cancel(req.id); return r.ok ? send(s, env.id, "workflow.get.result", { type: "workflow.get.result", run: r.value }) : send(s, env.id, "workflow.refused", { type: "workflow.refused", code: r.code, why: r.why }); }
      case "workflow.start": case "orchestrate.spawn": {
        const refuse = (code: "denied" | "invalid" | "missing", why: string) => send(s, env.id, "workflow.refused", { type: "workflow.refused", code, why });
        let title: string, detail: string;
        if (req.type === "workflow.start") {
          const p = parseWorkflow(req.text, req.format);
          if (!p.ok) return refuse("invalid", p.why);
          title = `A command-line tool wants to run the workflow "${p.def.name}"`;
          detail = `${p.def.steps.length} steps: ${p.def.steps.map((x) => x.type).join(", ")}. Each buddy keeps its own approval level.`;
        } else {
          title = `A command-line tool wants to start ${req.workers.length} buddy worker${req.workers.length === 1 ? "" : "s"}`;
          detail = req.workers.map((w) => `${registry.get(w.buddy)?.name ?? w.buddy}${w.level ? ` (at most ${w.level})` : ""}: ${w.prompt.replace(/\s+/g, " ").slice(0, 80)}`).join("; ");
        }
        const a = await cli.confirm(title, detail);
        if (!a.allow) return refuse("denied", "not allowed: the person said no, or did not answer in time");
        const r = req.type === "workflow.start" ? workflows.start(req.text, req.format) : workflows.spawn(req.workers);
        return r.ok ? send(s, env.id, "workflow.started", { type: "workflow.started", runs: Array.isArray(r.value) ? r.value : [r.value] }) : refuse(r.code, r.why);
      }
      case "workflow.wait": {
        const ac = new AbortController();
        const gone = waiters.get(s) ?? new Set<AbortController>();
        gone.add(ac); waiters.set(s, gone);
        const r = await Promise.race([workflows.wait(req.ids, req.timeoutSeconds * 1000), new Promise<null>((res) => ac.signal.addEventListener("abort", () => res(null)))]);
        gone.delete(ac);
        if (!r) return;
        return send(s, env.id, "workflow.wait.result", { type: "workflow.wait.result", runs: r.runs, timedOut: r.timedOut });
      }
      case "sessions.list": return send(s, env.id, "sessions.result", sessionsResult());
      case "sessions.seen": sessionStore.seen(req.id); return;
      case "sessions.dismiss": sessionStore.dismiss(req.id); return;
      case "sessions.hold":
        gateway.hold.enabled = req.enabled;
        if (req.seconds) gateway.hold.seconds = req.seconds;
        return push("sessions.result", sessionsResult());
      case "sessions.answer":
        // Only this request, from you, can allow. A deny carries only your own words.
        if (!gateway.answer(req.requestId, req.decision, req.message)) return push("hooks.refused", { why: "That question is no longer waiting. The agent asks in its own terminal." });
        return;
      case "hooks.status": return send(s, env.id, "hooks.status.result", { type: "hooks.status.result", agents: hookStates(), shim: (shim ?? defaultShim()).join(" "), socket: gateway.socketPath });
      case "hooks.preview": {
        const r = previewHooks(hookTargetsNow()[req.agent], req.action);
        if (!r.ok) return send(s, env.id, "hooks.refused", { type: "hooks.refused", why: r.why });
        return send(s, env.id, "hooks.preview.result", { type: "hooks.preview.result", agent: req.agent, action: req.action, path: r.path, changed: r.changed, diff: r.diff, digest: r.digest });
      }
      case "hooks.install": case "hooks.uninstall": {
        const r = applyHooks(hookTargetsNow()[req.agent], req.type === "hooks.install" ? "install" : "uninstall", req.expect);
        if (!r.ok) return send(s, env.id, "hooks.refused", { type: "hooks.refused", why: r.why });
        return push("hooks.changed", { agents: hookStates() });
      }
      case "engines.insight": return send(s, env.id, "engines.insight.result", { type: "engines.insight.result", insight: await insight(req.id, req.refresh === true) });
      case "agent.send": {
        // From the shell a message over the limit waits for a place instead of being refused.
        const r = await agents.send({ ...req, failover: true }, { queue: true });
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why, ...(r.errorKind ? { errorKind: r.errorKind } : {}) });
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "agent.steer": {
        const { type: _t, ...rest } = req;
        const r = await agents.steer(rest);
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why });
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "agent.steer.drop": agents.steering.drop(req.workspaceId, req.id); return send(s, env.id, "pong", { type: "pong" });
      case "agent.commands": return send(s, env.id, "agent.commands.result", { type: "agent.commands.result", workspaceId: req.workspaceId, items: await agents.commands(req.workspaceId) });
      case "agent.files": return send(s, env.id, "agent.files.result", { type: "agent.files.result", workspaceId: req.workspaceId, query: req.query, items: await agents.files(req.workspaceId, req.query) });
      case "context.breakdown": return send(s, env.id, "context.breakdown.result", { type: "context.breakdown.result", breakdown: await agents.contextBreakdown(req.id) });
      case "agent.context": await agents.context(req.workspaceId); return send(s, env.id, "pong", { type: "pong" });
      case "agent.sessions": return send(s, env.id, "agent.sessions.result", { type: "agent.sessions.result", workspaceId: req.workspaceId, sessions: agents.sessionsOf(req.workspaceId) });
      case "agent.session.use": {
        const r = agents.useSession(req.workspaceId, req.sessionId);
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why });
        push("agent.sessions.result", { workspaceId: req.workspaceId, sessions: agents.sessionsOf(req.workspaceId) });
        return push("agent.history.result", { workspaceId: req.workspaceId, lines: agents.transcripts.lines(req.workspaceId) });
      }
      case "agent.replay": return send(s, env.id, "agent.replay.result", { type: "agent.replay.result", workspaceId: req.workspaceId, ...eventLog.after(req.workspaceId, req.afterSeq, req.epoch) });
      case "agent.cards": return send(s, env.id, "agent.cards.result", { type: "agent.cards.result", cards: agents.cards() });
      case "agent.history": return send(s, env.id, "agent.history.result", { type: "agent.history.result", workspaceId: req.workspaceId, lines: agents.transcripts.lines(req.workspaceId) });
      case "agent.subagents": return send(s, env.id, "agent.subagents.result", { type: "agent.subagents.result", workspaceId: req.workspaceId, items: agents.subagents.list(req.workspaceId) });
      case "agent.switch": {
        const r = await agents.switchEngine(req.workspaceId, req.engine);
        if (!r.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: r.why });
        push("agent.sessions.result", { workspaceId: req.workspaceId, sessions: agents.sessionsOf(req.workspaceId) });
        return send(s, env.id, "agent.switch.result", { type: "agent.switch.result", workspaceId: req.workspaceId, engine: req.engine, from: r.from, summarised: r.summarised });
      }
      case "agent.rules": return send(s, env.id, "agent.event", { type: "agent.event", workspaceId: req.workspaceId, event: { kind: "rules", rules: agents.rulesOf(req.workspaceId) } });
      case "agent.rule.add":
        agents.addExactRule(req.workspaceId, req.command);
        return push("agent.event", { workspaceId: req.workspaceId, event: { kind: "rules", rules: agents.rulesOf(req.workspaceId) } });
      case "agent.rule.remove":
        agents.removeRule(req.workspaceId, req.ruleId);
        return push("agent.event", { workspaceId: req.workspaceId, event: { kind: "rules", rules: agents.rulesOf(req.workspaceId) } });
      case "agent.limit": agents.setMax(req.max); return send(s, env.id, "pong", { type: "pong" });
      case "agent.load": return send(s, env.id, "agent.load.result", { type: "agent.load.result", ...agents.load() });
      case "agent.resume.set": agents.setAutoResume(req.on); return send(s, env.id, "pong", { type: "pong" });
      case "usage.report": {
        const info = (thread: string) => {
          const w = workspaces.workspace(thread);
          if (w) return { title: w.title, project: workspaces.project(w.projectId)?.name ?? "" };
          const b = registry.get(buddyOfThread(thread) ?? "");
          return { title: b ? `Chat with ${b.name}` : thread, project: "" };
        };
        return send(s, env.id, "usage.report.result", { type: "usage.report.result", report: aggregate(runs.all(), req.days ?? 90, new Date(), info) });
      }
      case "usage.providers": return send(s, env.id, "usage.providers.result", { type: "usage.providers.result", providers: providerMeter(runs.all(), failoverLimits, agents.heldList()) });
      case "failover.get": return send(s, env.id, "failover.state", failoverState());
      case "failover.set": {
        const why = failoverPolicy.set(req.config);
        if (why) return send(s, env.id, "failover.refused", { type: "failover.refused", why });
        return pushFailover(true);
      }
      case "failover.cancel": agents.cancelHeld(req.workspaceId); return pushFailover(true);
      case "agent.fork": {
        const src = workspaces.workspace(req.workspaceId);
        if (!src || src.archived) return push("agent.refused", { workspaceId: req.workspaceId, why: "only a workspace can be forked, and not an archived one" });
        const all = agents.transcripts.lines(src.id);
        const at = findTurn(all, req.turn, req.expect);
        const lines = at === null ? null : linesUpToTurn(all, at);
        if (!lines) return push("agent.refused", { workspaceId: req.workspaceId, why: "that turn is not in the saved conversation" });
        const engine = req.engine ?? agents.engineFor(src.id) ?? "claude";
        const made = await workspaces.createWorkspace(src.projectId, (req.title?.trim() || `Fork of ${src.title}`).slice(0, 200), src.buddy, src.local ? undefined : src.branch, false);
        if (!made.ok) return push("agent.refused", { workspaceId: req.workspaceId, why: `could not make the new workspace: ${made.why}` });
        runSetup(made.value, workspaces, terminals, deps.env);
        agents.seedFork(made.value.id, lines, buildBriefing(lines, { fromTitle: src.title, fromEngine: agents.engineFor(src.id) ?? engine, toEngine: engine }));
        push("workspace.updated", { workspace: made.value });
        return send(s, env.id, "agent.fork.result", { type: "agent.fork.result", from: src.id, workspace: made.value, engine, turn: at! });
      }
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
      case "agents.registry.get": {
        const r = await acpList.get({ refresh: req.refresh });
        return send(s, env.id, "agents.registry.result", { type: "agents.registry.result", ...r });
      }
      case "agents.registry.add": {
        // The only place a registry command can run, and only after the user tapped Add on the exact line they were shown.
        const refuse = (why: string) => send(s, env.id, "agents.custom.refused", { type: "agents.custom.refused", why });
        const a = await acpList.find(req.id);
        if (!a) return refuse("That agent is not in the registry list. Reload the list and try again.");
        if (!a.command || !a.display) return refuse(`${a.name} is only offered as a download, which Belay does not install yet.`);
        if (req.command !== a.display) return refuse("The command changed since you looked at it. Reload the list and check it again.");
        const r = await custom.add(a.name, a.display);
        if (!r.ok) return refuse(r.why);
        return push("agents.custom.result", { agents: custom.list() });
      }
      case "agents.custom.remove": custom.remove(req.id); return push("agents.custom.result", { agents: custom.list() });
      case "tools.selection.get":
      case "tools.selection.set": {
        const sel = req.type === "tools.selection.set" ? toolSelections.set(req.buddy, req) : toolSelections.get(req.buddy);
        if (!sel) return push("tools.selection.refused", { why: "A tool name can only hold letters, numbers and _ . : - (and * at the end)." });
        return push("tools.selection.result", { buddy: req.buddy, ...sel, tools: toolHost.list().map((t) => t.name) });
      }
      case "tools.config.get": return send(s, env.id, "tools.config.result", { type: "tools.config.result", reaches: toolHost.enabled() });
      case "tools.config.set": {
        toolHost.setEnabled(req.reach, req.on);
        try { writeFileSync(toolsFile, JSON.stringify(toolHost.enabled()), { mode: 0o600 }); } catch { /* not remembered */ }
        if (!req.on && req.reach === "computer") computer.revoke();
        return push("tools.config.result", { reaches: toolHost.enabled() });
      }
      case "terminal.list": return send(s, env.id, "terminal.list.result", { type: "terminal.list.result", terminals: terminals.list(req.workspaceId).map((t) => ({ id: t.id, workspaceId: t.thread, name: t.name, cwd: t.cwd, exit: t.exit })) });
      case "terminal.read": {
        const t = terminals.get(req.id);
        return send(s, env.id, "terminal.read.result", { type: "terminal.read.result", id: req.id, text: t ? terminals.text(t, req.lines ?? 120).slice(-100_000) : "", exit: t?.exit ?? null });
      }
      case "terminal.close": terminals.close(req.id); return send(s, env.id, "pong", { type: "pong" });
      case "terminal.open": {
        const cwd = cwdOf(req.workspaceId);
        if (!cwd) return refuse("there is no folder for that conversation");
        let t: { id: string };
        try { t = terminals.open(req.workspaceId, cwd, req.name ?? "shell"); } catch (e) { return refuse(e instanceof Error ? e.message : "could not open a terminal"); }
        return send(s, env.id, "terminal.opened", { type: "terminal.opened", id: t.id, workspaceId: req.workspaceId });
      }
      case "terminal.layout.get": return send(s, env.id, "terminal.layout.result", { type: "terminal.layout.result", workspaceId: req.workspaceId, layout: termLayouts.get(req.workspaceId) });
      case "terminal.layout.set": termLayouts.set(req.workspaceId, req.layout); return send(s, env.id, "pong", { type: "pong" });
      case "terminal.attach": {
        const t = terminals.get(req.id);
        if (!t) return refuse("that terminal is gone");
        const mine = termViews.get(s) ?? new Map<string, () => void>();
        termViews.set(s, mine);
        mine.get(req.id)?.();
        const tap = terminals.tap(req.id, (data) => push1(s, "terminal.data", { type: "terminal.data", id: req.id, data }));
        if (!tap) return refuse("that terminal is gone");
        mine.set(req.id, tap.stop);
        return send(s, env.id, "terminal.replay", { type: "terminal.replay", id: req.id, data: tap.replay.slice(-250_000), exit: t.exit });
      }
      case "terminal.detach": termViews.get(s)?.get(req.id)?.(); termViews.get(s)?.delete(req.id); return send(s, env.id, "pong", { type: "pong" });
      case "terminal.resize": terminals.resize(req.id, req.cols, req.rows); return send(s, env.id, "pong", { type: "pong" });
      case "terminal.write": { const t = terminals.get(req.id); if (t && t.exit === null) t.pty.write(req.data); return send(s, env.id, "pong", { type: "pong" }); }
      case "browser.nav": {
        if (!browser.hasTab(req.workspaceId)) return send(s, env.id, "browser.refused", { type: "browser.refused", why: "no page is open for this chat yet" });
        try {
          const t = await browser.tab(req.workspaceId);
          if (req.action === "go") await browser.goto(t, checkUrl(req.url ?? "").toString());
          else await browser.eval(t, navScript(req.action));
        } catch (e) { return send(s, env.id, "browser.refused", { type: "browser.refused", why: e instanceof Error ? e.message.slice(0, 300) : "could not do that" }); }
        return browserView(req.workspaceId, s, env.id);
      }
      case "browser.view": return browserView(req.workspaceId, s, env.id);
      case "pane.result": { const { type: _t, ...r } = req; pane.result(r); return; }
      case "pane.control": pane.setControl(req.workspaceId, req.mode); return send(s, env.id, "pong", { type: "pong" });
      case "pane.state": return send(s, env.id, "pane.status", pane.state(req.workspaceId));
      case "computer.revoke": computer.revoke(req.workspaceId, "You stopped it"); return send(s, env.id, "pong", { type: "pong" });
      case "computer.control": {
        for (const t of req.workspaceId ? [req.workspaceId] : computer.threads()) { if (req.take) computer.takeControl(t); else await computer.handBack(t); }
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "agent.stopAll": return push("agent.stopAll.result", { stopped: agents.stopEverything() });
      case "agent.stop": agents.stop(req.workspaceId); return send(s, env.id, "pong", { type: "pong" });
      case "agent.approve":
        if (!agents.approve(req.workspaceId, req.approvalId, req.optionId)) return push("agent.refused", { workspaceId: req.workspaceId, why: "that question is no longer waiting" });
        return send(s, env.id, "pong", { type: "pong" });
      case "automation.list": return send(s, env.id, "automation.state", { type: "automation.state", ...automations.state() });
      case "automation.create": case "automation.update": {
        const r = req.type === "automation.create" ? automations.create(req.spec) : automations.update(req.id, req.spec);
        return r.ok ? undefined : send(s, env.id, "automation.refused", { type: "automation.refused", why: r.why });
      }
      case "automation.remove": automations.remove(req.id); notifyPolicy.forgetRoutine(req.id); return;
      case "automation.enable": { const r = automations.setEnabled(req.id, req.enabled); return r.ok ? undefined : send(s, env.id, "automation.refused", { type: "automation.refused", why: r.why }); }
      case "automation.run": {
        const r = await automations.trigger(req.id, "manual", "run now");
        return r.ok ? undefined : send(s, env.id, "automation.refused", { type: "automation.refused", why: r.why });
      }
      case "automation.stop": automations.stopRun(req.runId); return;
      case "automation.runs": return send(s, env.id, "automation.runs.result", { type: "automation.runs.result", id: req.id, runs: automations.runsOf(req.id) });
      case "automation.secret": {
        const i = automations.secretInfo(req.id);
        return i ? send(s, env.id, "automation.secret.result", { type: "automation.secret.result", ...i }) : send(s, env.id, "automation.refused", { type: "automation.refused", why: "that automation is gone" });
      }
      case "automation.deliveries": return send(s, env.id, "automation.deliveries.result", { type: "automation.deliveries.result", id: req.id, deliveries: automations.deliveriesOf(req.id) });
      case "automation.rotate": { const r = automations.rotate(req.id); if (!r.ok) return send(s, env.id, "automation.refused", { type: "automation.refused", why: r.why }); return send(s, env.id, "automation.secret.result", { type: "automation.secret.result", ...automations.secretInfo(req.id)! }); }
      case "automation.parse": {
        const p = parseWhen(req.text);
        if (!p.ok) return send(s, env.id, "automation.parse.result", { type: "automation.parse.result", text: req.text, ok: false, why: p.why });
        const t = { schedule: p.schedule, cron: p.cron };
        return send(s, env.id, "automation.parse.result", { type: "automation.parse.result", text: req.text, ok: true, ...t, words: describeTimed(t), next: nextTimed(t, new Date(), null)?.toISOString() ?? null });
      }
      case "providers.setup": return send(s, env.id, "providers.setup.result", { type: "providers.setup.result", providers: await setupList() });
      case "providers.test": return send(s, env.id, "providers.test.result", { type: "providers.test.result", test: await runTest(req.id, testDeps) });
      case "engines.list": return send(s, env.id, "engines.list.result", { type: "engines.list.result", engines: await rows() });
      case "crew.list":
        send(s, env.id, "crew.roster", { type: "crew.roster", ...roster() });
        return send(s, env.id, "crew.routines", { type: "crew.routines", ...routineState() });
      case "crew.routine.create": {
        if (!registry.get(req.buddy)) return send(s, env.id, "crew.refused", { type: "crew.refused", why: `${req.buddy} is not on your crew` });
        const r = routines.create(req.buddy, req.goal, req.schedule, { mode: req.mode, overlap: req.overlap, costCapUsd: req.costCapUsd, maxRunsPerDay: req.maxRunsPerDay });
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.routines", routineState());
      }
      case "crew.floor": return send(s, env.id, "crew.floor.result", { type: "crew.floor.result", lines: FLOOR.map((l) => ({ id: l.id, plain: l.plain })) });
      case "crew.routine.update": {
        const r = routines.update(req.id, { goal: req.goal, schedule: req.schedule, mode: req.mode, overlap: req.overlap, costCapUsd: req.costCapUsd, maxRunsPerDay: req.maxRunsPerDay });
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.routines", routineState());
      }
      case "crew.routine.parse": {
        const p = parseWords(req.text, new Date());
        return send(s, env.id, "crew.routine.parsed", p.ok ? { type: "crew.routine.parsed", text: req.text, ok: true, schedule: p.schedule, next: p.next.map((d) => d.toISOString()), say: p.say } : { type: "crew.routine.parsed", text: req.text, ok: false, next: [], why: p.why });
      }
      case "crew.routine.history": return send(s, env.id, "crew.routine.runs", { type: "crew.routine.runs", id: req.id ?? null, runs: routineRuns.list(req.id, req.limit) });
      case "crew.routine.remove": routines.remove(req.id); routineRunner.forget(req.id); notifyPolicy.forgetRoutine(req.id); return push("crew.routines", routineState());
      case "crew.routine.pause": routines.setPaused(req.id, req.paused); return push("crew.routines", routineState());
      case "crew.routine.runNow": { await routineRunner.runNow(req.id); return; }
      case "crew.buddy.create": {
        const r = registry.create(req.by, req.spec);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        push("crew.created", { buddy: r.value, by: req.by });
        return push("crew.roster", roster());
      }
      case "crew.buddy.autonomy": {
        const r = registry.setAutonomy(req.id, req.autonomy);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.roster", roster());
      }
      case "crew.buddy.update": {
        if (req.patch.folder && !isDir(req.patch.folder)) return send(s, env.id, "crew.refused", { type: "crew.refused", why: "that folder does not exist" });
        const r = registry.update(req.id, req.patch);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.roster", roster());
      }
      case "crew.description.history": return send(s, env.id, "crew.description.history.result", { type: "crew.description.history.result", id: req.id, versions: registry.descriptionHistory(req.id) });
      case "crew.description.restore": {
        const r = registry.restoreDescription(req.id, req.at);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        send(s, env.id, "crew.description.history.result", { type: "crew.description.history.result", id: req.id, versions: registry.descriptionHistory(req.id) });
        return push("crew.roster", roster());
      }
      case "crew.buddy.mark": {
        const r = registry.mark(req.id, { pinned: req.pinned, unread: req.unread, hidden: req.hidden });
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        return push("crew.roster", roster());
      }
      case "crew.buddy.duplicate": {
        const r = registry.duplicate(req.id);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        push("crew.created", { buddy: r.value, by: "you" });
        return push("crew.roster", roster());
      }
      case "crew.buddy.remove": {
        const r = registry.remove(req.by, req.id);
        if (!r.ok) return send(s, env.id, "crew.refused", { type: "crew.refused", why: r.why });
        for (const id of r.value) { rooms.forgetBuddy(id); notes.forget(id); suggestions.forget(id); skills.forgetBuddy(id); connectors.forgetBuddy(id); talk.forget(id); routines.removeFor(id); for (const t of tasks.values()) if (t.buddy === id) put(M.stop(t)); push("crew.removed", { id, by: req.by }); }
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
      case "room.remove": if (!rooms.remove(req.roomId)) roomNo(s, env.id, "that Crew room is gone"); return;
      case "room.member.add": { const r = rooms.addMember(req.roomId, req.buddy); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.member.remove": { const r = rooms.removeMember(req.roomId, req.buddy); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.member.mute": { const r = rooms.mute(req.roomId, req.buddy, req.muted); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.send": { const r = await rooms.userSays(req.roomId, req.text, req.run, { level: req.level, to: req.to }); return r.ok ? undefined : roomNo(s, env.id, r.why); }
      case "room.stop": rooms.stopAll(req.roomId); return;
      case "room.approve": if (!rooms.approve(req.roomId, req.buddy, req.approvalId, req.optionId)) roomNo(s, env.id, "that question is no longer waiting"); return;
      // ---- notes ----
      case "providers.list": return send(s, env.id, "providers.result", { type: "providers.result", providers: providers.list() });
      case "providers.add": { const r = await providers.add(req.name, req.kind, req.baseUrl, req.apiKey); return r.ok ? push("providers.result", { providers: providers.list() }) : send(s, env.id, "providers.refused", { type: "providers.refused", why: r.why }); }
      case "providers.refresh": { const r = await providers.refresh(req.id); return r.ok ? push("providers.result", { providers: providers.list() }) : send(s, env.id, "providers.refused", { type: "providers.refused", why: r.why }); }
      case "providers.remove": { providers.remove(req.id); return push("providers.result", { providers: providers.list() }); }
      case "skills.list": return send(s, env.id, "skills.result", { type: "skills.result", skills: skills.list() });
      case "skills.templates": return send(s, env.id, "skills.templates.result", { type: "skills.templates.result", templates: TEMPLATES });
      case "skills.save": { const r = skills.save_({ id: req.id, name: req.name, description: req.description, body: req.body }); return r.ok ? push("skills.result", { skills: skills.list() }) : send(s, env.id, "skills.refused", { type: "skills.refused", why: r.why }); }
      case "skills.import": { const r = await skills.importFrom(req.source, { home: deps.home }); if (!r.ok) return send(s, env.id, "skills.refused", { type: "skills.refused", why: r.why }); push("skills.result", { skills: skills.list() }); return send(s, env.id, "skills.imported", { type: "skills.imported", added: r.value.added.map((x) => x.name), skipped: r.value.skipped.map((x) => ({ name: x.name.slice(0, 100), why: x.why.slice(0, 200) })) }); }
      case "skills.export": { const r = skills.exportTo(req.id, req.folder); return r.ok ? send(s, env.id, "skills.exported", { type: "skills.exported", id: req.id, path: r.value.path }) : send(s, env.id, "skills.refused", { type: "skills.refused", why: r.why }); }
      case "skills.delete": skills.remove(req.id); return push("skills.result", { skills: skills.list() });
      case "skills.enable": skills.enable(req.id, req.buddy, req.on); return push("skills.result", { skills: skills.list() });
      case "skills.revisions": return send(s, env.id, "skills.revisions.result", { type: "skills.revisions.result", id: req.id, revisions: skills.revisions(req.id) });
      case "skills.restore": { const r = skills.restore(req.id, req.n); return r.ok ? push("skills.result", { skills: skills.list() }) : send(s, env.id, "skills.refused", { type: "skills.refused", why: r.why }); }
      case "vault.list": return send(s, env.id, "vault.result", { type: "vault.result", entries: vault.list() });
      case "vault.save": { const r = vault.put(req.name, req.site, req.username, req.secret); return r.ok ? push("vault.result", { entries: vault.list() }) : send(s, env.id, "vault.refused", { type: "vault.refused", why: r.why }); }
      case "vault.delete": vault.remove(req.name); return push("vault.result", { entries: vault.list() });
      case "backup.export": {
        const r = exportBackup(state, req.password);
        if (!r.ok) return send(s, env.id, "backup.refused", { type: "backup.refused", why: r.why });
        try { writeFileSync(req.path, r.value.bytes, { mode: 0o600 }); } catch { return send(s, env.id, "backup.refused", { type: "backup.refused", why: "the backup could not be written there" }); }
        return send(s, env.id, "backup.done", { type: "backup.done", kind: "export", files: r.value.files, bytes: r.value.bytes.length, restartNeeded: false, undoDir: null });
      }
      case "backup.import": {
        let bytes: Buffer;
        try { bytes = readFileSync(req.path); } catch { return send(s, env.id, "backup.refused", { type: "backup.refused", why: "that file could not be read" }); }
        const opened = openBackup(bytes, req.password);
        if (!opened.ok) return send(s, env.id, "backup.refused", { type: "backup.refused", why: opened.why });
        const done = restoreBackup(state, opened.value);
        return send(s, env.id, "backup.done", { type: "backup.done", kind: "import", files: done.written, bytes: bytes.length, restartNeeded: true, undoDir: done.undoDir });
      }
      case "buddy.pack.export": {
        const b = registry.get(req.buddy);
        if (!b) return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: "no such Crew buddy" });
        const mine = skills.forBuddy(b.id);
        const pack = buildPack(b, notes.list(b.id), mine);
        try { writeFileSync(req.path, JSON.stringify(pack, null, 1), { mode: 0o600 }); } catch { return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: "the file could not be written there" }); }
        return send(s, env.id, "buddy.pack.done", { type: "buddy.pack.done", kind: "export", buddy: b.id, name: b.name, notes: pack.notes.length, skills: pack.skills.length });
      }
      case "team.pack.preview":
      case "team.pack.install": {
        const refuse = (why: string) => send(s, env.id, "team.pack.refused", { type: "team.pack.refused", why });
        let text: string;
        try { text = readFileSync(req.path, "utf8"); } catch { return refuse("that file could not be read"); }
        const p = parseTeam(text);
        if (!p.ok) return refuse(p.why);
        const taken = (n: string) => { const id = slug(n); return id.length < 2 || id.startsWith("ws-") || id === "about-me" || !!registry.get(id); };
        if (req.type === "team.pack.preview") {
          const pv = previewTeam(p.value.pack, taken);
          const room = routines.all.length + p.value.pack.buddies.reduce((n, b) => n + b.routines.length, 0);
          const warnings = [...p.value.warnings, ...(room > MAX_ROUTINES ? [`this adds routines past the limit of ${MAX_ROUTINES}: some will be skipped`] : [])];
          return send(s, env.id, "team.pack.preview.result", { type: "team.pack.preview.result", hash: p.value.hash, name: p.value.pack.name, description: p.value.pack.description, buddies: pv.buddies, warnings: warnings.slice(0, 100), diff: pv.diff.slice(0, 400) });
        }
        if (p.value.hash !== req.hash) return refuse("the file changed since you previewed it: preview it again");
        const done = installTeam(p.value.pack, {
          taken,
          createBuddy: (spec) => {
            const r = registry.create("you", spec);
            if (r.ok) push("crew.created", { buddy: r.value, by: "you" });
            return r;
          },
          addRoutine: (buddy, goal, schedule) => routines.create(buddy, goal, schedule),
          proposeNote: (buddy, t) => { const r = notes.propose(buddy, "howto", t); if (r.ok) push("notes.proposal", { proposal: r.value }); return r.ok; },
        });
        push("crew.roster", roster());
        push("crew.routines", routineState());
        return send(s, env.id, "team.pack.done", { type: "team.pack.done", kind: "install", ...done, skipped: done.skipped.slice(0, 100) });
      }
      case "team.pack.export": {
        const ids = req.buddies.length ? req.buddies : registry.buddies.filter((b) => b.id !== "beepo").map((b) => b.id);
        const missing = ids.filter((id) => !registry.get(id) || id === "beepo");
        if (missing.length) return send(s, env.id, "team.pack.refused", { type: "team.pack.refused", why: `${missing[0]} is not a Crew buddy you can share` });
        if (!ids.length) return send(s, env.id, "team.pack.refused", { type: "team.pack.refused", why: "there is no Crew buddy to share yet" });
        const picked = ids.map((id) => registry.get(id)!);
        const md = buildTeam(req.name ?? "My crew", picked.map((b) => ({ name: b.name, sprite: b.sprite, job: b.job, engine: b.engine, routines: routines.all.filter((r) => r.buddy === b.id).map((r) => ({ schedule: r.schedule, goal: r.goal })) })));
        try { writeFileSync(req.path, md, { mode: 0o600 }); } catch { return send(s, env.id, "team.pack.refused", { type: "team.pack.refused", why: "the file could not be written there" }); }
        const rc = picked.reduce((n, b) => n + routines.all.filter((r) => r.buddy === b.id && r.schedule.kind !== "once").length, 0);
        return send(s, env.id, "team.pack.done", { type: "team.pack.done", kind: "export", buddies: picked.length, routines: rc, notes: 0, skipped: [] });
      }
      case "buddy.template.list": return send(s, env.id, "buddy.template.result", { type: "buddy.template.result", templates: templateList() });
      case "buddy.template.use":
      case "buddy.pack.import": {
        let p: ReturnType<typeof parsePack>;
        if (req.type === "buddy.template.use") {
          const t = ROLE_TEMPLATES.find((x) => x.id === req.id);
          if (!t) return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: "that starting role does not exist" });
          p = { ok: true, value: t.pack };
        } else {
          let text: string;
          try { text = readFileSync(req.path, "utf8"); } catch { return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: "that file could not be read" }); }
          p = parsePack(text);
        }
        if (!p.ok) return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: p.why });
        const name = freeName(p.value.buddy.name, (n) => { const id = slug(n); return id.length < 2 || id.startsWith("ws-") || !!registry.get(id); });
        const made = registry.create("you", { name, sprite: (SPRITES as readonly string[]).includes(p.value.buddy.sprite) ? p.value.buddy.sprite : SPRITES[0]!, job: p.value.buddy.job, description: p.value.buddy.description });
        if (!made.ok) return send(s, env.id, "buddy.pack.refused", { type: "buddy.pack.refused", why: made.why });
        push("crew.created", { buddy: made.value, by: "you" });
        push("crew.roster", roster());
        let keptNotes = 0, keptSkills = 0;
        for (const n of p.value.notes.slice(0, 20)) { const r = notes.propose(made.value.id, n.kind, n.text); if (r.ok) { keptNotes++; push("notes.proposal", { proposal: r.value }); } }
        for (const sk of p.value.skills) {
          const r = skills.save_({ name: freeName(sk.name, (n) => skills.list().some((x) => x.name.toLowerCase() === n.toLowerCase())), description: sk.description, body: sk.body });
          if (r.ok) keptSkills++;
        }
        push("skills.result", { skills: skills.list() });
        return send(s, env.id, "buddy.pack.done", { type: "buddy.pack.done", kind: "import", buddy: made.value.id, name: made.value.name, notes: keptNotes, skills: keptSkills });
      }
      case "notes.import": {
        const r = importNotes(notes, req.buddy, req.text);
        for (const proposal of r.proposals) push("notes.proposal", { proposal });
        return send(s, env.id, "notes.import.result", { type: "notes.import.result", buddy: req.buddy, proposed: r.proposals.length, skipped: r.skipped });
      }
      case "reminders.list": return send(s, env.id, "reminders.result", { type: "reminders.result", reminders: reminders.list() });
      case "reminders.add": { const r = reminders.add(req.text, req.when); return r.ok ? undefined : send(s, env.id, "reminders.refused", { type: "reminders.refused", why: r.why }); }
      case "reminders.delete": reminders.remove(req.id); return;
      case "reminders.snooze": { const r = reminders.snooze(req.id, req.minutes); return r.ok ? undefined : send(s, env.id, "reminders.refused", { type: "reminders.refused", why: r.why }); }
      case "router.get": return send(s, env.id, "router.result", { type: "router.result", policy: router.get() });
      case "router.set": router.set(req.policy); return push("router.result", { policy: router.get() });
      case "router.preview": return send(s, env.id, "router.preview.result", { type: "router.preview.result", text: req.text.slice(0, 200), preview: router.preview(req.text) });
      case "runs.list": return send(s, env.id, "runs.result", { type: "runs.result", runs: runs.list(req.thread).slice(0, RUNS_SHOWN) });
      case "runs.delete": runs.remove(req.id); return send(s, env.id, "runs.result", { type: "runs.result", runs: runs.list().slice(0, RUNS_SHOWN) });
      case "runs.clear": runs.clear(req.thread); return send(s, env.id, "runs.result", { type: "runs.result", runs: runs.list().slice(0, RUNS_SHOWN) });
      case "reports.list": return send(s, env.id, "reports.result", { type: "reports.result", ...reportsNow() });
      case "reports.read": { const r = reports.read(req.name); return r.ok ? send(s, env.id, "reports.read.result", { type: "reports.read.result", name: req.name, ...r.value }) : send(s, env.id, "reports.refused", { type: "reports.refused", why: r.why }); }
      case "reports.delete": reports.remove(req.name); return push("reports.result", reportsNow());
      case "reports.path": { const r = reports.path(req.name); return r.ok ? send(s, env.id, "reports.path.result", { type: "reports.path.result", name: req.name, path: r.value }) : send(s, env.id, "reports.refused", { type: "reports.refused", why: r.why }); }
      case "suggestion.list": return send(s, env.id, "suggestion.result", { type: "suggestion.result", suggestions: suggestions.list() });
      case "suggestion.act": {
        const r = suggestions.act(req.id, req.action);
        if (!r.ok) return send(s, env.id, "suggestion.refused", { type: "suggestion.refused", why: r.why });
        return push("suggestion.result", { suggestions: suggestions.list() });
      }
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
      case "connectors.catalog": return send(s, env.id, "connectors.catalog.result", { type: "connectors.catalog.result", templates: ALL_TEMPLATES() });
      case "connectors.connect": {
        const r = connectors.connectTemplate(req.template);
        return r.ok ? push("connectors.result", { connectors: connectors.view() }) : send(s, env.id, "connectors.refused", { type: "connectors.refused", why: r.why });
      }
      case "connectors.signin": if (!connectors.get(req.id) || connectors.get(req.id)!.transport !== "http") return send(s, env.id, "connectors.refused", { type: "connectors.refused", why: "Only a connector with a web address can sign in." }); connectors.signIn(req.id); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.signin.cancel": connectors.cancelSignIn(req.id); return;
      case "connectors.signout": await connectors.signOut(req.id); return push("connectors.result", { connectors: connectors.view() });
      // ---- provider logins (ADR 0053) ----
      case "logins.list": return send(s, env.id, "logins.result", { type: "logins.result", logins: await logins.list() });
      case "logins.connect": { const r = await logins.connect(req.id); return r.ok ? push("logins.result", { logins: await logins.list() }) : send(s, env.id, "logins.refused", { type: "logins.refused", why: r.why }); }
      case "logins.disconnect": { const r = await logins.disconnect(req.id); return r.ok ? push("logins.result", { logins: await logins.list() }) : send(s, env.id, "logins.refused", { type: "logins.refused", why: r.why }); }
      case "logins.token": logins.token(req.id, req.token); return push("logins.result", { logins: await logins.list() });
      case "connectors.add": {
        const r = connectors.add(req.name, req.command, req.url, req.env);
        if (r.ok && req.url && !req.env) void connectors.probe(r.value.id).then(() => push("connectors.result", { connectors: connectors.view() }));
        return r.ok ? push("connectors.result", { connectors: connectors.view() }) : send(s, env.id, "connectors.refused", { type: "connectors.refused", why: r.why });
      }
      case "connectors.env": if (!connectors.setEnv(req.id, req.env)) return send(s, env.id, "connectors.refused", { type: "connectors.refused", why: "That connector is gone." }); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.remove": connectors.remove(req.id); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.enable": if (!connectors.enable(req.id, req.buddy, req.enabled)) return send(s, env.id, "connectors.refused", { type: "connectors.refused", why: "That connector is gone." }); return push("connectors.result", { connectors: connectors.view() });
      case "connectors.probe": return send(s, env.id, "connectors.probe.result", { type: "connectors.probe.result", probe: await connectors.probe(req.id) });
      case "files.list": case "files.find": case "files.search": case "files.read": case "files.write": case "ports.list": {
        const r = await handleFiles(req, { workspace: (id) => workspaces.workspace(id), workspaces: () => workspaces.list().workspaces, declaredPorts: (w) => { const p = workspaces.project(w.projectId); return p ? readRepoConfig(p.path, p.approvedHash).ports : []; } });
        return send(s, env.id, r.type, r.data);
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
      case "workspace.project.settings": {
        const r = workspaces.updateSettings(req.id, req.settings);
        return r.ok ? send(s, env.id, "workspace.project.settings.result", { type: "workspace.project.settings.result", project: r.value }) : refuse(r.why);
      }
      case "workspace.project.trust": {
        const r = workspaces.trust(req.id, req.hash);
        return r.ok ? send(s, env.id, "workspace.project.trust.result", { type: "workspace.project.trust.result", project: r.value }) : refuse(r.why);
      }
      case "workspace.ports": {
        const r = await ports.list(req.id);
        if (r.ok) return send(s, env.id, "workspace.ports.result", { type: "workspace.ports.result", id: req.id, ports: r.value });
        // Say why, then say the list is empty: the app must never keep showing ports from an earlier scan that this one could not repeat.
        refuse(r.why);
        return send(s, env.id, "workspace.ports.result", { type: "workspace.ports.result", id: req.id, ports: [] });
      }
      case "workspace.ports.kill": {
        // Makes a card and pushes it; the process is stopped only by workspace.action.answer.
        const r = await ports.proposeKill(req.id, req.pid, req.port, "you");
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "workspace.worktrees.list": {
        const r = await workspaces.worktrees(req.projectId);
        return r.ok ? send(s, env.id, "workspace.worktrees.result", { type: "workspace.worktrees.result", projectId: req.projectId, worktrees: r.value }) : refuse(r.why);
      }
      case "workspace.worktrees.adopt": {
        const r = await workspaces.adoptWorktree(req.projectId, req.path); // already set up: no scripts run
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.open.result", { type: "workspace.open.result", workspace: r.value, created: true, how: "adopted" });
        return push("workspace.updated", { workspace: r.value });
      }
      case "workspace.open.branch": {
        const r = await workspaces.openBranch(req.projectId, req.branch);
        if (!r.ok) return refuse(r.why);
        if (r.value.created) runSetup(r.value.workspace, workspaces, terminals, deps.env); // a fresh worktree gets the approved setup
        send(s, env.id, "workspace.open.result", { type: "workspace.open.result", workspace: r.value.workspace, created: r.value.created, how: "branch" });
        return r.value.created ? push("workspace.updated", { workspace: r.value.workspace }) : undefined;
      }
      case "workspace.open.pr": {
        const r = await pulls.openRef(req.ref, req.projectId);
        if (!r.ok) return refuse(r.why);
        const w = workspaces.workspace(r.value.workspaceId);
        if (!w) return refuse("that workspace is gone");
        send(s, env.id, "workspace.open.result", { type: "workspace.open.result", workspace: w, created: r.value.created, how: "pr" });
        return r.value.created ? push("workspace.updated", { workspace: w }) : undefined;
      }
      case "workspace.import.preview": {
        const r = workspaces.importPreview(req.projectId);
        return r.ok ? send(s, env.id, "workspace.import.preview.result", { type: "workspace.import.preview.result", projectId: req.projectId, preview: r.value }) : refuse(r.why);
      }
      case "workspace.import.apply": {
        const r = workspaces.importApply(req.projectId, req.hash);
        return r.ok ? send(s, env.id, "workspace.import.apply.result", { type: "workspace.import.apply.result", project: r.value }) : refuse(r.why);
      }
      case "workspace.script.run": {
        const ws = workspaces.live(req.id);
        if (!ws.ok) return refuse(ws.why);
        const t = req.script ? runListed(ws.value, terminals, deps.env, req.script) : runRun(ws.value, workspaces, terminals, deps.env);
        return typeof t === "string" ? refuse(t) : send(s, env.id, "workspace.script.run.result", { type: "workspace.script.run.result", id: req.id, terminalId: t.id });
      }
      // ---- issues (B-055) ----
      case "issues.sources": return send(s, env.id, "issues.sources.result", { type: "issues.sources.result", ...(await issues.sources()) });
      case "issues.list": return send(s, env.id, "issues.list.result", { type: "issues.list.result", ...(await issues.list(req.filter)), filter: req.filter });
      case "issues.get": {
        const r = await issues.get(req.ref);
        return send(s, env.id, r.ok ? "issues.get.result" : "issues.refused", r.ok ? { type: "issues.get.result", detail: r.value } : { type: "issues.refused", why: r.state.note });
      }
      case "issues.linear.connect": issues.connectLinear(req.key); return send(s, env.id, "issues.sources.result", { type: "issues.sources.result", ...(await issues.sources()) });
      case "issues.linear.disconnect": issues.disconnectLinear(); return send(s, env.id, "issues.sources.result", { type: "issues.sources.result", ...(await issues.sources()) });
      case "issues.links": return send(s, env.id, "issues.links.result", { type: "issues.links.result", links: issues.linksList() });
      case "issues.start": {
        const r = await issues.start(req);
        if (!r.ok) return send(s, env.id, "issues.refused", { type: "issues.refused", why: r.why });
        send(s, env.id, "issues.start.result", { type: "issues.start.result", ...r.value });
        push("workspace.updated", { workspace: r.value.workspace });
        return push("issues.links.result", { links: issues.linksList() });
      }
      case "workspace.create": {
        const r = await workspaces.createWorkspace(req.projectId, req.title, req.buddy, req.base, req.local);
        if (!r.ok) return refuse(r.why);
        runSetup(r.value, workspaces, terminals, deps.env); // the user's own scripts, or the repo's after approval; watch it in the "setup" terminal
        send(s, env.id, "workspace.create.result", { type: "workspace.create.result", workspace: r.value });
        push("workspace.updated", { workspace: r.value });
        return push("policy.active", { workspaceId: r.value.id, line: describePolicy(loadPolicy(r.value.path)) });
      }
      case "worktree.plan": {
        const r = worktreeKit.plan(req.projectId);
        return r.ok ? send(s, env.id, "worktree.plan.result", { type: "worktree.plan.result", projectId: req.projectId, ...r.value }) : send(s, env.id, "worktree.refused", { type: "worktree.refused", why: r.why });
      }
      case "worktree.create": {
        const r = await worktreeKit.create(req);
        if (!r.ok) return send(s, env.id, "worktree.refused", { type: "worktree.refused", why: r.why });
        // When the repo has its own install/setup scripts (approved by you), they run in the setup terminal as for any workspace.
        runSetup(r.value.workspace, workspaces, terminals, deps.env);
        send(s, env.id, "worktree.create.result", { type: "worktree.create.result", ...r.value });
        push("workspace.updated", { workspace: r.value.workspace });
        return push("policy.active", { workspaceId: r.value.workspace.id, line: describePolicy(loadPolicy(r.value.workspace.path)) });
      }
      case "worktree.list": {
        const r = await worktreeKit.list(req.projectId);
        return r.ok ? send(s, env.id, "worktree.list.result", { type: "worktree.list.result", projectId: req.projectId, rows: r.value }) : send(s, env.id, "worktree.refused", { type: "worktree.refused", why: r.why });
      }
      case "worktree.remove": {
        const r = await worktreeKit.remove(req.workspaceId, req.force);
        if (!r.ok) return send(s, env.id, "worktree.refused", { type: "worktree.refused", why: r.why });
        if (!r.value.removed) return send(s, env.id, "worktree.remove.warning", { type: "worktree.remove.warning", workspaceId: req.workspaceId, dirty: r.value.dirty, message: r.value.message });
        return push("worktree.removed", { workspaceId: req.workspaceId, branch: r.value.branch, branchKept: true });
      }
      case "checks.state": {
        const st = checks.state(req.workspaceId);
        return st ? send(s, env.id, "checks.state.result", { type: "checks.state.result", workspaceId: req.workspaceId, ...st }) : send(s, env.id, "checks.refused", { type: "checks.refused", workspaceId: req.workspaceId, why: "no such workspace" });
      }
      case "checks.run": {
        // Answer at once (the rows show "running"); results arrive as checks.state.result pushes.
        const st = checks.state(req.workspaceId);
        if (!st) return send(s, env.id, "checks.refused", { type: "checks.refused", workspaceId: req.workspaceId, why: "no such workspace" });
        void checks.run(req.workspaceId, req.ids).then((r) => { if (!r.ok) push("checks.refused", { workspaceId: req.workspaceId, why: r.why }); }).catch(() => {});
        return send(s, env.id, "pong", { type: "pong" });
      }
      case "checks.watch": {
        const r = checks.watch(req.workspaceId, req.on);
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : send(s, env.id, "checks.refused", { type: "checks.refused", workspaceId: req.workspaceId, why: r.why });
      }
      case "fanout.start": {
        const r = await fanouts.start({ projectId: req.projectId, findings: req.findings, engine: req.engine, mode: req.mode, base: req.base, instruction: req.instruction });
        if (!r.ok) return send(s, env.id, "fanout.refused", { type: "fanout.refused", why: r.why });
        for (const it of r.value.group.items) { const w = workspaces.workspace(it.workspaceId); if (w) push("workspace.updated", { workspace: w }); }
        return send(s, env.id, "fanout.started", { type: "fanout.started", group: r.value.group, skipped: r.value.skipped });
      }
      case "fanout.list": {
        const r = await fanouts.list(req.projectId);
        return r.ok ? send(s, env.id, "fanout.list.result", { type: "fanout.list.result", projectId: req.projectId, groups: r.value }) : send(s, env.id, "fanout.refused", { type: "fanout.refused", why: r.why });
      }
      case "recipe.list": case "recipe.save": case "recipe.delete": case "recipe.run": case "recipe.review": {
        const p = workspaces.project(req.projectId);
        const deny = (why: string) => send(s, env.id, "fanout.refused", { type: "fanout.refused", why });
        if (!p) return deny("no such project");
        const list = (recipes: ReturnType<typeof loadRecipes>) => send(s, env.id, "recipe.list.result", { type: "recipe.list.result", projectId: p.id, recipes });
        if (req.type === "recipe.list") return list(loadRecipes(p.path));
        if (req.type === "recipe.save") { const r = saveRecipe(p.path, req.recipe); return r.ok ? list(r.value) : deny(r.why); }
        if (req.type === "recipe.delete") return list(deleteRecipe(p.path, req.id));
        const recipe = loadRecipes(p.path).find((x) => x.id === req.id);
        if (!recipe) return deny("no such recipe");
        if (req.type === "recipe.review") { reviewRecipe(p.path, req.id, req.key, req.decision); return send(s, env.id, "pong", { type: "pong" }); }
        let dir = p.path;
        if (req.workspaceId) { const w = workspaces.live(req.workspaceId); if (!w.ok) return deny(w.why); dir = w.value.path; }
        const r = await runRecipe(p.path, dir, recipe, { git: gitRun });
        return r.ok ? send(s, env.id, "recipe.run.result", { type: "recipe.run.result", projectId: p.id, id: recipe.id, findings: r.value.findings, truncated: r.value.truncated }) : deny(r.why);
      }
      case "scope.list": return send(s, env.id, "scope.list.result", { type: "scope.list.result", workspaceId: req.workspaceId, alarms: scopeLog.list(req.workspaceId) });
      case "merge.plan": {
        const r = await mergeBack.plan(req.workspaceId);
        return r.ok ? send(s, env.id, "merge.plan.result", { type: "merge.plan.result", plan: r.value }) : send(s, env.id, "fanout.refused", { type: "fanout.refused", why: r.why });
      }
      case "merge.run": {
        const r = await mergeBack.run(req.workspaceId, req.runChecks);
        if (!r.ok) return send(s, env.id, "fanout.refused", { type: "fanout.refused", why: r.why });
        send(s, env.id, "merge.result", { type: "merge.result", result: r.value });
        // The project folder moved: the app's branch and change lists are stale.
        if (r.value.outcome === "merged") { const w = workspaces.workspace(req.workspaceId); if (w) push("workspace.updated", { workspace: w }); }
        return;
      }
      case "policy.get": {
        const r = policyResult(req.projectId);
        return r ? send(s, env.id, "policy.result", r) : send(s, env.id, "policy.refused", { type: "policy.refused", why: "no such project" });
      }
      case "policy.suggest": {
        const p = workspaces.project(req.projectId);
        if (!p) return send(s, env.id, "policy.refused", { type: "policy.refused", why: "no such project" });
        return send(s, env.id, "policy.suggested", { type: "policy.suggested", projectId: req.projectId, ...suggestPolicy(p.path) });
      }
      case "policy.set": {
        // Only the app can write the file (a user action). Writing it never allows anything: it can only add refusals.
        const p = workspaces.project(req.projectId);
        if (!p) return send(s, env.id, "policy.refused", { type: "policy.refused", why: "no such project" });
        const w = savePolicy(p.path, req.policy);
        if (!w.ok) return send(s, env.id, "policy.refused", { type: "policy.refused", why: w.why });
        return push("policy.result", policyResult(req.projectId)!);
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
        const r = await workspaces.commit(req.id, req.message, req.onlyStaged);
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.commit.result", { type: "workspace.commit.result", ...r.value });
        push("workspace.updated", { workspace: workspaces.workspace(req.id)! });
        if (req.then) {
          // Commit and push / Commit and open PR: the commit is done; the push is still a card only you can answer. A pull request needs
          // the branch pushed first, so it is proposed right after the push is allowed and done (see workspace.action.answer).
          const [title, ...rest] = req.message.trim().split("\n");
          if (req.then === "pr") afterPush.set(req.id, { title: title!.slice(0, 256), body: rest.join("\n").trim().slice(0, 20_000), at: Date.now() }); else afterPush.delete(req.id);
          const p = await flow.propose(req.id, { action: "push" }, "you");
          if (!p.ok) { afterPush.delete(req.id); return refuse(`Committed. ${p.why.charAt(0).toUpperCase()}${p.why.slice(1)}.`); }
        }
        return;
      }
      case "workspace.branches": {
        const w = workspaces.live(req.id);
        if (!w.ok) return refuse(w.why);
        const r = await panelGit.listBranches(gitRun, w.value.path);
        return r.ok ? send(s, env.id, "workspace.branches.result", { type: "workspace.branches.result", id: req.id, ...r.value }) : refuse(r.why);
      }
      case "workspace.branch.create": case "workspace.branch.switch": case "workspace.branch.rename": {
        const r = await workspaces.exclusive(async () => {
          const w = workspaces.live(req.id);
          if (!w.ok) return w;
          const cwd = w.value.path;
          const done = req.type === "workspace.branch.create" ? await panelGit.createBranch(gitRun, cwd, req.name)
            : req.type === "workspace.branch.switch" ? await panelGit.switchBranch(gitRun, cwd, req.name)
            : await panelGit.renameBranch(gitRun, cwd, req.name);
          if (!done.ok) return done;
          const now = await panelGit.listBranches(gitRun, cwd);
          if (now.ok && now.value.current) workspaces.setBranch(req.id, now.value.current);
          return now;
        });
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "workspace.branches.result", { type: "workspace.branches.result", id: req.id, ...r.value });
        const st = await workspaces.status(req.id);
        if (st.ok) send(s, env.id, "workspace.status.result", { type: "workspace.status.result", status: st.value });
        return push("workspace.updated", { workspace: workspaces.workspace(req.id)! });
      }
      case "workspace.pull": {
        const r = await workspaces.exclusive(async () => {
          const w = workspaces.live(req.id);
          return w.ok ? panelGit.pull(gitRun, w.value.path) : w;
        });
        if (!r.ok) return refuse(r.why);
        const st = await workspaces.status(req.id);
        return st.ok ? send(s, env.id, "workspace.pull.result", { type: "workspace.pull.result", id: req.id, message: r.value, status: st.value }) : refuse(st.why);
      }
      case "workspace.log": {
        const w = workspaces.live(req.id);
        if (!w.ok) return refuse(w.why);
        const r = await panelGit.recentLog(gitRun, w.value.path);
        return r.ok ? send(s, env.id, "workspace.log.result", { type: "workspace.log.result", id: req.id, ...r.value }) : refuse(r.why);
      }
      case "workspace.commit.suggest": {
        const w = workspaces.live(req.id);
        if (!w.ok) return refuse(w.why);
        const r = await panelGit.suggestMessage(gitRun, w.value.path, req.onlyStaged);
        return r.ok ? send(s, env.id, "workspace.commit.suggest.result", { type: "workspace.commit.suggest.result", id: req.id, message: r.value }) : refuse(r.why);
      }
      case "workspace.scripts": {
        const w = workspaces.live(req.id);
        if (!w.ok) return refuse(w.why);
        return send(s, env.id, "workspace.scripts.result", { type: "workspace.scripts.result", id: req.id, scripts: panelGit.listScripts(w.value.path) });
      }
      case "workspace.stage": {
        const r = await workspaces.stage(req.id, req.paths, req.staged);
        return r.ok ? send(s, env.id, "workspace.stage.result", { type: "workspace.stage.result", id: req.id, status: r.value }) : refuse(r.why);
      }
      case "workspace.action.propose": {
        // Makes a card and pushes it; nothing runs until workspace.action.answer.
        const r = await flow.propose(req.id, req, "you");
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "workspace.action.answer": {
        const r = await flow.answer(req.actionId, req.allow);
        if (!r.ok) return refuse(r.why);
        push("workspace.action.done", { ...r.value });
        if (r.value.kind === "push") {
          // "Commit and open PR": the push you just answered was step one. Only if it went through is the pull request card made.
          const next = afterPush.get(r.value.workspaceId);
          afterPush.delete(r.value.workspaceId);
          if (next && r.value.ok && Date.now() - next.at < 10 * 60_000) {
            const p = await flow.propose(r.value.workspaceId, { action: "pr.create", title: next.title, body: next.body }, "you");
            if (!p.ok) push("workspace.action.done", { actionId: `next-${r.value.workspaceId}`, workspaceId: r.value.workspaceId, kind: "pr.create", ok: false, message: `${p.why.charAt(0).toUpperCase()}${p.why.slice(1)}.` });
          }
        }
        if (r.value.kind === "checkpoint.restore") {
          // The files moved and, for an edited message, the chat was cut back: the shell takes both from here (history comes after done).
          const l = await checkpoints.list(r.value.workspaceId);
          if (l.ok) push("checkpoint.list.result", { id: r.value.workspaceId, checkpoints: l.value });
          push("agent.history.result", { workspaceId: r.value.workspaceId, lines: agents.transcripts.lines(r.value.workspaceId) });
        }
        const ws = workspaces.workspace(r.value.workspaceId);
        if (ws) push("workspace.updated", { workspace: ws });
        if (prWatch.has(r.value.workspaceId)) void prPush(r.value.workspaceId, true).catch(() => {});
        return;
      }
      case "checkpoint.list": {
        const r = await checkpoints.list(req.id);
        return r.ok ? send(s, env.id, "checkpoint.list.result", { type: "checkpoint.list.result", id: req.id, checkpoints: r.value }) : refuse(r.why);
      }
      case "checkpoint.preview": {
        const r = await checkpoints.preview(req.id, req.turnId);
        return r.ok ? send(s, env.id, "checkpoint.preview.result", { type: "checkpoint.preview.result", preview: r.value }) : refuse(r.why);
      }
      case "checkpoint.restore": {
        // Makes the card only. The files change when the card is allowed (workspace.action.answer).
        await agents.whenIdle(req.id);
        if (agents.isRunning(req.id)) return refuse("the agent is still working: stop it before rewinding");
        const r = await checkpoints.propose(req.id, req.turnId, flow, "you");
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "checkpoint.edit": {
        await agents.whenIdle(req.id);
        if (agents.isRunning(req.id)) return refuse("the agent is still working: stop it before editing an earlier message");
        const r = await checkpoints.propose(req.id, req.turnId, flow, "you", async () => {
          const resumable = agents.canResume(req.id);
          agents.transcripts.truncateFrom(req.id, req.turnId);
          // An agent that can pick its conversation up keeps it, and is told the files moved back. One that can't starts clean, and we say so.
          if (!resumable) agents.startClean(req.id);
          const sent = await agents.send({
            workspaceId: req.id, engine: req.engine as never, text: req.text, model: req.model, mode: req.mode, effort: req.effort as never, account: req.account,
            preface: resumable ? REWIND_NOTE : undefined,
          });
          if (!sent.ok) return { ok: false, message: sent.why };
          return { ok: true, message: resumable ? "Your edited message went to the same conversation, and the agent was told the files were rewound." : "Your edited message started a fresh conversation: this agent can't pick the old one back up." };
        });
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "workspace.pr.status": {
        const r = await flow.prStatus(req.id);
        return r.ok ? send(s, env.id, "workspace.pr.status.result", { type: "workspace.pr.status.result", ...r.value }) : refuse(r.why);
      }
      case "workspace.pr.watch": {
        if (!req.open) { prUnwatch(s, req.id); return send(s, env.id, "pong", { type: "pong" }); }
        if (!workspaces.live(req.id).ok) return refuse("no such workspace");
        (prWatch.get(req.id) ?? prWatch.set(req.id, new Set()).get(req.id)!).add(s);
        if (!prTimer) { prTimer = setInterval(prTick, prPollMs); prTimer.unref(); }
        await prPush(req.id, true);
        return;
      }
      case "workspace.pr.notify": {
        if (req.on && !workspaces.live(req.id).ok) return refuse("no such workspace");
        if (!prWatcher.set(req.id, req.on)) return refuse("too many pull requests are watched: stop watching one first");
        return;
      }
      case "workspace.pr.notify.list": return send(s, env.id, "workspace.pr.notify.state", { type: "workspace.pr.notify.state", ids: prWatcher.list() });
      case "workspace.pr.ci.prepare": {
        const r = await ci.prepare(req.id, req.check);
        return r.ok ? send(s, env.id, "workspace.pr.ci.result", { type: "workspace.pr.ci.result", ...r.value }) : refuse(r.why);
      }
      case "workspace.pr.ci.send": {
        // Only this request sends, and only after your press. The log is read again here, so the shell cannot supply the text.
        const r = await ci.prepare(req.id, req.check);
        if (!r.ok) return refuse(r.why);
        const a = await agents.send({ workspaceId: req.id, engine: req.engine as never, text: ciPrompt(r.value.prNumber, r.value.check, r.value.text), model: req.model, mode: req.mode, effort: req.effort as never, account: req.account });
        if (!a.ok) return refuse(a.why);
        return send(s, env.id, "workspace.pr.ci.sent", { type: "workspace.pr.ci.sent", id: req.id, check: r.value.check });
      }
      case "host.list": return send(s, env.id, "host.state", { type: "host.state", hosts: await hostEntries() });
      case "host.token.set": {
        hostTokens.set(req.kind, req.hostname, req.token);
        return send(s, env.id, "host.state", { type: "host.state", hosts: await hostEntries() });
      }
      case "host.token.clear": {
        hostTokens.clear(req.kind, req.hostname);
        return send(s, env.id, "host.state", { type: "host.state", hosts: await hostEntries() });
      }
      case "pr.fixchecks": {
        // One press sends. The logs are read again here, so the shell cannot supply the text.
        const r = await ci.prepareAll(req.id);
        if (!r.ok) return refuse(r.why);
        const a = await agents.send({ workspaceId: req.id, engine: req.engine as never, text: fixChecksPrompt(r.value.prNumber, r.value.logs), model: req.model, mode: req.mode, effort: req.effort as never, account: req.account });
        if (!a.ok) return refuse(a.why);
        return send(s, env.id, "pr.fixchecks.sent", { type: "pr.fixchecks.sent", id: req.id, checks: r.value.logs.map((l) => l.check), skipped: r.value.skipped });
      }
      case "pr.threads.list": {
        const r = await prThreads.list(req.id);
        return r.ok ? send(s, env.id, "pr.threads.result", { type: "pr.threads.result", ...r.value }) : refuse(r.why);
      }
      case "pr.threads.address": {
        const r = await prThreads.list(req.id);
        if (!r.ok) return refuse(r.why);
        const open = r.value.threads.filter((t) => !t.resolved);
        if (open.length === 0) return refuse("No review thread is waiting on this pull request.");
        const a = await agents.send({ workspaceId: req.id, engine: req.engine as never, text: threadsPrompt(r.value.prNumber, r.value.threads), model: req.model, mode: req.mode, effort: req.effort as never, account: req.account });
        if (!a.ok) return refuse(a.why);
        return send(s, env.id, "pr.threads.sent", { type: "pr.threads.sent", id: req.id, count: open.length });
      }
      case "pr.thread.reply": {
        const r = await prThreads.proposeReply(req.id, req.threadId, req.body, "you");
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "pr.thread.resolve": {
        const r = await prThreads.proposeResolve(req.id, req.threadId, "you");
        return r.ok ? send(s, env.id, "pong", { type: "pong" }) : refuse(r.why);
      }
      case "pr.list": return send(s, env.id, "pr.list.result", { type: "pr.list.result", ...(await pulls.list()) });
      case "pr.review.open": {
        const r = await pulls.open(req.projectId, req.number);
        if (!r.ok) return refuse(r.why);
        const w = workspaces.workspace(r.value.workspaceId);
        if (r.value.created && w) push("workspace.updated", { workspace: w });
        return send(s, env.id, "pr.review.open.result", { type: "pr.review.open.result", projectId: req.projectId, number: req.number, ...r.value });
      }
      case "workspace.review.list": return send(s, env.id, "workspace.review.result", { type: "workspace.review.result", id: req.id, comments: reviews.list(req.id) });
      case "workspace.review.add": case "workspace.review.update": case "workspace.review.delete": {
        if (!workspaces.workspace(req.id)) return refuse("no such workspace");
        const r = req.type === "workspace.review.add" ? reviews.add(req.id, req)
          : req.type === "workspace.review.update" ? reviews.update(req.id, req.commentId, req)
          : reviews.remove(req.id, req.commentId) ? { ok: true as const } : { ok: false as const, why: "that comment is gone" };
        if (!r.ok) return refuse(r.why);
        return push("workspace.review.result", { id: req.id, comments: reviews.list(req.id) });
      }
      case "workspace.review.send": {
        const p = reviews.prompt(req.id);
        if (!p) return refuse("there are no open comments to send");
        await agents.whenIdle(req.id);
        if (agents.isRunning(req.id)) {
          queuedReviews.set(req.id, { engine: req.engine, model: req.model, mode: req.mode, effort: req.effort, account: req.account });
          return send(s, env.id, "workspace.review.sent", { type: "workspace.review.sent", id: req.id, count: p.ids.length, queued: true });
        }
        const r = await agents.send({ workspaceId: req.id, engine: req.engine as never, text: p.text, model: req.model, mode: req.mode, effort: req.effort as never, account: req.account });
        if (!r.ok) return refuse(r.why);
        reviews.markSent(req.id, p.ids);
        send(s, env.id, "workspace.review.sent", { type: "workspace.review.sent", id: req.id, count: p.ids.length });
        return push("workspace.review.result", { id: req.id, comments: reviews.list(req.id) });
      }
      case "turn.diff.list": return send(s, env.id, "turn.diff.list.result", { type: "turn.diff.list.result", id: req.id, turns: turnDiffs.list(req.id) });
      case "turn.diff.get": {
        const g = turnDiffs.get(req.id, req.turnId, req.path);
        if (!g) return refuse("that turn's changes are gone");
        return send(s, env.id, "turn.diff.get.result", { type: "turn.diff.get.result", id: req.id, turnId: req.turnId, path: req.path ?? "", diff: g.diff, truncated: g.truncated });
      }
      case "turn.file.undo": {
        const r = await turnDiffs.undoFile(req.id, req.turnId, req.path);
        if (!r.ok) return refuse(r.why);
        send(s, env.id, "turn.file.undo.result", { type: "turn.file.undo.result", id: req.id, turnId: req.turnId, path: req.path, turn: r.turn });
        return push("turn.diff.updated", { id: req.id, turn: r.turn });
      }
      case "workspace.commits": {
        const w = workspaces.workspace(req.id);
        if (!w) return refuse("that workspace is gone");
        const r = await listCommits(w.path, w.base);
        return r.ok ? send(s, env.id, "workspace.commits.result", { type: "workspace.commits.result", id: req.id, base: w.base, commits: r.commits, truncated: r.truncated }) : refuse(r.why);
      }
      case "workspace.commits.diff": {
        const w = workspaces.workspace(req.id);
        if (!w) return refuse("that workspace is gone");
        const r = await commitDiff(w.path, w.base, req.sha);
        return r.ok ? send(s, env.id, "workspace.commits.diff.result", { type: "workspace.commits.diff.result", id: req.id, sha: req.sha, diff: r.diff, truncated: r.truncated }) : refuse(r.why);
      }
      case "workspace.archive": {
        const r = await archiveWs(req.id, req.removeWorktree);
        if (!r.ok) return refuse(r.why);
        return send(s, env.id, "workspace.archive.result", { type: "workspace.archive.result", workspace: r.value });
      }
      case "workspace.rename": {
        const r = await workspaces.rename(req.id, req.title);
        return r.ok ? push("workspace.updated", { workspace: r.value }) : refuse(r.why);
      }
      case "workspace.board.get": return send(s, env.id, "workspace.board.result", { type: "workspace.board.result", ...board.state() });
      case "workspace.pin": {
        const r = board.pin(req.id, req.pinned);
        return r.ok ? push("workspace.board.result", r.value) : refuse(r.why);
      }
      case "workspace.group": {
        const r = board.group(req.ids, req.group);
        return r.ok ? push("workspace.board.result", r.value) : refuse(r.why);
      }
      case "workspace.bulk": {
        // No token: a preview that changes nothing. With the token that preview returned: the action, for exactly that list.
        if (!req.token) {
          const p = await board.preview(req.action, req.ids);
          return p.ok ? send(s, env.id, "workspace.bulk.preview", { type: "workspace.bulk.preview", ...p.value }) : refuse(p.why);
        }
        const r = await board.confirm(req.action, req.ids, req.token);
        if (!r.ok) return refuse(r.why);
        push("workspace.board.result", board.state());
        return send(s, env.id, "workspace.bulk.result", { type: "workspace.bulk.result", action: req.action, ...r.value });
      }
      case "race.create": {
        const r = await races.create({ projectId: req.projectId, title: req.title, prompt: req.prompt, base: req.base, contenders: req.contenders, verify: req.verify, verifyTimeoutSec: req.verifyTimeoutSec, fromUser: true });
        if (!r.ok) return refuseRace(r.why);
        for (const c of r.value.contenders) { const w = workspaces.workspace(c.workspaceId); if (w) push("workspace.updated", { workspace: w }); }
        return send(s, env.id, "race.create.result", { type: "race.create.result", race: r.value });
      }
      case "race.list": return send(s, env.id, "race.list.result", { type: "race.list.result", races: races.list() });
      case "race.status": {
        const r = races.get(req.id);
        return r ? send(s, env.id, "race.status.result", { type: "race.status.result", race: r }) : refuseRace("no such race");
      }
      case "race.compare": {
        const r = await races.compare(req.id);
        return r.ok ? send(s, env.id, "race.compare.result", { type: "race.compare.result", compare: r.value }) : refuseRace(r.why);
      }
      case "race.diff": {
        const r = await races.diff(req.id, req.workspaceId, req.path);
        return r.ok ? send(s, env.id, "race.diff.result", { type: "race.diff.result", ...r.value }) : refuseRace(r.why);
      }
      case "race.pick": {
        const r = await races.pick(req.id, req.winner, req.files);
        if (!r.ok) return refuseRace(r.why);
        for (const c of r.value.race.contenders) { const w = workspaces.workspace(c.workspaceId); if (w) push("workspace.updated", { workspace: w }); }
        return send(s, env.id, "race.pick.result", { type: "race.pick.result", race: r.value.race, kept: r.value.kept });
      }
      case "race.stop": {
        const r = races.stop(req.id);
        return r.ok ? send(s, env.id, "race.status.result", { type: "race.status.result", race: r.value }) : refuseRace(r.why);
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

  const server = listenAt<Conn>(socketPath, {
      open(s) { s.data = { buf: "" }; clients.add(s); agents.checkOrphans(); },
      drain(s) { drain(s); },
      close(s) { clients.delete(s); agents.checkOrphans();notifyPolicy.dropFocus(s);for (const a of waiters.get(s) ?? []) a.abort(); prUnwatch(s); for (const stop of termViews.get(s)?.values() ?? []) stop(); termViews.delete(s); },
      data(s, chunk) {
        s.data.buf += chunk.toString();
        if (s.data.buf.length > 16_000_000) return s.end();
        let nl: number;
        while ((nl = s.data.buf.indexOf("\n")) >= 0) {
          const line = s.data.buf.slice(0, nl);
          s.data.buf = s.data.buf.slice(nl + 1);
          if (line.trim()) handle(s, line).catch(() => send(s, /"id"\s*:\s*"([^"\\]{0,64})"/.exec(line.slice(0, 400))?.[1] ?? "", "error", { type: "error", message: "request failed" }));
        }
      },
  });
  // A turn a restart cut short is picked up again (when switched on). Soon after start, so the shell has had time to connect.
  const resumeTimer = setTimeout(() => { void agents.resumeInterrupted().catch(() => undefined); agents.restoreHeld(); workflows.resume(); }, resumeDelayMs);
  resumeTimer.unref?.();
  return {
    socketPath,
    /** For tests and the agent runtime: its git tools only ever make cards. */
    agentGit,
    /** Paired devices and the listener (headless prints the pairing code from here). */
    remote,
    stop() { clearTimeout(resumeTimer); checks.close(); prWatcher.stop(); clearInterval(clock); clearInterval(sweeper); gateway.stop(); automations.close(); webhook.stop(); if (prTimer) clearInterval(prTimer); if (ptyClient) ptyClient.close(); else terminals.closeAll(); browser.close(); pane.close(); devs.close(); computer.revoke(); toolServer.stop(); accountWatch.forEach((a) => a.abort()); workflows.close(); cli.close(); remote.close(); bridges?.close(); connectors.auth.stopTimer(); logins.stopTimer(); agents.closeAll(); runs.flush(); reminders.stop(); watching.forEach((a) => a.abort()); server.stop(true); },
  };
}
