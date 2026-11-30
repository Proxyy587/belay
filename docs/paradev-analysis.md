# Paradev: what it does and what Belay takes from it

**Read:** 2026-11-30, `refs/paradev` @ `d58c017` (MIT, Superset Inc.; formerly "Superset"). Found by three read-only passes over the
repo; nothing was run. Anything not read in code is **UNVERIFIED**. Paradev's licence is MIT in `LICENSE.md`, but third-party
listings disagree about older licences: re-read `LICENSE.md` at the pinned commit before vendoring, and vendor only through
`scripts/vendor.sh` (ADR 0003).

> **In one line:** Paradev is a workspace *around* CLI coding agents. Each task gets a git worktree, a branch and a terminal;
> hooks report each agent's state; a Changes/PR pane reviews the result; a phone app and a relay reach the machine from anywhere.
> It never proxies model calls.

## 1. What it is, in parts

| Part | Where | What it does |
|---|---|---|
| Desktop app | `apps/desktop` | Electron main (thin) + React renderer. Sidebar of workspaces, panes (terminal, chat, diff, PR, browser) |
| **host-service** | `packages/host-service` | Hono + tRPC server on loopback. Owns git/worktrees, SQLite, filesystem, ports, the hook endpoint. **No Electron coupling**, so the same code runs standalone or remote |
| **pty-daemon** | `packages/pty-daemon` | Separate per-org Node process that owns every shell. Unix-socket protocol, 512 KB replay buffer, fd-handoff upgrade. **Shells survive an app restart** |
| agent-setup | `packages/agent-setup` | Installs and removes hooks, skills and MCP entries for ~18 agents, marker-tagged so only its own entries are touched |
| chat-runtime + chat | `packages/chat-runtime`, `packages/chat` | Chat mode: a `HarnessAdapter` (Claude Agent SDK, Codex RPC, generic ACP) streams typed events; a journal makes sessions replayable |
| CLI + MCP | `packages/cli`, `packages/mcp` | `agents`, `sessions`, `workspaces`, `terminals`, `hosts`, `tasks`, `automations`… so **agents can drive the app and other agents** |
| Plugins | `plugins/` | A folder with a manifest, skills and an MCP connection; mostly SaaS connectors |
| Mobile | `apps/mobile` | Expo / React Native. Start agents, follow sessions, answer prompts, review diffs and PRs, view terminals |
| Relay | `apps/relay` | Cloudflare Worker + one Durable Object per host. Host opens a control socket; per client the relay asks the host to dial back and splices bytes |
| Cloud | `packages/sandbox`, `apps/gate`, `apps/agent-worker` | Vercel Sandbox VMs behind a ticket gate; a Temporal worker for chat sessions in the cloud |

## 2. The ideas worth taking (design, not code unless noted)

1. **Workspace = worktree + branch + terminal + agent binding.** Worktrees under one managed dir; the cleanup code only deletes inside
   that dir; create tolerates half-made worktrees and runs `git worktree prune` on stale entries. (host-service `workspace-creation/*`, `workspace-cleanup/*`)
