# Gap analysis: T3 Code vs Belay

**Written:** 2026-12-10. **Sources:** `refs/t3code` (shallow clone, HEAD of 2026-12-09, ~35k files; read: README, TRADEMARK, `docs/user/*` (60+ pages, headings and key sections), `packages/contracts` keybinding ids, `apps/server/src` and `apps/web/src/routes` and `apps/mobile/src/features` directory listings, marketing pages), plus the GitHub API and release list. "Belay today" is checked against `docs/STATE.md` (2026-12-02 to 12-07 entries), `core/packages/belayd/src` and `apps/mac/Sources/Belay` by directory and keyword search, not by running the app. Claims taken from docs only (code not opened) are marked **docs-only**. Anything not verified is **UNVERIFIED**.

## 1. License and what we may take

- **Code: MIT**, copyright "2026 T3 Tools Inc." (`LICENSE`, GitHub reports MIT). Stars 95,016, forks 16,217, repo created 2026-02-08.
- **Marks are excluded** (`TRADEMARK.md`): the names "T3 Code", "T3 Connect", "T3 Tools", the T3 wordmark, logos, app icons, `assets/`, and the domains t3.codes and app.t3.codes. A fork must use its own branding and say it is unofficial. Plain-text factual attribution is allowed.
- **May vendor** (through `scripts/vendor.sh`, after adding it to `refs.lock`, with provenance headers and a `THIRD_PARTY_NOTICES.md` row; MIT needs the copyright notice kept): TypeScript logic that fits `belayd` (Bun/TS): `packages/effect-acp`, `provider-acp`, `provider-acp-registry` (ACP client and registry), `effect-codex-app-server` (Codex app-server RPC client, relevant to our half-done Codex adapter B-052), `source-control-*` (GitHub, GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps clients), `issue-tracker-linear`, `issue-tracker-jira`, `secret-provider-onepassword`, `ssh`, `tailscale`, parts of `apps/server/src/{git,vcs,checkpointing,usage,scheduledTasks,mcp,guest,pullRequest,review}`, keybinding rule parser, i18n key-check script, `native/resource-monitor` (Rust), `packages/audio-cpp`. Caveat: the server is written on Effect-TS, so files drag in Effect; adapting is often a rewrite, not a copy. Weigh this per file.
- **Must clean-room / not usable:** all React/Electron/Expo UI (our UI is SwiftUI, so the only transferable thing is behavior), the T3 name, logo, "retro 95" marketing art and copy, the hosted **T3 Connect** relay and account service (closed service, only the client is in the repo), App Store/Play listings. Do not name Belay features "T3 anything". Our AGENTS.md rule 7 already bans vendor names in branding.
- Verdict: T3 is a **legitimate vendoring source** for protocol clients and git-host plumbing. It is not a source for UI. Prefer reading it as a spec for behavior.

## 2. Feature inventory

Status key: **Built** = exists in repo and (per STATE.md) works; **Partial** = built in core or demo only, or one slice of it; **Gap** = nothing found. Priority is for *beating* T3 Code for our audience (Mac users who want supervised agents; P0 = must have to be taken seriously, P1 = should, P2 = later). Size: S under 3 days, M about a week, L more than a week.

### 2.1 Providers and models

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Drive installed agent CLIs (Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, Cursor) | Per-provider adapter in the server spawns the user's CLI/SDK; no token resale | Partial: Claude Code (stream-json) and OpenCode (ACP) work; Codex half done (B-052); Cursor/Antigravity insight only (B-038); no Grok, Kiro, Pi, Muse, fx | P0 | L |
| Any ACP agent (registry + local command) | ACP client over stdio, registry probe lists installable agents | Partial: B-039 custom ACP agent by command is planned/done in part; no registry browser | P1 | M |
| Switch provider/model mid-thread with portable context | History is replayed as a bounded summary into the new provider (16k-token cap default) | Gap (we switch per turn inside one session) | P1 | M |
| Model picker, custom models, effort/thinking tiers, service tier | Per-provider options; custom ids added in settings | Partial: pills for agent/model/mode; effort picker B-042 | P1 | S |
| Compare: Shift-click several models, one thread+worktree each | Fans one prompt out | Built: Race (B-022) with side-by-side compare, and ours picks a winner | - | - |
| Multi-account per provider (`CLAUDE_CONFIG_DIR`, Codex shadow home) | Several config dirs, each an instance | Gap (and ADR 0004 forbids touching credential files; we would pass env only) | P2 | M |
| Install and sign in to agents from the app (welcome page "Set up all") | Runs installer/login commands | Partial: Agents page detects and signs in through vendor CLI (ADR 0025); no one-click install | P1 | M |
| Import existing Claude/Codex/Pi sessions as threads | Reads local session history | Gap (ADR 0004 blocks reading session files; hooks-only route) | P2 | M |
| Provider update checks, model catalog refresh | Background poll | Gap | P2 | S |
| Text-generation models for titles, commit and PR text (OpenAI, Anthropic, OpenRouter, Ollama) | Separate cheap model for chores | Partial: local model/OpenAI-compatible agents exist (B-066); no dedicated "chore model" | P1 | S |
| Local models | Only for text-gen, "no local-model focus" | Built: Ollama/LM Studio as full agents (B-066, in code) | - | - |

