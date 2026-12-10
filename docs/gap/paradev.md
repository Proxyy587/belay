# Gap analysis: Paradev vs Belay

**Written:** 2026-12-10. **Read:** `refs/paradev` @ `d58c017` (MIT, "Copyright (c) 2025-2026 Superset Inc.", `LICENSE.md`; root `package.json` says MIT; only `packages/sdk/LICENSE` is a second licence file, UNVERIFIED which licence), the docs site content in `apps/docs/content/docs` (about 90 pages, the best feature catalogue), the CLI command tree in `packages/cli/src/commands`, `packages/host-service` routers, `packages/agent-setup`, `plugins/`, and the desktop routes. Belay side: `core/packages/protocol/src` (the method list is the source of truth), `core/packages/belayd/src`, `apps/mac/Sources/Belay`, `docs/STATE.md`, `docs/cli.md`.
Nothing was run in Paradev. Behaviour is from code and docs, so anything not read is **UNVERIFIED**. Belay status is "verified in code by grep and file reads", not "run on screen", unless STATE.md says so. This file adds to `docs/paradev-parity.md` and `docs/paradev-analysis.md`, which it does not repeat at length.

Legend. Belay: **Built** (in code and wired), **Partial**, **Gap**. Priority: P0 needed for a Paradev user to switch, P1 expected within a month of launch, P2 later or never. Size: S under half a day, M about a day, L several days. Vendorable: **Yes** = MIT, copy through `scripts/vendor.sh` with the provenance header and the existing Paradev row in `THIRD_PARTY_NOTICES.md` (MIT needs the copyright and permission notice kept); **Idea** = reimplement from the behaviour (Electron/React/cloud code that does not fit Swift or Bun, or tied to their server); **No** = their service, brand or catalogue content.

## 1. Feature table