2. **A daemon owns the shells, not the app.** Quit and relaunch, the agents keep running. This is the single biggest "feels solid" feature.
3. **Hook transport.** A tiny script POSTs `{terminalId, eventType, agent, preview, transcriptPath}` to a local endpoint. It exits
   unless its env var is set (so global hook entries are inert outside the app), drops events from a *foreign* harness (Cursor replays
   Claude's settings), and **re-finds the endpoint at call time** from a manifest because the env URL goes stale after a restart.
4. **Status model.** `Start → working`, `PermissionRequest → permission`, `Failed → failed`, `Stop → review`. *Review is seen-gated*:
   a "done" you watched never becomes a badge. Priority: review < working < failed < permission. Dock badge counts permission + review + failed.
5. **Marker-based config ownership.** Every hook/skill/MCP entry carries a marker; install and teardown touch only marked entries; the
   disabled list is mirrored in one file so two installers do not undo each other.
6. **Two run modes.** *Terminal* (the real CLI in a PTY, observed by hooks, driven by keys) and *chat* (adapter events: messages,
   tool calls, plans, approval requests, subagents as nested tool calls). Typed schema uses loose objects plus an `unknown` fallback so old clients never break.
7. **Agents drive the app.** Same surface as CLI and MCP; `agents wait --until settled|blocked` lets a coordinator agent fan out and join.
   Their coordinator skill is only a prompt convention (`SUPERSET_WORKER_DONE` text), which they admit is not durable.
8. **Dev-port detection.** Poll process trees (`ps` + `lsof`), attribute listeners to a workspace, show a browser pane. Cost and edge cases are real.
9. **Git watching and review.** Watch `.git` and the worktree, push status over an event bus; stage/commit/push/PR/merge and review threads in-app.
10. **Remote tunnel shape.** Control socket + dial-back sockets, one-time tickets, custom close codes. Good shape; **no end-to-end encryption**.

## 3. Where Paradev is weak (our openings)

| Weakness | Evidence | Belay's answer |
|---|---|---|
| **Agents run with approvals OFF by default**: launch commands include `--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`, `--yolo`, `--always-approve`, `--trust-all-tools` | `packages/shared/src/builtin-terminal-agents.ts` | **The rope**: agents run with approvals on and every risky step becomes one card (ADR 0005, 0011). "Parallel agents you can actually trust" |
| Relay is plaintext; you trust the operator; 15-minute access cache delays revocation | `apps/relay/src/access.ts` | **E2E-encrypted, local-first pairing** (QR + key exchange); our relay, if any, only moves ciphertext |
| Mobile and remote are paid (Pro); self-hosting needs Postgres, Redis, Cloudflare Workers, Vercel Sandbox, Autumn, Stripe | `Paywall/constants.ts`, `docker-compose.yml` | Free, MIT, local-first, zero accounts. Cloud later and optional |
| Electron + a Node daemon + Bun host: heavy | multi-process, patched xterm/@pierre | Native Swift shell, ~20 MB, 0% CPU closed (`performance.md`) |
| No presence outside the app window | desktop-only sidebar | **The notch is always visible**: status, approvals, one-line chat, from any app |
| Coordination by terminal text convention | orchestrate skill | Typed tasks, `agents wait`-style joins on real session state, plus buddy memory (ADR 0026) |
| Agents are anonymous terminals | n/a | **Buddies**: characters with a job, memory, own chat and window |

## 4. What not to copy

- Electron, React Router, Drizzle/Postgres, Neon proxy, Upstash Redis, Autumn/Stripe billing, Vercel Sandbox, Temporal, Cloudflare gate. All cloud-only weight.
- Global edits to agents' config *without a clear diff and uninstall*. Keep Belay's installer: show a diff, tag entries, remove cleanly.
- Branding, names, art, copy. Plugin catalog contents (SaaS connectors tied to their server proxy).
- The mid-rename mess (`superset`/`paradev` mixed names): lesson only.

## 5. Vendoring candidates (MIT, through `scripts/vendor.sh`, UNVERIFIED until each file is read whole)

| Idea | Upstream path | Use in Belay |
|---|---|---|
| Hook script with guard and manifest re-resolve | `packages/agent-setup/templates/notify-hook.template.sh` | pattern for `belay-hook` (we use a Unix socket, not HTTP) |
| Marker-based JSON hook merge | `packages/agent-setup/src/**/managed-json-hooks.ts` | hook installer in `belayd` |
| Event normalisation + status derivation | `host-service/src/events/map-event-type.ts`, `packages/shared/src/agent-status.ts` | session bus state machine |
| pty-daemon framing (JSON header + binary tail), replay buffer | `packages/pty-daemon/src/protocol/*` | `belay-ptyd` (spike first: §3 of `workspace-plan.md`) |
| Worktree create/cleanup guards | `host-service/src/trpc/router/workspaces/workspace-creation/*`, `workspace-cleanup/*` | `belayd` workspaces |
| Chat protocol shapes | `packages/chat/src/protocol/*` | reference for our `chat` messages (we keep our own zod) |
| Tunnel protocol | `packages/shared/src/tunnel-protocol.ts`, `apps/relay` | reference for the optional relay |
| Port scanner | `packages/port-scanner` | dev-server detection per workspace |

## 6. Not verified

- Current licence text across history (read `LICENSE.md` only at `d58c017`).
- Every behaviour above comes from code reading; none was run. Terminal-mode details (resume commands, prompt transport) were skimmed.
- Whether Bun can host PTYs: Paradev runs its daemon on Node because `node-pty` does not work under Bun's tty. Needs our own spike.