### 2.2 Threads, sidebar, organisation

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Thread per task, project list, new thread in project | Core model | Built (workspaces and sessions) | - | - |
| Scratch threads without a project | Empty managed folder | Partial: "Local workspaces"; no scratch folder cleanup | P2 | S |
| Pin, reorder, Pinned/Active/Settled/Snoozed sections | Drag between sections, undo toast | Partial: snooze/settle words exist in belayd; UI of sections UNVERIFIED | P1 | M |
| Auto-settle after 7 days or PR merge; per-thread "never" | Server job | Partial (settle logic in belayd, trigger rules UNVERIFIED) | P1 | S |
| Thread groups (beta), auto-group agent-started threads | Named groups, agent-readable | Partial: lineage list groups helpers under parent; no manual groups | P2 | M |
| "Working" section, group by project | Sidebar views | Gap | P2 | S |
| Background send (Cmd+Enter opens next draft), send-and-go-next | Keyboard flow | Gap | P1 | S |
| Command palette searching threads/messages/PRs across hosts | Cmd+K | Partial: palette built (B-005); message-content search Gap | P1 | M |
| Open thread beside, pop out into window | Split view / second window | Partial: per-target windows exist | P2 | M |
| Side chats (`/side`, `/btw`, ask about selection) | Throwaway child thread, results brought back | Gap | P1 | M |
| Drag files onto a thread row | Attaches to composer | Gap | P2 | S |
| Thread details card (branch, PR, ports, usage limits, linked items, servers) | Right-panel card, rows toggleable | Partial: side panel with environment, lineage, Changes | P1 | M |
| Running dev servers per thread, open/stop | Detects ports from thread terminals | Gap (B-059 todo) | P1 | M |
| Prompt links and thread links (`t3code://`, app.t3.codes) | Prefilled draft via URL | Gap | P2 | S |
| Copy reference (PR URL or thread chip) | Chips paste into composer | Gap | P2 | S |

### 2.3 Composer

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Rich-text composer (code blocks, lists, undo grouping, RTL) | Rich editor over markdown | Partial: box with slash menu, `@` files, attachments | P1 | M |
| Queue vs steer while agent runs; send-oldest-now; edit queued | Queue held server-side; steer injects into turn | Partial: queue present (35 Swift hits); steer not found | P0 | M |
| `@` threads, projects, models; `#` PRs | Typed mention sources | Partial: `@` files only | P1 | M |
| Large paste becomes a file attachment | 32 KiB threshold | Gap | P2 | S |
| Images (HEIC convert, resize), files up to 2 GiB local, video path | Upload pipeline | Partial: attachments (button, drop, paste) | P1 | S |
| Prompt stash, recall sent prompt, suggested next prompt | Local stores | Gap | P2 | S |
| Edit an earlier prompt with revert (conversation only, or files too) | Checkpoints before each turn | Gap (checkpoint hits are not product code) | P0 | L |
| Cite a passage of a reply into the composer | Selection toolbar | Gap | P2 | S |
| `/goal` persistent goals (Codex/Claude/OpenCode) | Forwards to provider goal command | Partial: "goal" appears in belayd/Swift; scope UNVERIFIED | P2 | S |
| Slash commands and skills menu | Provider commands plus skills | Built (`/` menu from CLI) | - | - |
| Voice dictation: on-device model, cloud, environment; dictionaries; cleanup | Whisper-style local engine in `packages/audio-cpp`; push-to-talk | Built (B-041 built; on-device) ; dictionaries and cleanup Gap | P2 | S |
| Read replies aloud | TTS | Built (B-067, system voices; audio UNVERIFIED) | - | - |
| Usage-limit "Resume at reset" / snooze until reset | Parses reset time | Gap | P1 | S |