### 1.1 Workspaces, projects, sessions

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| Workspace = worktree + branch | One git worktree per task under a managed folder; one branch is one workspace; cleanup only deletes inside the managed dir | **Built** (`workspaces/service.ts`, `belay/<title>`) | - | - | Yes (create/cleanup guards, already noted) |
| New workspace from new branch, existing branch, or PR | Three entry points in the new-workspace modal; PR can be pasted by URL or number | **Partial**: new branch + Local; PR checkout via `pr.review.open` for review, not as a workspace source (UNVERIFIED) | P0 | M | Idea |
| Auto-name workspace and branch from the prompt | Opens as "New workspace", a small model names it in the background, branch renamed only while unpushed; per-project "naming instructions" | **Gap** (titles are typed; `branchPrefix` exists in project settings) | P1 | M | Idea |
| User picks the workspace and branch name at creation | Top-voted complaint (issues #6398, #7318), so it is a bug in their flow | **Built** (title field names the branch) | - | - | - |
| Import existing worktrees | "Import" tab and right-click "Import untracked worktrees", optional setup run | **Gap** (no `git worktree list` adopt path in `workspace.*`) | P0 | S | Idea |
| Sessions (workspace with no project) | Git-initialised scratch folder under `~/.paradev/sessions`; CLI `--session` | **Gap** (Local mode needs a project; buddy chats are not file workspaces) | P1 | M | Idea |
| Pin, drag-reorder, groups, tag folders, bulk move/delete | Sidebar sections Pinned, Sessions, Projects; multi-select with a toolbar; delete previews dirty and unpushed work | **Partial**: pin exists for notes and some lists; no workspace groups or bulk delete (UNVERIFIED in sidebar) | P1 | M | Idea (`tag-folders/`) |
| Board and list views of all workspaces | Columns Idle, Working, Needs attention, Needs review, Merged, Deleted; filters sync to URL | **Partial**: Agents and Activity pages show state; no kanban of workspaces | P1 | M | Idea |
| Restore a deleted or merged workspace | Re-creates worktree at the old path and branch; committed work only | **Partial**: archive exists; restore of the worktree UNVERIFIED | P1 | S | Idea |
| Ahead/behind arrows, PR badge, checks in sidebar | `git` watcher pushes status over an event bus | **Built** for PR status and watch (`workspace.pr.status`, `workspace.pr.watch`); ahead/behind arrows UNVERIFIED | P1 | S | Idea |
| Move a workspace between hosts (teleport) | Bundles git snapshot + terminal sessions + agent session file, uploads, resumes on another host (`host-service/src/teleport`) | **Gap** (no second host exists) | P2 | L | Idea |
| Project icon, colour, thumbnail | Picker with glyph, accent or image | **Built** (`project.settings` icon) | - | - | - |
| Project delete with 30-day undo | Soft delete, "Recently deleted" page | **Gap** (UNVERIFIED how remove behaves) | P2 | S | Idea |
| Multi-repo workspaces (one branch name in each repo) | Cloud only; also the #1 asked request upstream (issue #4018, a layer above Project) | **Gap** | P1 | L | Idea |
| Per-project settings: base branch, default agent, scripts, naming | Project page | **Built** (`ProjectScreen`, B-050) | - | - | - |
| Setup / teardown / run scripts | `.paradev/config.json` (setup, teardown, run, cwd), user override in `~/.paradev/projects/<abs path>/config.json`, `config.local.json` with before/after, script fallback `.paradev/setup.sh`, env vars `SUPERSET_ROOT_PATH`, `SUPERSET_WORKSPACE_NAME`, `SUPERSET_WORKSPACE_PATH` (plus `PARADEV_` copies) | **Partial**: `.belay/config.toml` with install/setup/run/teardown/ports and an approval fingerprint (`repoconfig.ts`); does **not** read `.paradev/` or `.superset/`, no user override layer, no `before/after` local merge, no `cwd`, env vars unverified | P0 | S | Idea |
| Wait for setup before starting agent | Experimental toggle | **Gap** (UNVERIFIED) | P2 | S | Idea |
| Copy gitignored files into new worktrees | Copies files like `.claude/settings.local.json` from root (a trap, see §2) | **Gap**; setup script can do it | P2 | S | Idea |
| `.paradev/config.toml` (install, setup, terminals, archive, ports) | Newer format used by `paradev:setup` skill and cloud environments | **Partial**: Belay's own toml has near-identical keys and accepts `archive`; no `terminals` key | P0 | S | Idea |
| Terminal scripts (a.k.a. presets) | Named commands, grouped, scope by project, modes new-tab / split / sequential, Scripts bar, ⌃1-9, `scripts` CLI | **Partial**: `terminalScripts|presets` mentioned in 5 Swift files; scope and modes UNVERIFIED | P1 | M | Idea |
| Port labels (`ports.json`) | Labels shown on detected ports | **Gap** | P2 | S | Idea |
| Dev-port detection per workspace | Poll process tree (`ps`, `lsof`), group by workspace, kill from the panel, open in browser | **Gap** (declared ports in config only; no scan) | P0 | M | **Yes** (`packages/port-scanner`) |
| Port forward from remote or cloud host | One click forward to a local port | **Gap** (no remote host) | P2 | M | Idea |
| Workspace activity, description, share, sleep/wake | CLI `workspaces activity|description|share|sleep|restart` | **Gap** (only list, create, archive in `belay`) | P2 | M | Idea |

### 1.2 Agents, terminal, chat

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| Persistent terminals (daemon owns shells) | pty-daemon, 512 KB replay, survives quit and update | **Built** (`belayd --ptyd`, `terminal.*`; tested) | - | - | Yes |
| Terminal tabs, splits, focus, resize, find, clear | xterm-based panes; ⌘D split, ⌘T tab | **Built** in `BaseCamp/Terminal` (`TerminalSpace`); look/vim/idle CPU were UNVERIFIED in the parity doc | P0 verify | S | Idea |
| Pane/tab layout API for agents (`panes` CLI + skill) | `panes split|move|swap|resize|equalize|sidebar|open file at line` | **Partial**: `terminal.layout.get|set` exists; no CLI, no sidebar control | P2 | M | Idea |
| Chat mode (adapter events instead of a TUI) | Claude Agent SDK, Codex RPC, OpenCode, Pi; CLI/Chat toggle resumes same session | **Built** for Claude (stream-json), ACP agents; **Built** Codex adapter exists (`agents/codex.ts`, tests) but live check UNVERIFIED | P0 verify | S | Idea (protocol shapes) |
| About 22 supported agents with status, resume, usage | Wrapper scripts per agent in `~/.paradev/bin`, hooks for each | **Partial**: Claude, Codex hooks; OpenCode, custom ACP; no wrappers for Gemini, Cursor, Copilot, Amp, Droid, Kimi, Grok, Pi, etc. | P1 | L | **Yes** (`agent-setup/src/agent-wrappers-*.ts`, hook templates) |
| Custom agent | Settings: command, resume args, fork args, task prompt template | **Built** (`agents.custom.*`, ACP only; no plain CLI custom agent) | P1 | M | Idea |
| Agent status hooks (working, needs input, done, failed) with seen-gated review | Hook POST to local endpoint; priorities; dock badge | **Built** (`sessions/`, adapted from Paradev); real-agent verification UNVERIFIED per STATE.md | P0 verify | S | Yes (done) |
| Resume interrupted session after crash | Auto relaunch with resume args, "Resuming..." pill | **Partial**: resume of Belay-run chats built; auto resume of hook-observed terminal agents Gap | P1 | M | Idea |
| Fork session (native copy of conversation) | `claude --resume <id> --fork-session`, `codex fork`, opencode, pi, grok, droid | **Gap** (no fork in protocol) | P1 | M | Idea |
| Continue with another agent (handoff) | Seeds a new agent with last 36 000 chars of transcript, read-only history, token estimate, structured transcript for Claude and Codex | **Gap** (`handoff` tool is buddy-to-buddy only) | P1 | M | Idea (their warning: no redaction, Belay has secret redaction ideas via OpenMausBot) |
| Read an agent's saved transcript | `agents read` reads Claude/Codex session files | **Partial**: Belay keeps its own transcripts; reading external ones is off-limits by ADR 0004 for credentials only, session files UNVERIFIED policy | P2 | M | Idea |
| Subagents shown under parent | Claude and Codex subagents menu | **Partial**: helpers as workspaces with lineage | P2 | S | Idea |
| Multi-account (Claude and Codex), default account switch | Profile = config dir via `CLAUDE_CONFIG_DIR` / `CODEX_HOME`; shared skills/MCP; switch live | **Built** (`accounts.*`) | - | - | Idea |
| Model and effort pickers per agent | From CLI output | **Built** (`engines.insight`, pills) | - | - | - |
| Prompt box: history, @ file mentions, slash commands, attachments | Prompt history searchable | **Built** (`agent.commands`, `agent.files`, attachments); prompt history search UNVERIFIED | P2 | S | Idea |
| Task prompt template per agent | Template turns a task into a prompt | **Gap** | P2 | S | Idea |
| Agents launched with approvals off | Their default; Belay's edge | **Built** (approvals on) | - | - | - |
| Interrupted-chats dialog after restart | Lists chats cut off by restart | **Partial** (transcripts replay) | P2 | S | Idea |

### 1.3 Review, git, PRs

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| Changes pane: stage, commit, push, pull, create PR | Split or unified diff, focus mode one file at a time | **Built** (`workspace.stage|commit`, `gitflow.ts`, `pr.*`); focus mode and split diff UNVERIFIED | P0 verify | S | Idea |
| Review threads and PR checks in app | Resolved/outdated folding, reply, resolve, open in diff | **Partial**: review comments to agent, `pr.review.open`; thread resolve and reply to GitHub UNVERIFIED | P1 | M | Idea |
| PR list with filters (review status, author, repo, state) | Review filters like "awaiting your review" | **Built** in part (`pr.list`, `PullsScreen`); filter set smaller (UNVERIFIED) | P1 | S | Idea |
| Comment on diff lines straight to an agent | Sends file, range, side; creates PR-checkout workspace if none | **Partial** (`workspace.review.send`; no auto workspace from a PR) | P1 | M | Idea |
| Merge strategies, merge queue, stacked PRs (stack chip, restack, create GitHub stack) | Infers stacks from base branches; one verdict per stack | **Gap** (`restack` strings only; no queue) | P2 | L | Idea |
| Fix-checks-with-agent / address-comments-with-agent buttons | Mobile and desktop one-tap prompts | **Gap** | P1 | S | Idea |
| File explorer with git decorations, create/rename/move | Material icons | **Gap** (agents edit files; Belay has no file tree) | P1 | L | Idea |
| Built-in code editor (CodeMirror), conflict banner, auto-save | External-change compare | **Gap** (`OpenIn` opens an external editor) | P2 | L | Idea |
| Quick open (⌘P), cross-workspace search | | **Gap** (palette has actions, not file search) | P1 | M | Idea |
| Open in IDE (⌘O), copy path | Configurable editor | **Built** (`OpenIn.swift`) | - | - | - |
| Image viewer, markdown preview | Zoom 25-1600% | **Partial** (`HTMLPreview`) | P2 | S | Idea |
| Preview deployment button | Shows deploy preview URL on PR | **Gap** | P2 | S | Idea |

### 1.4 Browser, computer, ports

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| In-app browser pane, tabs, history, extensions, DevTools | Chromium in Electron; Chrome extensions install in pane | **Partial**: agent-driven own-profile Chromium over CDP; side panel shows a screenshot every 1.5 s (`BrowserPane.swift`); no real in-app web view | P1 | L | Idea (spike B-025 open) |
| Design Mode (element picker sends DOM, styles, React component, screenshot to an agent) | Injected picker script | **Gap** | P1 | L | Idea |
| Browser CLI/skill: open, navigate, screenshot, eval, console, cdp, import-login | `browser *` | **Partial**: MCP browser tools; no CLI | P2 | M | Idea |
| Computer use (Cua driver or Peekaboo, lease) | Accessibility-first | **Built** with a lease and Esc plan (`tools/computer.ts`); live check UNVERIFIED | P1 verify | S | Idea |

### 1.5 Orchestration, CLI, MCP, SDK

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| CLI breadth | About 25 groups: agents, sessions (search, import, resume), workspaces, terminals (attach, read, send, wait), hosts, projects, tasks, scripts, pages, plugins, skills, settings (get/set/theme), snapshot, ports, browser, panes, notifications, automations, environments, completion, schema, update, status, start/stop | **Partial**: `belay status|agents list|workspaces list/create/archive|send|wait` only (`docs/cli.md`) | P1 | M | Idea (framework is theirs `packages/cli-framework`, MIT) |
| `agents wait --until settled|blocked` | Join point for fan-out | **Built** (`belay wait`, exit codes) | - | - | - |
| `--json`, `--quiet`, `schema`, `completion` commands | Machine-readable output and shell completion | **Partial** (`--json`; no completion or schema) | P2 | S | Idea |
| Agents drive the app via MCP | Tool-per-command MCP server (`paradev mcp`, `packages/mcp`) | **Built** per-session MCP (helpers, terminals, browser, git, Mac) | - | - | - |
| Session search and import | `sessions search`, `sessions import` brings external Claude/Codex sessions | **Gap** | P1 | M | Idea |
| Orchestrate skill, race recipe, fan-out recipe | Prompt conventions | **Built** better (typed helpers, races with diff compare) | - | - | - |
| Standup skill ("what did my agents do") | Sweeps workspaces and terminals | **Partial**: day brief and weekly digest in runs; standup per se UNVERIFIED | P2 | S | Idea |
| TypeScript SDK (`packages/sdk`, MIT LICENSE) | Typed client for the cloud API | **Gap** (no public API; local socket only) | P2 | M | Idea |
| API keys, org members, teams, roles | Accounts | **Gap by design** (no accounts, ADR 0027) | P2 | - | No |

### 1.6 Automations, tasks, integrations

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| Automations: title, prompt with @files and slash commands, device, workspace mode (new / same / pick, fresh or continue), agent | RRULE schedule, webhook, event triggers; runs list with retry, pause, resume, archive | **Built**: schedule with catch-up, webhook, file watcher, git poll, history (`automations/`); RRULE syntax UNVERIFIED | - | - | Idea |
| Event triggers: GitHub (many PR and issue events), Slack, Linear, Sentry, Notion, Teams | Provider integrations deliver events to the automation matcher (`shared/automation-matching`) | **Partial**: `automations/sources.ts` parses Slack, Linear, Sentry, GitHub webhook payloads you point at Belay's webhook socket; no hosted receiver, so you must expose a URL yourself | P1 | L | Idea |
| Automation templates gallery and recipes | 11 recipe pages | **Built** (nine recipes, N-27) | - | - | Idea |
| Run "same workspace" with start fresh or resume | | **Partial** UNVERIFIED | P2 | S | Idea |
| Tasks page: Linear and GitHub issues, list/board, filters, semantic search, native tasks, label tree | "Run in workspace" creates one workspace per selected task | **Partial**: `issues.*` for GitHub and Linear, start-from-issue (`IssuesScreen`); no native tasks, board, or multi-select fan-out (UNVERIFIED) | P1 | M | Idea |
| Linear "delegate to agent" via a wrapper script | Shell script + `paradev workspaces create` | **Partial** (needs `belay` CLI create; exists) | P2 | S | Idea |
| Slack bot (create tasks, start cloud workspaces, thread follow-ups, `!stop`) | Hosted app | **Gap** and needs hosting | P2 | L | No (service) |
| Integrations proxy (OAuth tokens held server side, MCP proxy) | `superset mcp`, `plugins connect` | **Partial**: connectors with local secrets (`vault/`, `connectors/`) | P1 | M | Idea |
| Plugins: manifest + skills + MCP, marketplace repo with tags as versions, org plugins | 15 first-party in `plugins/` (ahrefs, autumn, circleback, exa, firecrawl, github, gmail, google-calendar, granola, inngest, linear, neon, notion, peec, paradev) plus 20 doc pages | **Partial**: connector catalogue and probe; no marketplace or one-click plugin bundle | P1 | L | Idea; plugin content only as a reference (their server proxy, manifests keyed to their API) |
| Skills manager, per-agent toggles, managed-marker install | Writes skills into each agent's folder, marker-tagged, auto refresh | **Built** in part (`skills/`, revisions, enable) for Claude; other agents UNVERIFIED | P1 | M | **Yes** (`managed-skills.ts`, `managed-toml-block.ts`) |
| Bundled skills (10x, automate, browser, computer, contribute, doctor, environment, feedback, integrations, orchestrate, page, panes, plugins, setup, standup) | Prompts shipped to agents | **Partial**: Belay's own project skills; no shipped product skills for users' agents | P1 | M | Yes (text), do not reuse names or copy |
| Pages: agent publishes HTML, org link, versions, pinned comments return to agent, visibility just-me/org/everyone, Slack unfurl | Hosted; CLI `pages publish|watch|comments|versions|pull|storage` | **Partial**: local artifacts and report PDF (`reports/`, `HTMLPreview`); no share link, no comments loop | P2 | L | Idea (hosting is theirs) |
| Cloud environments and cloud workspaces (machine sizes, snapshots, secrets, `environments` CLI, BYO cloud) | Vercel Sandbox VMs behind gate; config.toml per environment | **Gap** (out of scope until P11 and ADR 0029) | P2 | L | Idea only |
| Channels (team chat with agents), org, teams | Realtime service | **Gap by design** | P2 | L | No |

### 1.7 Mobile, remote, hosts

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| Mobile app: workspaces list with colour dots, start agent, chat, approve, review diff, merge, pages, terminals, no-project sessions | Expo app over the relay | **Gap** (spike B-024 todo, P10) | P1 | L | Idea; tunnel shape reference `shared/tunnel-protocol.ts` (MIT) |
| Relay (host opens control socket, dial-back splice, tickets) | Worker + Durable Object per host; off by default | **Gap** | P1 | L | Yes for shape, expect to rewrite |
| Hosts: add by SSH, set wake, remote host list, headless `start --daemon` | | **Gap** | P2 | L | Idea |
| Direct LAN or Tailscale URL instead of relay (issue #5360) | Users ask for it | **Gap** (and a chance, see §2) | P1 | M | Idea |
| Keep agents running after quit | Daemon outlives app; host service stops with app | **Built** for shells (`belayd --ptyd`, idle-outs after a minute with nothing attached, gotcha in STATE.md) | - | - | - |

### 1.8 Settings, UI, polish

| Feature | How it works | Belay today | P | Size | Vendorable |
|---|---|---|---|---|---|
| About 25 settings pages | agents, appearance, behavior, browser, connections, files, git, hooks, integrations, keyboard, links, mobile, notifications/ringtones, permissions, presets, projects, security, teams, terminal, usage... | **Partial**: 16 sections in `SettingsScreen`; no git, terminal, links, hooks toggles per agent UI (hooks install exists) | P1 | M | Idea |
| Keyboard shortcut editor with reset | Every hotkey rebindable | **Partial**: Keyboard page exists, scope UNVERIFIED | P0 | M | Idea |
| Command palette | ⌘⇧K (Belay's ⌘K per its docs) | **Built** (`PaletteView`) | - | - | - |
| Light theme, custom themes (JSON import, marketplace) | | **Partial**: themes exist (`Theme.swift`); light theme and import UNVERIFIED | P1 | M | Idea |
| Notification sounds, custom ringtones (MP3/WAV/OGG up to 20 MB) | | **Partial** (haptics, sound unverified) | P1 | S | Idea |
| Dock badge, desktop notifications on finished/waiting | | **Built** (dock badge counts permission + review + failed) | - | - | - |
| Multiple windows, restore on relaunch | Per-window org, page, tabs | **Partial**: per-target windows; restore UNVERIFIED | P2 | M | Idea |
| Usage page: quota meters, token cost over 7/30/90 d, per model/workspace, top sessions, machine resources (⌘⇧U) | Reads provider usage endpoints with the agent credentials | **Partial**: Claude 5-hour and weekly windows via CLI (no credential reads, ADR 0004); per-run cost in runs; no 90-day chart, per-model table, machine resource table | P1 | M | Idea |
| Leaderboard of usage | Opt-in public board | **Gap**, skip | P2 | S | No |
| Onboarding, doctor | `paradev:doctor` skill, Settings health | **Built** (`Onboarding`, `HealthGroup`) | - | - | - |
| Auto-update | Electron updater | **Gap** (Sparkle or own, none yet) | P0 | M | No |
| Settings sync across devices | Needs account | **Gap by design** (backup export/import exists) | P2 | M | - |
| Telemetry, PostHog, Sentry | On by default | Belay: none | - | - | - |
| i18n (Lingui) | | **Gap** | P2 | L | Idea |
| Windows and Linux | Linux AppImage experimental, Windows planned | Mac only by design | - | - | - |

### 1.9 Things Belay has that Paradev lacks (for the "why switch" line)

Approvals on by default with rope cards; the notch; buddies, rooms and memory; races with a diff compare; model routing by task; run inspector with per-run cost; emergency stop; narrow always-allow rules; native Swift app at about 0% idle CPU; free with no account; secrets vault; backup export; day brief and reminders.

## 2. What Paradev gets wrong, and what Belay can exploit

Sources: open GitHub issues sorted by comments (page 1 fetched 2026-12-10: #4018, #405, #6398, #4198, #5583, #4567, #7318, #6822, #5360, #8896), their own docs, and code. Only the first page of issues was read; the rest is UNVERIFIED.

| Complaint or weakness | Evidence | Belay exploit |
|---|---|---|
| Performance: input lag from many git subprocesses across all workspaces; high CPU from rendering; freezes and blank window | issues #4198, #6822, #4567; Electron plus Node daemon plus Bun host | Native app, event-driven git, published idle budgets (`performance.md`). Show a number on the website: idle CPU with 20 workspaces. Make sure Belay actually has a git-watch budget (UNVERIFIED) |
| Cannot name workspace and branch at creation | #6398 (10 comments), #7318 (7) | Already built; say so in migration copy |
| Wants a layer above Project for multi-repo work | #4018 (16 comments, top) | Ship "group" or multi-repo workspace; their only multi-repo is paid cloud |
| No Linux | #405 | Not our fight; skip |
| Relay-only remote, no direct URL | #5360 | Direct LAN/Tailscale pairing with E2E keys; relay optional |
| Remote and mobile are Pro (paid); automations are Pro; Teams triggers Enterprise | `automations.mdx`, `faq.mdx` | Free automations and local remote |
| Approvals off by default (`--dangerously-skip-permissions`, `--yolo` and friends) | `builtin-terminal-agents.ts` | The rope; already the headline |
| Hooks add shims in `~/.paradev/bin` and edit agent configs; troubleshooting page tells users to `which -a claude` for duplicates; status only works for agents launched inside Paradev | `troubleshooting.mdx`, `agent-status.mdx` | Belay observes any session via hooks; keep diff-and-uninstall installer; say "works for sessions you started anywhere" (verify live first) |
| Account confusion: GitHub and Google sign-ins create separate accounts; updates can switch org; "I signed in and everything is gone" | `faq.mdx`, `troubleshooting.mdx` | No accounts, local files only |
| Rename mess: `.superset` vs `.paradev`, `SUPERSET_` vs `PARADEV_` env vars, skills named twice, legacy folder symlink | docs everywhere | Stable names; read their dirs for migration |
| Worktree copies stale settings files (`.claude/settings.local.json` with rotated key) | `troubleshooting.mdx` | Never copy credentials into worktrees |
| Worktree is not a sandbox (admitted); agents share network and files outside | `faq.mdx` | Belay's approvals on outward and write-outside actions are the sandbox story |
| Fish or nushell as login shell breaks agent launches (POSIX assumed) | `troubleshooting.mdx` | Launch via `/bin/zsh -c` or explicit shell; test fish |
| Only GitHub is first-class; GitLab and self-hosted show projects twice across devices | `faq.mdx` | Git-remote-agnostic project identity |
| Handoff sends unredacted terminal output to another provider | `agent-sessions.mdx` | Redact before handoff when Belay builds it |
| Sleeping laptop fails automation runs ("device offline at fire time", retry all) | `troubleshooting.mdx` | Belay's schedule has catch-up already; market it |
| Every project must be a git repo | `faq.mdx` | Offer `git init` card or sessions |
| Update button race; Codex update prompt loops (#5583); nightly release failures (#8896) | issues, troubleshooting | Quality bar for auto-update; test updater on clean machine |

## 3. Top 10 gaps (what to build first)

Ranked by "would a Paradev user stop using Belay without it".

1. **Read `.paradev/config.toml`, `.paradev/config.json` and `.superset/` configs** as an import source into project scripts (with the existing approval fingerprint). Without it, every repo already set up for Paradev needs hand work. S.
2. **Dev-port detection per workspace** with kill and open-in-browser (vendor `packages/port-scanner`). M.
3. **Import existing worktrees** and open a PR as a workspace (new branch / existing branch / PR). S-M.
4. **Auto-update, notarised install** (B-027) so a switcher can trust the install. M, owner work.
5. **Fork session and "continue with another agent"** with redaction; plus auto-resume of interrupted sessions. M.
6. **Wider agent support through vendored wrappers** (Gemini, Cursor, Copilot, Amp, Grok, Pi, Droid) so status works for what people use. L, vendorable.
7. **Remote and mobile** with E2E pairing and a direct-connect mode (B-024, P10). L. This is the biggest user-visible hole and the one Paradev paywalls.
8. **File tree, quick open (⌘P), cross-workspace search**, and a light editor; Paradev users get this in one window. L.
9. **Provider event triggers for automations** (GitHub review requested, Slack, Linear, Sentry) with a way to receive them without the user exposing a port (a forwarder via the same relay, or `gh`/polling for GitHub). L.
10. **Bigger `belay` CLI**: terminals read/send/wait, sessions search/import, `--quiet`, completion, scripts, settings; so the orchestrate habits transfer. M.

Close behind: usage page with 90-day cost and per-model tables (M), in-app browser with Design Mode (L), workspace board and bulk actions (M), keyboard shortcut parity (M), multi-repo grouping (L).

## 4. Migration plan: what a Paradev user needs in order to switch

**What Paradev stores (from docs and code, UNVERIFIED by running):** `~/.paradev` (formerly `~/.superset`, symlinked); worktrees in `~/.paradev/worktrees/<project>/<workspace>`; sessions in `~/.paradev/sessions`; per-repo `.paradev/` or `.superset/` with `config.json` or `config.toml`, `ports.json`, `setup.sh|teardown.sh|run.sh`, `config.local.json`; per-user overrides in `~/.paradev/projects/<abs repo path>/config.json`; terminal scripts, projects, workspaces and layouts in the desktop app's local database (location and schema UNVERIFIED; v2 uses a host-service SQLite, `packages/host-service/src/db`); agent hooks in `~/.claude/settings.json`, `~/.codex/hooks.json` etc. tagged with a marker, shims in `~/.paradev/bin`.

| Step | What the user does | What Belay must provide | P | Size |
|---|---|---|---|---|
| 1. Install side by side | Keep Paradev installed; Belay must not clash with its hooks | Hook installer must coexist with Paradev's marker entries (the Claude hook list allows several; Codex trust and `--enable hooks` UNVERIFIED); never remove entries it does not own. A one-line check "Paradev hooks found, both will fire" | P0 | S |
| 2. Import projects | "Import from Paradev" in Add project | Scan `~/.paradev/worktrees/*` and `~/.superset/worktrees/*`; list repos by `git worktree list`; add each as a project; adopt worktrees as workspaces (the Import worktrees gap) | P0 | M |
| 3. Import repo config | Nothing, if automatic | Read `.paradev/config.toml`, `.paradev/config.json`, `.superset/*` (setup, teardown, run, cwd, ports from `ports.json`) into project scripts; show one approval card with the exact text; map env vars `SUPERSET_ROOT_PATH`, `SUPERSET_WORKSPACE_PATH`, `SUPERSET_WORKSPACE_NAME` and the `PARADEV_` copies so existing scripts keep working; support `config.local.json` before/after and the `~/.paradev/projects/...` override | P0 | S-M |
| 4. Import terminal scripts | One click | Read presets from the Paradev app database if found (UNVERIFIED location and format); otherwise accept `paradev scripts list --json` output pasted or piped in. Map name, commands, cwd, project scope, launch mode | P1 | M |
| 5. Keep running sessions | Resume agent sessions | `sessions import` equivalent: list Claude and Codex sessions found by the agents' own CLIs (no credential reads), offer "resume in Belay" | P1 | M |
| 6. Keyboard parity | Muscle memory | Preset "Paradev keys": ⌘N new workspace, ⌘⇧N quick create, ⌘1-9 switch, ⌘⌥↑/↓ prev/next, ⌘O open in editor, ⌘L changes, ⌘⇧G diff, ⌘B sidebar, ⌘D/⌘⇧D/⌘E split, ⌘W close pane, ⌘P quick open, ⌘T new tab, ⌘K clear, ⌘J focus chat input, ⌘F find, ⌘⇧B browser, ⌘/ shortcuts, ⌘⇧K palette (Belay ⌘K), ⌘⇧U resources, ⌃1-9 terminal scripts. Needs the rebinding editor | P0 | M |
| 7. Agents and accounts | Same logins | Detect agents and CLAUDE_CONFIG_DIR / CODEX_HOME profiles (Belay `accounts.*` already uses them); verify Paradev's profile dir is adoptable (UNVERIFIED path) | P1 | S |
| 8. Skills and MCP | Keep skills | Paradev writes marker-tagged skills and MCP entries into agent folders. Belay should list them, leave them alone, and offer to disable if both apps are installed | P1 | S |
| 9. Automations | Recreate | Read `paradev automations list --json` and convert schedule (RRULE) and prompt; triggers from GitHub, Slack, Linear, Sentry need Belay's webhook route (see gap 9) | P2 | M |
| 10. Tasks and Linear | Keep issues | Belay's Linear and GitHub issue sources use the user's own tokens; no import needed | - | - |
| 11. Remote and mobile | Phone use | No equivalent until P10; say so in migration copy. Do not promise parity | P1 | L |
| 12. Pages | Existing shared pages | Not importable (hosted by them); `paradev pages pull` exists in their CLI so the user can export HTML first | P2 | S |
| 13. Leaving cleanly | Remove Paradev | Document: quit Paradev, remove its hook entries in Settings > Agents toggles, then run Belay's installer; worktrees stay on disk and are plain git | P1 | S |

**Migration copy angles (from §2):** "your worktrees are plain git, nothing to convert"; "no account, so no lost-workspaces-after-sign-in"; "approvals on"; "idle CPU number"; "branch name is yours".

## 5. Licensing notes for vendoring

- MIT: the permission and copyright notice (`Copyright (c) 2025-2026 Superset Inc.`) must stay with copied substantial portions. Belay already has the Paradev row in `THIRD_PARTY_NOTICES.md` (line 11 and the section at line 458) and the pinned commit `d58c017d` in `refs.lock`. Each new vendored file needs the `// Adapted from Paradev (MIT), <path> @ d58c017` header (AGENTS.md).
- Re-read `LICENSE.md` at the pinned commit (done: MIT) and re-check at any later bump; a third-party listing disagreed about older licences (paradev-analysis.md §6), UNVERIFIED for history before the pin.
- `packages/sdk/LICENSE` is a separate licence file: read it before vendoring any SDK code (UNVERIFIED content).
- Do not take: name, logo, plugin catalogue content tied to their hosted proxy (`manifests.generated.ts`, `SUPERSET_HOSTED_PLUGINS` servers), docs copy, art.
- Best vendoring candidates beyond the existing list: `packages/port-scanner`, `packages/agent-setup/src/agent-wrappers-*.ts` and `managed-skills.ts`, `managed-toml-block.ts`, `packages/cli-framework`, `packages/cli/src/commands/start/` (manifest liveness), tag-folder store, and the teleport bundle format (idea only).
