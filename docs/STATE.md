# STATE: Belay
Updated: 2026-12-02. Branch `feat/agent-parity` (a replacement for the terminal: slash menu, @ files, attachments, context, sessions, voice, shells that stay), on top of `feat/agent-tools` (merged). B-023 (push, PR, merge, review as cards) is merged in from `feat/pr-review`.

## How to use this file (ship-loop)
- One ticket per fresh session. Pick the first `todo` ticket whose "Blocked by" tickets are `done`; set it to `doing`; work on its own branch (`<type>/<topic>`); one commit per task; update `CHANGELOG.md`; set it to `done` with the commit or branch.
- Before you start: read this file, then `status.md` (what exists), then `roadmap.md` for the ticket's phase, then only the docs the ticket names.
- When you finish, fill the handoff note at the bottom and add any new tickets you discovered. Never present a guess as a fact: write **UNVERIFIED**.
- Ticket format (when a ticket needs more than one line): `.claude/skills/ship-loop/templates/TICKET.md` into `docs/tickets/B-0xx-<slug>.md`.

## Read order (new agent: do this first)
1. This file  2. `docs/status.md`  3. `docs/roadmap.md` (your phase)  4. `docs/feature-matrix.md` (why)  5. `docs/design.md` and `docs/ui-inventory.md` (frontend only)  6. your ticket.
   Engine or agent-window tickets (B-014 to B-021, B-028, B-034 to B-038): also read `docs/agent-integration.md` (the phases A1 to A7 are in §9) and ADR 0030.

## Repo rules (one line each)
- Swift renders, TypeScript decides (ADR 0001). Protocol v1 is the only link (`core/packages/protocol`).
- Fail open, never auto-allow (ADR 0005). Never read agent credentials (ADR 0004). No GPL code (ADR 0003). dusk bot is study-only (ADR 0008, 0018).
- Only real things on screen; demo data only behind `--buddies-demo`. Unknowns are written UNVERIFIED.
- Build: `cd apps/mac && swift build` (0 warnings); tests: `apps/mac/scripts/widgets-selftest.sh`, `cd core/packages/belayd && bun test`; checks: `.claude/skills/belay/scripts/verify-repo.sh`.
- Conventional Commits, one task per commit, `CHANGELOG.md` under `[Unreleased]`, attribution trailer. `main` is checked out in another worktree: do not move it; do not push unless asked.
- Never press macOS permission prompts, start playback, or change the owner's settings.

## Done (exists today)
| Area | What exists |
|---|---|
| Notch shell | Own non-activating panel, live activities, widgets and pages, themes (tokens), performance modes, haptics. 0% CPU closed |
| Smart notch | Settings switch (ADR 0028): off hides the panel and stops hover polling and the audio tap |
| Regular Mac app | Dock icon, real menu bar, Base camp at launch, reopen from the Dock, menu bar item |
| Buddies | Unlimited, 15 characters cycle with new names (ADR 0027); buddies make buddies with depth, reach and freedom rules (ADR 0026); lineage list |
| Crew core (`belayd`) | Registry, router, routines and scheduler, task state machine with limits, engine detection and sign-in through the vendor CLI (ADR 0025) |
| Workspaces (`belayd`) | Add project, worktree per task on `belay/<title>`, status, diff, local commit (never pushes), archive inside the managed root; persisted; 96 tests; API in `core/WORKSPACES.md` |
| Base camp UI | Title bar tabs, rail, workspace and buddy lists, new-workspace prompt, conversation, side panel (environment, lineage, Changes with real diffs and commit), profile, per-target windows; sentence-case, Paradev-shaped |
| Chat parts | Code blocks (Copy, fold), Copy under messages, suggestion chips, 720 pt column, lettered approval card (demo data) |
| Settings inside Base camp | The old panes as a page; separate Settings window removed |
| Standalone app | `apps/mac/scripts/make-dmg.sh` builds a DMG with `belayd` compiled inside (ad-hoc signed); verified by launching from the mounted image |
| Agents page (Phase A1) | Base camp rail item "Agents": every agent on the Mac with sign-in, plan, real usage windows (Claude: 5-hour and weekly with reset times), models with effort levels, modes, sub-agent names and providers, read by asking each agent's own CLI (`engines.insight`, ADR 0030). Claude and OpenCode checked on a real Mac; 117 `belayd` tests |
| Agent chat (Phase A2) | `agent.send/stop/approve` in `belayd`: Claude Code over stream-json and OpenCode over ACP, one session per workspace, approval cards, Stop, resume, Local workspaces. Base camp: agent, model and mode pills, Worktree or Local, tool rows, approval card, hover labels. The engine starts with the app. 148 `belayd` tests; Claude verified live end to end |
| Agent tools (A3, A4, A6; ADR 0033) | Every agent Belay starts gets a per-session MCP server with five switchable reaches: helpers (spawn, wait, read, message, stop; own worktree, parent link, depth 2, five at once), terminals (real PTY, risky commands always ask), browser (own-profile Brave/Chrome over CDP), git (push and PR always ask), the Mac (10-minute lease, off by default). Base camp: Activity tab (helpers, terminals, browser picture, Take back), Settings → Agents → What agents can reach. **Verified live with real Claude:** `terminal_run` after a card; a helper started, working and joined with `wait_agent`. 189 `belayd` tests incl. real PTY, real headless Chromium |
| Terminal parity (A4, A5) | `/` menu and `@` files from the CLI and git; attachments (button, drop, paste); context meter and compact; sessions kept and switchable; tool rows open to command, diff or output; plan and question cards (verified live); shells owned by `belayd --ptyd` so they survive quitting the app (tested) and can be opened and typed in from the Activity tab; voice input with the on-device model; Mac permission status, banner and global Esc. 201 `belayd` tests. **UNVERIFIED live:** voice, Mac tools and Esc, picture attachments, ⌘V paste of a picture |
| Research and plans | `feature-matrix.md`, `roadmap.md`, `paradev-analysis.md`, `workspace-plan.md`, ADRs 0022 to 0028 |