### 2.4 Permissions and safety

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Four modes: Supervised, Auto-accept edits, Auto, Full access | Mapped onto each provider's modes; subagents cannot exceed parent | Built: Ask / Auto-accept edits / Auto-review / Full access, default Ask (rope) | - | - |
| Git push hook prompts below Full access | Intercepts pushes | Built (push goes through the rope, B-023) | - | - |
| Approval cards, question cards (agent asks), pending input | Cards in thread; answer attachments | Built (approval and question cards) | - | - |
| Danger rules, taint, audit log, fail-open | n/a at T3 | Built (ours only) | - | - |
| Managed policy (JSON, macOS profile, Windows GPO) | Machine-wide caps | Gap | P2 | M |
| Secrets: 1Password references, in-thread secret card | `op://` refs resolved server-side | Partial: Vault (B-064) in core and Settings; no 1Password | P2 | M |

### 2.5 Git, PR, review

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Worktree per thread, base branch picker, branch prefix, AI branch names | `git worktree` with generated name | Built (`belay/<title>`); AI naming and prefix setting Partial (B-050) | P1 | S |
| Worktree location, sparse checkout, submodule modes, copy-on-write fast checkout | Settings and `t3.json` | Gap (APFS clone idea is Mac-only and ours to take) | P1 | M |
| Storage cleanup rules (inactive, settled, merged PRs) with Delete now | Server job | Gap | P1 | M |
| Multi-repo projects, external folders, `.code-workspace` import | One project, several repos | Gap | P2 | L |
| Diff pane: turn changes, uncommitted, branch vs base, commits list; split/unified; find in diff | Four sources; colourblind palette | Partial: Changes with real numbered diffs and local commit; turn-scoped diff, commits view Gap | P0 | M |
| Inline review comments sent to agent | Comments become a prompt | Gap in Belay UI (Paradev has it) | P0 | M |
| Commit, push, create PR with AI-written text from one button | Git actions menu | Built in code (B-023), UI eyes-on UNVERIFIED | P0 | S |
| PR page: checks, comments, reviewers, request review, merge, mark files viewed, saved views | In-app PR review | Partial: Pull requests page (B-054) lists and opens review; reviewers/saved views Gap | P1 | M |
| Review guides (agent writes a guided tour of a PR) | Beta, needs Codex/Claude | Gap | P2 | M |
| PR watching/babysit (poll 2 min, wake agent on failed checks) | Server poll | Done in code (feat/pr-watch): watch and notices; waking the agent is a button press, never automatic. UNVERIFIED live | P1 | S |
| GitHub stacks (merge/rebase stack) | Stack-aware ops | Gap | P2 | M |
| Git hosts: GitHub, GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps, GitCafe, Cursor Origin | Per-host client | Partial: `gh` optional, GitHub only (GitLab 1 hit) | P1 | M (vendorable) |
| Issues: Linear (multi-account), Jira Cloud, link to thread, agent tools `link_issue` | API clients | Partial: Linear and GitHub issues (B-055, not run live); no Jira | P1 | M |
| New project / clone / publish repo from the app | Init with README and first commit, or clone in background | Partial: add project; clone/publish Gap | P1 | S |
| Open in editor (favorite editor, per-file) | `editor.openFavorite`, context menus | Partial: "Open in" dropdown named in STATE (B-001); coverage UNVERIFIED | P1 | S |
| Workspace file browser and editor, HTML/PDF/EPUB viewer | Right panel | Gap | P1 | L |
| Project actions and `t3.json` (setup, dev, settle scripts, icons) | Checked-in config, scripts as buttons | Built: `.belay/config.toml`, setup/run/teardown (B-050), UI button for Run missing | P1 | S |

