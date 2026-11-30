# Feature matrix: Paradev, T3 Code, dusk bot, Claude desktop, and Belay

**Written:** 2026-11-30. **Sources:** three read-only research passes this session.
- Paradev: `refs/paradev` @ `d58c017` (MIT), README, docs, CLI, settings registry.
- T3 Code: t3.codes, its GitHub README and three user docs, via a web fetch. Not read: install, remote-access, provider docs.
- dusk bot: `refs/duskbot` (PolyForm Noncommercial, **study only**), README, docs, components.
- Claude desktop app: general knowledge only, **UNVERIFIED** throughout. Re-check before quoting.

"Belay today" is what exists in this repo on `feat/base-camp`. "Demo" means it runs on sample data only. Phases are in `roadmap.md` (P1 to P14).

## 1. The matrix

| Area | Paradev | T3 Code | dusk bot | Claude desktop (UNVERIFIED) | Belay today | Belay target |
|---|---|---|---|---|---|---|
| **Workspaces / worktrees** | Worktree + branch + terminal per task; setup, run, teardown scripts; sparse checkout; configurable worktree location and branch prefix; project icons | A git worktree and branch per thread; automatic or manual worktree cleanup; multi-repo projects; clone or publish a repo | Not code-first; bots have a project folder and a working folder per turn | Projects as chat folders; no worktrees (UNVERIFIED) | **Built**: add project, worktree on `belay/<title>`, status, diff, local commit, archive (belayd, 96 tests) | P5 depth, P6 scripts |
| **Agents / terminal / chat** | 9 built-in CLI agents plus any custom; terminal mode and chat mode, switch mid-session; PTY daemon survives app restart; dictation | Claude Code, Codex, Antigravity, OpenCode, Cursor, Grok, Kiro, Pi, any ACP agent; change model mid-thread; no embedded terminal found | Sign in with plan for ~15 CLIs, API keys for many providers, local models; CLI engines run their own loop | One built-in assistant; MCP connectors (UNVERIFIED) | **Demo chat UI**. "Run your agent here" opens your own `claude` or `codex` in Terminal. No engine runtime | P3 |
| **Subagents / lineage** | Agents drive other agents through CLI and MCP; subagent rows in an activity menu | Subagents shown in the thread; their approvals appear in the parent, labelled | A chief bot makes teammates; bots hand work to each other; departments | Sub-agents inside a task (UNVERIFIED) | **Built (core + UI)**: unlimited buddies, buddies make buddies (depth and reach rules), lineage list. Demo data only for running work | P4 |
| **Git / PR / review** | Diff viewer with line comments sent to an agent; commit, push, PR, checks, merge; per-turn diffs (experimental) | One-button commit, push, PR; PR titles written for you; PR page with checks and merge; "babysit" a PR; review guides; many hosts | Not a focus | None (UNVERIFIED) | **Built**: Changes pane with real numbered diffs, local commit. No push, PR or review | P5 |
| **Browser / ports / design mode** | In-app browser; dev ports detected per workspace; design mode (click an element, describe the change); agents can drive it by CDP | Not found | Every bot gets its own browser (embedded Chromium, per-bot profile, watchable live) | Browsing via tools (UNVERIFIED) | Not built | P6, P7 |
| **Computer use (mouse, keyboard, screen)** | `computer` skill drives native apps through accessibility APIs | Not found | Bundled cua-driver controls your real screen (Accessibility + Screen Recording); take-control for sign-in; never defeats bot detection | Computer use in beta (UNVERIFIED) | Not built. Tiers designed in `buddies.md` §6 | P7 |
| **Routines / schedules / triggers** | Automations (Pro): hourly, daily, weekly, cron; triggers from review requests, Slack, Linear, Sentry, webhooks; each run opens a reviewable workspace | Not found | Routines in plain words; once, daily, interval, cron; app-event and webhook triggers; code-only checks so quiet ticks cost nothing | Scheduled tasks (UNVERIFIED) | **Core built**: scheduler, routines, plain-language `when`; Base camp lists them with on/off switches. Nothing runs real work yet | P8 |
| **Connectors / MCP / plugins / skills** | MCP server and CLI; plugin catalog (GitHub, Linear, Slack, Notion and more); skills shipped as a plugin | Linear and Jira issues; Git hosts (GitHub, GitLab, Forgejo, Gitea, Bitbucket, Azure DevOps) | One-click apps, hundreds via Composio, any MCP server, per-bot grants, a vault that the bot never sees; per-bot skills with saved revisions | MCP connectors, Projects, Skills (UNVERIFIED) | Calendar widget (EventKit) only. `belay mcp` designed | P9 |
| **Memory** | Not a focus (Pages for agent-made docs) | Not found | General memory plus per-bot `MEMORY.md`; import from ChatGPT, Claude, CLAUDE.md, AGENTS.md; editable and undoable | Memory and Projects (UNVERIFIED) | Notes widget; `notes.md` per buddy designed, not built | P9 |
| **Voice** | Dictation | On-device voice input on phones and macOS 26+ | Call mode, STT, TTS (ElevenLabs, Fish, Mac voices, local) | Voice mode (UNVERIFIED) | Not built. Push-to-talk planned from Clicky (MIT) | P12 |
| **Mobile / remote / cloud** | iOS and Android (Pro); remote via relay (plaintext, Pro); cloud workspaces (Team and Ultra); BYO cloud | iOS, Android, web; LAN, Tailscale, or T3 Connect; phone is a remote control | Phone app (soon); QR pairing; E2E relay; cloud and own-server bots | Phone app and web (UNVERIFIED) | Not built. Plan: QR pairing, E2E link, relay, then remote hosts | P10, P11 |
| **Permissions / approvals** | Agents launched with approvals off by default (`--dangerously-*`); click-to-approve in chat mode | Four modes per thread: Supervised, Auto-accept edits, Auto, Full access (default Full access); managed policy can cap | Ask, Auto-accept edits, Approve for me, Full access (default), Custom; allow-list of exact commands; sending in your name has its own setting | Per-tool approvals (UNVERIFIED) | **Core designed and partly built** (rope, taint rules, ADR 0005, 0011); A0 spike passed; approval card in the thread on demo data. **Default will be Ask** | P2 |
| **Usage meters** | Claude Code and Codex session and weekly meters; per-model and per-workspace usage; sidebar quota rings | Not found | Plan usage and engine usage meters; per-bot usage | Usage shown in settings (UNVERIFIED) | Not built | P4 |
| **Sharing / teams / billing** | Organizations, members, roles, API keys; plans Free, Pro, Team, Ultra; Pages share links | Free; T3 Connect free for 3 hosts; managed policy | Share a department as a `.dusk.json`; team cloud; paid cloud plans | Teams and Enterprise (UNVERIFIED) | Free now. Sign-in and paid plans are planned, nothing built (ADR 0027) | P13 |
| **Settings / customisation** | ~25 settings pages (appearance, keyboard, git, terminal, agents, experimental) | Threads, source control, providers, worktrees, diffs | ~25 pages (models, apps, computer, voice, backups, import) | A few preferences (UNVERIFIED) | **Built**: notch themes and tokens, widgets, performance, agents. New side-panel Settings **in progress** (STATE.md B-002). Smart notch switch built | B-002, P13 |
| **CLI / SDK** | Large CLI (`superset`), MCP server, TypeScript SDK | `t3` CLI, `t3 up` server | Headless `duskbot` CLI, per-bot API key, MCP server | Claude Code is a separate CLI (UNVERIFIED) | Debug flags only | P9, P14 |