**Demo-only (not real yet):** agent replies, running work, the approval card on a real agent, routines doing work, usage. **Unverified:** a Finder double-click launch bringing Base camp to the front; the real (non-demo) new-workspace flow through the folder chooser; notarization with a bundled binary.

## Board (next work, in order)
Sizes: S under half a day, M about a day, L several days. "Owner" marks items only the owner can do.

| ID | Title | Phase | Size | Blocked by | Acceptance test | Status |
|---|---|---|---|---|---|---|
| B-034 | Agent layer A1: Agents page (detect, plan, usage, models, modes) | A1 | L | – | The page shows real Claude usage and models and OpenCode models on a real Mac; not-installed agents say so; no demo data | **done** (2026-11-30, `feat/agents-phase1`) |
| B-035 | Agent layer A2: engine runtime. Claude Code over stream-json and any ACP agent over stdio (OpenCode wired); `agent.send/stop/approve`; permission requests become cards; resume; Local workspaces | A2 | L | – | Real Claude answers in a workspace, the card comes before the file exists, Stop works (verified live); ACP covered by a spec fake plus live up to session/new | **done** (2026-12-01, `feat/agents-phase1`) |
| B-036 | Agent layer A2: agent, model and mode pills in the box and every conversation, Worktree or Local, send and Stop, approval card, hover labels | A2 | M | B-035 | Switching mode or model changes the next turn; unsupported modes are not offered; Full access asks first | **done** (2026-12-01) |
| B-037 | Agent layer A3: Sessions list and Projects section; several sessions at once; sub-agent spawn and `wait` | A3 | L | B-019 | Two agents work in two worktrees at once; an agent spawns and waits for a helper; lineage shows it | **done** (2026-12-01, `feat/agent-tools`): helpers are workspaces with a `parent`, started by `spawn_agent`; reuse-first buddy naming not done (helpers are workspaces, not buddies) |
| B-038 | Agent layer A5: Codex, Cursor and Antigravity insight (usage, models, modes) as far as each CLI can say | A5 | M | B-014 | Each agent shows real data or "not reported" with a reason; UNVERIFIED rows flip to verified | todo |
| B-039 | Agent layer A2b: add your own ACP agent by name and command in Settings → Agents (`acp.json`, open engine ids, `initialize` probe, models and modes from an explicit `session/new`) | A2b | L | B-035 | A custom command appears in the list and chats; nothing is installed for the user | **done** (2026-12-01, `feat/agents-phase1`) |
| B-040 | Agent layer A2b: chat transcripts per workspace in belayd, replayed after a restart | A2b | M | B-035 | Quit and reopen: the conversation is there and the next message resumes the same session | **done** (2026-12-01; also buddy chats) |
| B-041 | Agent layer A5: voice input in the box (push-to-talk, on-device, Clicky's MIT code) | A5 | M | – | Hold a key, speak, the words land in the box; the microphone permission is asked once and never auto-pressed | todo |
| B-042 | Agent layer A2b: effort picker for models that list effort levels; "always allow" for one tool, remembered per workspace | A2b | M | B-035 | The next turn uses the chosen effort; an always-allowed tool stops asking, and can be revoked | **half done**: effort meter done; \"always allow\" still todo |
| B-043 | Automations: prompt + trigger (schedule with catch-up, webhook socket and `belay-trigger`, file watcher, git poll, provider sources), asking-only modes, run history, limits; Base camp Automations page | A4 | L | B-035 | A weekday schedule, a webhook post, a file change and a new commit each start a run in a fresh worktree that asks like any other; a blocked run shows needs-you; history and secrets survive a restart | **done** (2026-12-02, `feat/automations`; ADR 0034) |
| B-041 | Agent layer A5: voice input in the box (push-to-talk, on-device, Clicky's MIT code) | A5 | M | – | Hold a key, speak, the words land in the box; the microphone permission is asked once and never auto-pressed | **built** (toggle button and ⌘⇧D, own code on Apple's speech API, not Clicky's); needs the owner to press it once to verify |
| B-042 | Agent layer A2b: effort picker for models that list effort levels; "always allow" for one tool, remembered per workspace | A2b | M | B-035 | The next turn uses the chosen effort; an always-allowed tool stops asking, and can be revoked | **done** (2026-12-02, `feat/always-allow`): effort meter and always allow (narrow rules, revocable) |
| B-044 | Rooms: several buddies share a thread; routing, typed handoffs with loop protection, approval cards in the room, mute/remove | – | M | B-035 | Message routes to the addressed buddy; handoff limits hold; Rooms in Base camp | **done** (2026-12-02, `feat/rooms-notes-connectors`) |
| B-045 | Notes: per-buddy notes, Notes tab, prompt injection within a budget, `remember` card the user accepts | – | M | B-035 | Notes are editable and in the prompt; nothing is saved without the user | **done** (2026-12-02) |
| B-046 | Connectors: MCP server registry, per-buddy switches, probe, templates, ask-first and untrusted | – | M | B-035 | A fake stdio server is probed; connector tools ask first; secrets never returned | **done** (2026-12-02) |
| B-050 | Project page and scripts: icon, base branch, default agent, setup/run/teardown scripts, branch prefix | PX | M | – | A new workspace runs the project's setup script; settings persist | **done** (2026-12-04, `feat/project-page`; Save bar, approved state and the live setup terminal not seen on screen, UNVERIFIED) |
| B-051 | Terminal splits and tabs in a workspace | PX | M | B-013 | Two terminals side by side survive a restart | todo |
| B-052 | Codex adapter in chat mode (RPC), approvals as cards | PX | L | B-035 | Real Codex answers in a workspace; a card comes before a write | todo |
| B-053 | `belay` CLI for users and outside agents (workspaces, agents, wait until settled or blocked) | PX | M | B-035 | An outside agent starts a workspace and waits for it | todo |
| B-054 | Pull requests page: list, checks status, open one into review | PX | M | B-023 | Your open PRs show with checks; one opens in review | todo |
| B-055 | Issue sources (Linear, GitHub) and start a workspace from an issue | PX | M | B-046 | An issue becomes a workspace with its text as the prompt | todo |
| B-056 | Provider triggers for automations (GitHub review request, Slack, Linear, Sentry) | PX | M | B-043 | A review request starts a run | todo |
| B-057 | Skills and plugin manager: browse, install, per-agent toggle, diff before editing agent config | PX | L | B-016 | Install a skill, see the diff, remove it cleanly | todo |
| B-058 | Pages: agent-made HTML docs saved in a workspace and opened in the app (share link later) | PX | M | B-035 | An agent publishes a page and it opens in Belay | todo |
| B-059 | In-app browser pane and dev-port detection per workspace | PX | L | B-025 | A running dev server appears and opens in the pane | todo |
| B-001 | Custom dropdown component (`BCDropdown`, menu host, replaces the macOS menu in Settings, composer, pickers, Open in) | FE | M | – | No `Menu`/`Picker(.menu)` left in Base camp or Settings; opens under the control, flips above near the bottom, Esc and outside click close; VoiceOver reads options | **done** (2026-11-30) |
| B-002 | New Settings: side-panel sections (General, Notch, Widgets, Appearance, Buddies and agents, Workspaces, Privacy, Keyboard, About) with custom controls | FE | L | B-001 | Every existing option reachable; each setting changes something real; no dead toggles; no native tab bar | **done** (2026-11-30) |
| B-003 | Title bar alignment: list toggle in line with the window buttons, safe-area fix, taller unified title bar | FE | S | – | Toggle and tabs centred with the traffic lights at 1000 pt and 1500 pt wide | **done** (2026-11-30) |
| B-031 | Draggable resize handles (sidebar 200 to 420 pt, side panel 260 to 560 pt, double-click resets); only the title bar drags the window | FE | S | – | Dragging a handle never moves the window; sizes persist and are clamped | **done** (2026-11-30) |
| B-032 | Notch widgets settings as page chips, a widget tile grid and one inspector | FE | M | B-002 | No repeated per-widget rows; every widget size, page, order and visibility still editable | **done** (2026-11-30) |
| B-033 | Rename "Base camp" in the UI to "Belay" / "Home" | FE | S | – | No visible "Base camp" string | **done** (2026-11-30) |
| B-004 | Light theme for Base camp (dusk-like light, follows system or a setting) | FE | M | B-002 | Every Base camp screen legible in light and dark; screenshots of both | todo |
| B-005 | Command palette (⌘K): jump to a buddy, workspace, setting, or run "new workspace" | FE | M | B-001 | ⌘K opens, fuzzy match, Return acts, Esc closes | todo |
| B-006 | Keyboard shortcut editor (Settings → Keyboard): list, rebind, conflict warning | FE | M | B-002 | Rebinding ⌘N persists and works; conflicts are shown | todo |
| B-007 | Notification sounds and dock badge for "needs you" (chime on finish, badge count) | FE | S | B-002 | A task finishing plays the chosen sound; badge shows the count; both can be turned off | todo |
| B-008 | Onboarding: first run finds installed AI CLIs, explains hooks, offers a first task | FE | M | – | A new user reaches a first workspace in under 2 minutes; nothing runs unasked | todo |
| B-009 | Empty and error states pass (no project, no engine, offline, denied permission) | FE | S | – | Each state has one calm line and one next action; listed in `ui-inventory.md` | todo |
| B-010 | Accessibility pass: labels, focus order, reduced motion, contrast, text size and density in Settings | FE | M | B-002 | VoiceOver reads every control; Tab reaches everything; contrast clears 4.5:1 | todo |
| B-011 | Plain-language mode: hide git words by default, show them with a switch | FE | S | B-002 | Default view says "task" and "its own copy", not "worktree" and "branch" | todo |
| B-012 | Spike: PTY owner (can Bun host a PTY, else Swift `forkpty` or Node) | P3 | M | – | `docs/spikes/pty-owner.md`: survives app quit, reattaches with replay, CPU measured with 4 busy terminals | **half done**: Bun hosts PTYs (verified, used for agent terminals); surviving an app quit still needs a separate owner |
| B-013 | Spike: terminal view (SwiftTerm licence and fit, or xterm.js in WKWebView) | P3 | M | – | `docs/spikes/terminal-view.md` with licence, screenshots and CPU | **built, not yet seen on screen** (`feat/terminal-emulator`): no SwiftTerm; own emulator and AppKit view, 90+ self-test checks pass; looks, feel and idle CPU UNVERIFIED, so no spike doc or screenshots yet |
| B-014 | Spike: non-interactive flags and resume for `claude`, `codex`, `cursor-agent`, `gemini`, `opencode`, `grok` | P3 | M | – | `docs/spikes/engine-flags.md` with commands run and results | todo |
| B-015 | Spike: rope on chat mode (map an adapter's approval request onto `ApprovalBroker` with no second path) | P2 | M | B-014 | `docs/spikes/rope-chat.md`; one real approval round trip | todo |
| B-016 | Session bus: `belay-hook` shim, session store and states, Claude Code and Codex hooks with a diff-previewed, removable installer | P1 | L | – | Three agents show correct states in under 150 ms; uninstall leaves the user's own hooks untouched | **done in code** (2026-12-02, `feat/session-bus`, ADR 0035): shim round trip measured at about 15 ms; 72 tests incl. the shim as a real process. NOT yet run against a real Claude Code or Codex session (see UNVERIFIED below) |
| B-017 | Real Agents list in the notch and Base camp (replace demo data), jump to terminal | P1 | M | B-016 | A real session appears and updates; click focuses its terminal | **done in code** (2026-12-02): sidebar "On your Mac", notch "On your Mac" widget, Dock badge, Settings → Agents hook controls with diff. Click activates the terminal app only; not seen on screen with a real session |
| B-018 | Rope: approval card, Needs-you inbox, danger rules, audit log, levels Ask / Auto-accept edits / Auto-review / Full access (default Ask) | P2 | L | B-016 | A real command is approved from the notch in under 1 s; ≥ 50 rule tests pass; Full access needs a warning | todo |
| B-019 | Engine runtime v1 in chat mode (Claude Code and Codex), replies, steer, stop | P3 | L | B-014, B-015 | A buddy answers in a workspace; "engine isn't built" notice gone | todo |
| B-020 | `belay-ptyd` and the embedded terminal pane | P3 | L | B-012, B-013 | Quit Belay, reopen: the shell is still running with its output | **mostly done**: `belayd --ptyd` owns shells and they are adopted after a restart (tested); the pane is now the emulator view (B-013, `feat/terminal-emulator`; built and self-tested, not yet seen on screen: UNVERIFIED looks, vim in a real shell, idle CPU) |
| B-021 | Working-at-once setting, usage and limit meters | P4 | M | B-019 | Extra work queues; the meter shows session and weekly use | todo |
| B-022 | Race agents on one prompt with a diff compare view | P4 | L | B-019 | One prompt, three worktrees, side-by-side diffs, pick one | **done** (2026-12-02, `feat/race`; engine, page and compare built and tested with fake agents; a live race with real agents is UNVERIFIED) |
| B-023 | Push, PR create and merge through the rope; `gh` optional | P5 | L | B-018 | A buddy's change becomes a merged PR with one approval card for the push | **done in code** (2026-12-02, `feat/pr-review`): stage/commit/push/PR/merge as cards, review comments, Send to agent; tested against a local bare origin and a fake `gh`. Real GitHub and `gh` output shapes UNVERIFIED; the agent's `git_push`/`git_pr` tools exist (`tools/git.ts`) but no tool host calls them yet |
| B-024 | Spike: pairing crypto and the relay (X25519 or Noise-style, Cloudflare Worker splice, cost) | P10 | M | – | `docs/spikes/pairing-relay.md` with a threat model | todo |
| B-025 | Spike: in-app browser (WKWebView vs Chromium) and dev-port detection cost | P6 | M | – | `docs/spikes/browser.md` with CPU numbers | **half done**: agents drive the user's own Chromium-family browser over CDP (works); an in-app pane and dev-port detection still todo |
| B-026 | Spike: computer lease and Accessibility driver (`cua-driver` licence, Esc takeback) | P7 | M | B-018 | `docs/spikes/computer-lease.md`; one lease, Esc revokes in under 100 ms | **half done**: lease, screenshot, click, type, key, scroll built on built-in macOS tools; **UNVERIFIED live** (needs the owner's Screen Recording and Accessibility permissions); the global Esc takeback is not built (a Take back button exists) |
| B-027 | Owner: Apple Developer Program, Developer ID certificate, notarization of app and DMG | P14 | – | – | Opens with a double-click on another Mac, no warnings | todo (owner) |
| B-028 | Owner: send the Anthropic question about launching the user's own `claude` from Belay | P3 | – | – | A written answer is saved in `docs/` | todo (owner) |
| B-029 | Owner: decide the free/paid line and write ADR 0029 (accounts and plans) | P13 | – | – | ADR accepted; nothing depends on an account before it | todo (owner) |
| B-030 | Owner: Expo/EAS, Cloudflare and APNs accounts for the phone app | P10 | – | – | Accounts exist; keys stored outside the repo | todo (owner) |

## Decisions log
- 2026-11-30: buddies are unlimited; limits are on work in progress, not on count (ADR 0027).
- 2026-11-30: free now, sign-in and paid plans later; nothing depends on an account until a new ADR (ADR 0027).
- 2026-11-30: Belay is a regular Mac app; Base camp is home; Settings live inside it; the notch is an optional "Smart notch"; ships as a DMG with `belayd` inside (ADR 0028).
- 2026-11-30: a constant animation re-lays-out the whole Base camp window (a shimmer measured 22% CPU): no idle loops.
- 2026-12-01: chat runs through the user's own agent (Claude Code over stream-json, others over ACP); approvals are only the user's answer; Local workspaces (ADR 0031).
- 2026-11-30: agents are the user's own CLIs and ACP agents; plan, usage, models and modes are read by asking the agent, never from credential files; phases A1 to A7 (ADR 0030, `docs/agent-integration.md`).
- 2026-11-30: Paradev (MIT) is in `refs.lock` and may be vendored; dusk bot stays study-only.

## Open questions
- **Session bus UNVERIFIED (B-016/B-017), check with real agents:** (1) Claude Code `async: true` on every status hook and the `Notification` types `permission_prompt`, `elicitation_dialog`; (2) Codex: that `~/.codex/hooks.json` is read, which events fire (`SessionEnd`, `Interrupt`, `SubagentStart`), that it needs `--enable hooks` and per-hook trust (Paradev passes both; Belay never adds a trust-bypass flag), and whether `async` is accepted; (3) that a held Claude `PermissionRequest` blocks the terminal prompt until released, and that its answer shape is accepted in an interactive session (A0 verified `-p` only); (4) `__CFBundleIdentifier` is inherited by shells in each terminal; (5) `CLAUDECODE=1` inside Claude's Bash tool; (6) `process.execPath`/`Bun.main` form of the installed command in the compiled belayd; (7) a killed agent sends no SessionEnd: Belay shows it idle after 15 min and forgets it after 12 h; (8) whether hooks also fire for sessions under `CLAUDE_CONFIG_DIR` accounts (Belay edits only `~/.claude` and `~/.codex`); (9) Belay-run chats are ignored through `BELAY_MANAGED_SESSION=1`, not seen end to end.
- Does Bun host PTYs, or do we write `belay-ptyd` in Swift or Node? (B-012)
- Is a Finder double-click launch brought to the front reliably? (UNVERIFIED; owner can check)
- WKWebView or Chromium for the in-app browser? (B-025, owner)
- Does the hosted relay need a new ADR given "no accounts, no cloud" history? (owner, with B-029)
- Notarization with an 89 MB bundled Bun binary: hardened-runtime entitlements needed? (UNVERIFIED, B-027)

## Handoff note
**B-050 (2026-12-04, `feat/project-page`):** project page, settings, repo `.belay/config.toml` with a per-project approval card, setup/teardown/run in terminals. Untested by eye: Save/Revert bar, the approved card, the setup terminal opening in the UI (Swift has no button for Run yet; the request exists). Repo-script approval is by fingerprint, so editing the file re-asks. Races and buddy-made helper workspaces do not run setup yet.

**Latest (2026-12-02):** branch `feat/agent-parity`, see the CHANGELOG entry "a replacement for the terminal". Still missing against Paradev and the terminal: a real terminal emulator view (B-013), hooks and a session bus for agents started outside Belay (B-016), an in-app browser pane and dev-port detection (B-025), PR review, automations beyond routines, mobile and relay. Gotcha: the PTY daemon is detached and idles out after a minute with no shells and no client.

**Before that (2026-12-01, night):** branch `feat/agent-tools` adds the tool layer (ADR 0033). To try it: open Base camp, make a workspace, ask the agent to "start a helper that ..." or "run a command in a terminal"; cards appear; the Activity tab shows what it did. Not done: terminals surviving an app quit (B-020), a global Esc for the Mac lease, "always allow" remembered across restarts (B-042), tools for ACP agents verified live, a visual pass on the Activity tab (built and compiled, not screenshotted). Gotcha: Bun's `socket.write` can be partial; use `tools/sockwrite.ts`. `main` is in another worktree, so the branch is not merged; nothing is pushed.

**Earlier:** Last session: Base camp rebuilt after Paradev and T3 Code, Settings merged into it, Smart notch switch, DMG with `belayd` inside, chatcn-style chat parts; docs fork wrote `feature-matrix.md`, `roadmap.md`, this file, and refreshed `status.md`. The lead is building the custom dropdown (B-001), new Settings (B-002) and the title bar fix (B-003) at the same time as this was written.
Next: B-016 (session bus) is the first backend ticket; B-012 to B-015 are spikes that can run in parallel. Gotchas: `main` lives in another worktree; the demo flag `--buddies-demo` fills Base camp with sample data and must never be the default; the notch opens when the pointer is near the top of the screen, which inflates CPU measurements.