### 2.6 Subagents and orchestration

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| `delegate_task` to another provider/model, own worktree, or linked machine | MCP tool in a per-session gateway | Built: helpers tool (spawn, wait, read, message, stop), depth 2, five at once (ADR 0033); cross-provider delegation UNVERIFIED | P1 | S |
| Subagent lineage view, Agents tab, cards in conversation | Right-panel tab | Built (lineage list, helper rows) | - | - |
| Provider-native subagents shown read-only with approvals bubbling up | Parses provider events | Partial: sub-agent names shown on Agents page | P1 | M |
| Outside agents drive T3 over MCP (`/mcp`, OAuth) and `t3 thread` CLI | Read-only or full per grant | Built: `belay` CLI and `belay mcp` (B-053, B-063) | - | - |
| MCP events (webhook leases) for turn/approval milestones | Subscribable stream | Gap | P2 | M |
| Durable TypeScript workflows (Labs) with schedules, webhooks, approvals, pools | Code-defined stages, "Needs you" inbox | Partial: Automations with schedule, webhook, file/git triggers, run history (B-043); no code workflows | P2 | L |
| Scheduled tasks (settings, mobile) | Cron-like per project | Built (routines/automations) | - | - |
| Triage: agent investigates a T3 bug and drafts the issue | Built-in skill | Gap | P2 | S |
| MCP servers and skills config in settings; hide skills; per-project | `settings.json` | Built: Connectors (B-046); skills manager half done (B-057) | P1 | M |