## 2. Why someone switches to Belay

### From Paradev
- **Approvals on by default.** Paradev launches agents with bypass flags (`--dangerously-skip-permissions`, `--yolo`, and similar) in its built-in commands. Belay starts every buddy on **Ask** and shows each risky step as one card.
- **Your phone is free and private.** Paradev's mobile app, remote access and automations are Pro, and its relay carries plaintext. Belay's plan is a free, end-to-end-encrypted link with no account.
- **Light and native.** Paradev is Electron plus a Node daemon plus a Bun host. Belay is a ~47 MB Swift app with the core compiled inside.
- **The notch is always there.** Paradev lives in one window.
- **Buddies, not anonymous terminals.** Named characters with their own chat, memory and window.
- **It does errands too,** not only code (P7 to P9).

### From T3 Code
- **Safer defaults.** T3's default for new threads is Full access. Belay's is Ask.
- **A home for non-code work.** T3 is a control plane for coding agents. Belay adds routines, connectors and Mac errands.
- **Always visible.** The notch shows who is working and who needs you from any app.
- **Plain language for newcomers** (see `roadmap.md`, "Accessibility for normal users").

### From dusk bot
- **Local, free and open.** dusk bot is source-available and ties its best parts (cloud desktop, team cloud, voice) to paid plans.
- **Real developer workspaces.** Worktrees, diffs and commits are first-class here. dusk bot is a chat-first assistant.
- **Supervises every agent you already run,** not only its own bots (P1).
- **One rope across everything.** One approval and audit layer for coding agents, buddies and Mac actions.

### From the Claude desktop app (UNVERIFIED)
- **Many agents at once,** each in its own branch, with a review queue. A single assistant cannot do that.
- **Any agent, not one vendor:** Claude Code, Codex, Cursor, Gemini and local models.
- **Your repos and your Mac's tools,** with approvals you control, and a notch glance.

## 3. What we deliberately do not copy

| Source | Licence | Rule |
|---|---|---|
| **dusk bot** | PolyForm Noncommercial | **Study only** (ADR 0008, 0018). Never copy code, copy, assets or skill text. We may reuse behaviour ideas and numbers, written in our own words. The Apache-2.0 upstream OpenMausBot is the vendorable route for engine code. |
| **Paradev** | MIT (`LICENSE.md` at the pinned commit; older history UNVERIFIED) | May be vendored through `scripts/vendor.sh` with provenance. We take ideas and small files, never its branding, plugin catalog or cloud stack (Postgres, Redis, Cloudflare, Vercel Sandbox, Stripe). |
| **T3 Code** | MIT, trademarks excluded | Ideas only so far. Never use its name, logo or branding. If we vendor, add it to `refs.lock` first. |
| **Claude desktop** | Closed | Behaviour is not copied. Never imitate Anthropic's branding (AGENTS rule 7). |
| **All** | | No GPL code, ever (ADR 0003). No vendor names or logos in Belay's own branding. |