### 2.7 Terminal, browser, devices, media

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Integrated terminals, split, per-thread, custom shell, fish | PTY on host | Built: PTY owner, splits and tabs (B-020, B-051); UI seen on screen only partly | P1 | S |
| Built-in browser: tabs, profiles, viewport presets, zoom, find | Electron webview locally; headless Chromium stream remotely | Gap (B-059 todo; agents drive user's browser over CDP) | P1 | L |
| Element picker and annotations attached as context chips | Overlay in the preview | Gap | P0 | M |
| Screen recordings of the browser (frame rate, key and mouse overlays) | Tab toolbar | Gap | P2 | M |
| Agent browser access with Take control, floating preview | Automation broker | Partial: CDP driving works, no takeover UI | P1 | M |
| Import cookies from Chrome/Safari/Firefox | Desktop-only | Gap | P2 | M |
| Default-browser mode on macOS | Registers as handler | Gap | P2 | S |
| Devices: iOS Simulator, Android emulator, physical Android, live view and tool drawer | Streams simulator frames, agent tools | Gap | P2 | L |
| SnapShots: global shortcut captures a window plus accessibility text into the draft | Capture helper per OS | Gap in Belay (we have screenshot capture inside computer lease); this is a Mac strength for us | P1 | M |
| Screenshot cropping on attach (mobile image viewer) | Crop in image viewer, UNVERIFIED in detail (grep found crop only in `apps/mobile-nitro` image viewer and icons) | Gap | P2 | S |
| Visual replies: inline HTML charts/diagrams, MCP Apps | Sandboxed render, preview verified in headless Chromium | Partial: Pages/reports as HTML (B-058); inline MCP apps Gap | P2 | M |
| Theming: built-in themes, custom CSS, import VS Code themes (Open VSX), background image, environment themes | CSS variables | Partial: notch themes and tokens; light theme B-004 todo | P2 | M |
| i18n: 11 locales (en, de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh) in web, desktop, mobile, marketing; `i18n:check` in CI | JSON catalogs | Gap (no Localizable files found) | P1 | M |
| Accessibility: screen-reader announcements (status / messages / everything), keyboard focus map (F6) | ARIA live region | Gap (B-010 todo) | P1 | M |
| Zen mode and hide tool calls | Hides intermediate messages | Gap | P2 | S |
| Keybindings: `keybindings.json` with `when` clauses, ~60 command ids, hardware keyboards | Rule list, precedence | Gap (B-006 todo) | P1 | M |

### 2.8 Remote, mobile, sharing

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| iOS and Android apps (React Native/Expo, Nitro native modules) | Remote client to a host | Gap (P10 planned, not started) | P0 | L |
| Push notifications, iOS Live Activities, home-screen widgets, Android Live Updates, subscription-usage widget | Server push via relay; widgets show agent activity | Gap | P0 | L |
| T3 Connect: hosted tunnel and account, free for 3 hosts, device approval | Cloudflare-style tunnel (port 7844) | Gap (ADR needed for hosted relay) | P0 | L |
| LAN pairing (QR, `t3code://pair`), Tailscale HTTPS, desktop SSH hosts, multi-route failover, load balance new threads | Pairing token, 30-day sessions | Gap (belayd has some `pair`/`ssh` hits, host side not shipped) | P1 | L |
| Linked environments: one machine reads/delegates to another's threads | Cross-host thread refs | Gap | P2 | L |
| Hosted web client `app.t3.codes` | Same UI in browser | Gap | P2 | L |
| Headless host: `t3 up`, background user service (launchd/systemd/Task Scheduler), keep awake, restart continuation | Service installer, resume threads after crash | Partial: belayd inside app; no standalone service; "continue after restart" Gap | P1 | M |
| Guest links: share a live thread to a teammate's browser, no account | Read-only view, attachments need approval | Gap | P1 | M |
| Offline queue on mobile, offline settle/snooze sync | Local queue, remote wins | Gap | P2 | M |
| Voice, read-aloud, share sheet, split screen on phone | Native modules | Gap | P2 | M |

### 2.9 Usage, ops, admin

| Feature | How it works | Belay today | Pri | Size |
|---|---|---|---|---|
| Usage page: cost/tokens/limits, 24h to 90d, custom model prices, filters, 92-day retention | Scans agents' local history (opt-in per agent) | Partial: real Claude 5-hour and weekly windows on Agents page; no cost/tokens page, no history | P1 | M |
| Pooled quota hubs (CLIProxyAPI) and HTTP quota sources | Pluggable | Gap | P2 | M |
| `/usage-limits` in chat, usage rows in thread details | Snapshot | Partial | P2 | S |
| Background activity profiles (balanced/performance/battery), power-aware pausing | Pause polling on lock or battery | Partial: performance modes in notch; not for agent polling | P2 | S |
| Diagnostics UI, OTLP export, `t3 trace`, `t3 doctor`, telemetry opt-outs | Traces to disk/OTLP | Partial: run inspector (runs.json) | P2 | M |
| Resource monitor (Rust) | Native sampler | Gap | P2 | S |
| Updater: stable/nightly channels, provider CLI updates, restart continuation | Electron updater | Gap (B-027 notarization todo; no updater) | P0 | M |
| Package managers: brew cask, winget, scoop, AUR, Nix, deb, AppImage, curl installer, npx | Distribution | Gap (DMG only, ad-hoc signed) | P1 | M |
| Windows and Linux | Electron | Gap by design (native Mac) | P2 | L |
| CLI `t3` (up, serve, pair, status, thread, workflow, project, theme, policy, trace) | One binary | Built: `belay` CLI (B-053), smaller | P1 | M |

## 3. Top 10 things T3 Code does better today

1. **A phone app that exists**: iOS and Android in the stores, with approvals, diffs, PRs, terminal, voice, widgets and Live Activities. We have only a plan (P10).
2. **A hosted remote path (T3 Connect) plus LAN, Tailscale and SSH**: one sign-in and every machine appears. We have nothing shipped for away-from-home.
3. **Breadth of agents**: ten-plus providers and any ACP agent, each with mode mapping, usage and model catalogs. We have Claude Code and OpenCode working, Codex half done.
4. **Review loop**: turn-scoped diffs, commits view, inline comments sent to the agent, PR page with checks and merge, review guides, PR watching.
5. **Checkpoints and rewind**: edit an earlier prompt and revert conversation, or files too. We have no revert.
6. **Built-in browser** with element picker, annotations, recordings, take-control, cookie import, plus simulators and emulators in-app.
7. **Distribution and trust signals**: signed auto-updating builds on three OSes, nightly channel, brew/winget/scoop/AUR/Nix, translated site, 95k stars.
8. **Multi-host and multi-repo**: linked machines, delegating to another host, repos folders, `.code-workspace` import.
9. **Polish for power users**: 11 locales, keybinding file, screen-reader modes, themes (VS Code import), thread groups, side chats, undo toasts, queue/steer.
10. **Operations**: background service, keep-awake, restart continuation, usage and cost history, storage cleanup, managed policy for companies.

## 4. What Belay can do that T3 Code cannot

- **Native Mac, notch and light**: a Swift app (~47 MB per our notes) with 0% CPU closed; T3 is Electron plus a Node server and its own docs talk about worktree disk and RAM problems. The notch shows who works and who needs you from any app. T3 has no always-visible surface on desktop.
- **A safety layer, not a mode switch**: the rope (danger rules, taint rules, audit log, fail-open, "Always" rules only by user action), approvals answerable from the notch, by voice or keyboard. T3's default for new threads is Full access (per our matrix; its own docs lead with four modes) and it delegates safety to the provider.
- **Supervises agents it did not start**: hooks and session bus (B-016/B-017) for Claude Code and Codex running in any terminal. T3 only drives sessions it spawns (import is a copy, not supervision).
- **Buddies**: named characters with their own notes, memory, rooms (shared threads with typed handoffs and loop protection), shareable as files. T3 has threads and groups.
- **Errands beyond code**: reminders, reports, web tools, vault, computer lease with Esc takeback, calendar widget, backups. T3 is code-only.
- **Race with pick-a-winner compare** and per-task model routing, run inspector with rerun and weekly digest.
- **Privacy and account**: no account at all today; T3 needs sign-in for Connect.
- **Voice on desktop is on-device push-to-talk in the main box**; T3 has it too but on desktop it is a settings-driven feature (parity, not a win).

## 5. Growth and marketing tactics visible (code and web)

- **Open source with a loud, legal-forking invitation.** README section "Wait, what are you selling me?" answers "Nothing", pitches forking under your own name, and the marketing quote block links "Steal our code (legally)". Trademark page then fences the name hard ("pursued to the full extent of the law"). Tactic: free goodwill from MIT plus brand protection.
- **Star count as proof**: 95,016 stars and 16,217 forks in ten months (created 2026-02-08); the marketing site fetches the live star count at build time and shows "k+"; a retro-themed `/95` page with a visitor-counter style user count and joke software-box art per agent ("Now with manners", "Adult supervision sold separately").
- **Bring your own subscription**: "does not resell tokens", "your code never goes to our servers", answers the ban-risk FAQ. Removes the cost objection; users do not feel locked.
- **Free forever core, one paid-looking service free to a cap**: T3 Connect free for 3 hosts, phones and browsers do not count. A natural upsell later (UNVERIFIED that any paid tier exists).
- **Ship cadence as marketing**: nightly pre-releases several times a day (0.1.16-nightly on 2026-12-10), stable/nightly channels, Discord, a discussion-gated contribution policy ("limited review capacity; features need an approved discussion") that keeps the repo calm.
- **Distribution everywhere**: brew, winget, scoop, AUR, Nix, deb, `curl | sh`, `npx t3@latest`, App Store and Play, hosted web app. Zero-friction trial.
- **Localised marketing site** (11 locales) and a `llms.txt` route, so agents recommend it. Sourced social proof quotes with links.
- **Founder-audience reach (UNVERIFIED)**: T3 Tools Inc. is the Ping/Theo ecosystem; the repo org is `pingdotgg`. Reach from creator audiences is plausible but not proved by anything in the repo.
- **Performance as brand**: "a dropped frame is a bug", startup profiling scripts and metrics reports in the repo.

## 6. Suggested order for beating T3 (short)

1. Finish Codex (B-052) and the supervision of outside sessions (B-016): the notch plus rope is our moat. Add steer, edit-and-revert (checkpoints), turn diffs and inline comments to the agent.
2. Updater and notarized DMG (B-027), brew cask, nightly channel.
3. Phone: pairing and push wake first (P10). Vendor `packages/ssh` and `tailscale` only if they fit; the encrypted relay is ours to design.
4. Usage and cost page, i18n scaffolding, keybinding editor, screen-reader pass.
5. Vendor git-host clients (GitLab, Forgejo, Bitbucket, Azure DevOps) and Jira from `refs/t3code` after adding it to `refs.lock`.

## 7. UNVERIFIED and not read

- Not opened line by line: the mobile app source, Electron main process, `apps/server/src/{provider,orchestration-v2}` internals, and the web components. Feature rows rely on `docs/user/*`, route/feature directory names and contracts.
- Screenshot cropping: only `apps/mobile-nitro` image-viewer files mention "crop"; the exact UX is UNVERIFIED.
- Any T3 paid plan, T3 Chat product (mentioned in remote-access docs as "More machines with T3 Chat"), and the claim "94k stars" in the brief (the API now says 95,016).
- Belay "Built" entries follow STATE.md's own wording; several are "built, not run live" or "UI never clicked", so treat them as Partial for demos.
- The row "Default Full access" for T3 comes from our `docs/feature-matrix.md`; the T3 docs read this session list the four modes but I did not re-confirm the default.
