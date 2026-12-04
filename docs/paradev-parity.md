# Paradev parity and the road to launch

**Written:** 2026-12-04. **Read:** `refs/paradev` (routes under `apps/desktop/src/renderer/routes/_authenticated/_dashboard`, `plugins/`, `apps/`), against `main` @ `9dd3faf` (builds clean, 0 warnings). Nothing here was run in Paradev; anything not read in code is **UNVERIFIED**.

**Goal (owner, 2026-12-04):** a person can use Belay instead of Paradev, the Claude Code terminal and the Claude Code harness, and Belay's harness is the better one. Not a clone: same shape and every capability, with Belay's edges (approvals on by default, buddies, notch, free, native).

## 1. Parity by Paradev section

| Paradev section | Belay today | Gap | Ticket |
|---|---|---|---|
| Workspaces (worktree, branch, terminal, agent) | **Done**: worktree per task, Local mode, status, diff, commit, archive, Open in | Setup/run/teardown scripts per project; sparse checkout; branch prefix setting | B-050 |
| Terminal mode (PTY survives restart) | **Built, not seen on screen**: emulator view, `belayd --ptyd`, adopt after restart | Look, vim, idle CPU unverified; no split panes or tabs | B-013, B-051 |
| Chat mode (adapters, approvals, plans, subagents) | **Done**: Claude over stream-json, ACP (OpenCode), approval cards, plan and question cards, resume, transcripts | Codex adapter (RPC) not wired; Cursor, Gemini, Grok, Antigravity insight | B-038, B-052 |
| Agents drive the app (CLI + MCP) | **Done in part**: per-session MCP with helpers, terminals, browser, git, Mac | A `belay` CLI for users and outside agents; `wait --until settled\|blocked` over real session state | B-053 |
| Hooks and session status for agents started elsewhere | **Done in code**: `belay-hook`, bus, installer with diff and uninstall | Never run against real Claude Code or Codex (see STATE open questions) | B-016 verify |
| Changes, PR, review threads | **Done in code**: stage, commit, push, PR, merge as cards; review comments to agent | Real GitHub and `gh` shapes unverified; PR list and checks status built (B-054); real gh shapes still unverified | B-023 verify |
| Tasks page (Linear, GitHub issues) | Tasks tab for buddy tasks only | Issue sources (Linear, GitHub) and "start a workspace from an issue" | B-055 |
| Automations | **Done**: schedule with catch-up, webhook, file watcher, git poll, history | Provider triggers (GitHub review request, Slack, Linear, Sentry) | B-056 |
| Plugins and skills | Connectors (MCP registry, probe, ask-first) done | Plugin catalog and one-click install; skills install and per-agent toggles; agent-setup for skills | B-057 |
| Pages (agent-made shareable docs) | None | Local pages first (HTML in a workspace, open in app); share link later | B-058 |
| Projects page (icons, per-project settings) | Projects exist in belayd; list in sidebar | Project page: icon, scripts, base branch, default agent | B-050 |
| In-app browser and dev ports | Agents drive the user's own Chromium over CDP | In-app pane; port scanner per workspace; design mode | B-025, B-059 |
| Command palette | None | ⌘K | B-005 |
| Quota and usage rings | Claude 5-hour and weekly shown on Agents page | Sidebar rings; per-workspace usage; Codex usage | B-021 |
| Settings (about 25 pages) | 9 sections, real | Keyboard editor, git, terminal, notifications | B-006, B-007 |
| Light theme | Dark only | Light for Base camp | B-004 |
| Notifications, dock badge | Dock badge for needs-you done | Sounds, system notifications | B-007 |
| Channels (team chat), Environments, Cloud workspaces | None | Team and cloud: later, not at launch | P11, P13 |
| Mobile and relay | None | Phone app and E2E relay | P10 |
| Onboarding | None | First run finds your CLIs, explains hooks, first task | B-008 |

## 2. Where Belay is already ahead (keep and say so at launch)

Approvals on by default (Paradev launches agents with bypass flags); buddies and rooms; races with diff compare; notch always visible; native Swift app with `belayd` inside; free with no account; per-session reach switches (terminals, browser, git, Mac) with a lease; always-allow rules that are narrow and revocable.

## 3. The harness: what makes it better than the Claude Code terminal

Already true: Claude Code runs as a child over stream-json, so Belay sees every tool call; approvals become cards; sessions resume; helpers run in their own worktrees; shells survive quit.
To be true before we claim "better": (1) one-keystroke approve from the notch while another app is focused (verify live); (2) steering text ("no, use staging") on a held request (open question 3); (3) checkpoints and rewind per turn; (4) per-workspace usage and cost; (5) a skill and MCP manager that edits `~/.claude` with a diff; (6) Codex first-class.

## 4. Before launch, by stream

**Product, must have:** verify the UNVERIFIED rows on a real Mac with real Claude Code and Codex (hooks, held approvals, voice, Mac tools, pictures, terminal look); Codex adapter (B-052); ⌘K (B-005); onboarding (B-008); empty and error states (B-009); light theme (B-004); notification sounds (B-007); keyboard editor (B-006); setup scripts and project page (B-050); PR list and checks (B-054); accessibility pass (B-010); finish B-038.
**Product, should have:** terminal splits and tabs (B-051); `belay` CLI (B-053); skills manager (B-057); issue sources (B-055); in-app browser and ports (B-059); checkpoints and rewind.
**After launch:** Pages sharing, phone app and relay (P10), cloud and teams (P11, P13), provider-triggered automations, channels.
**Quality and safety:** the A6 test matrix against current Claude Code and Codex versions; a security pass on the socket, the webhook, connectors and secrets; crash and fail-open tests; CPU and memory budget re-measured with the terminal view and many workspaces; a clean-machine install test.
**Owner decisions and accounts:** Apple Developer Program and notarization with the bundled Bun binary (B-027); the written question to Anthropic about launching the user's own `claude` (B-028, this gates the "replace the terminal" claim); the free and paid line, ADR 0029 (B-029); Expo, Cloudflare and APNs accounts (B-030); a decision on the Paradev MIT attribution notice in `THIRD_PARTY_NOTICES.md` for anything vendored.
**Design and brand:** one consistent pass against `belay-design` and `dusk-feel` across the new screens (Agents, Activity, Automations, Rooms, Race, Git cards); app icon and brand mark in the bundle; DMG background; screenshots for the README.
**Web and docs:** `apps/web` is only a README: landing page with waitlist, download page, docs site (install, hooks, approvals, privacy), changelog page, comparison page with honest alternatives; README GIF; FAQ; SECURITY.md; privacy statement.
**Distribution:** signed and notarized DMG; auto-update (Sparkle or own, none exists); versioned releases and release notes; crash reporting that is opt-in or absent.
**Growth (`launch.md`):** the 20-second hero video, build-in-public posts, waitlist, Show HN text, Product Hunt page, share card loop. The video needs the real catch-and-steer moment working first.

## 5. Order I recommend

1. **Prove it (1 week):** run every UNVERIFIED item with real agents; fix what breaks. Nothing else counts if this fails.
2. **Daily-driver parity (2 weeks):** B-005, B-050, B-052, B-054, B-008, B-009, B-004, B-007, B-006.
3. **Better-than-terminal (1 to 2 weeks):** steering, checkpoints and rewind, usage per workspace, skills manager, `belay` CLI.
4. **Ship readiness:** notarization, auto-update, website, docs, launch assets.

## 6. Rules for the parity work

Take shape, numbers and ideas from Paradev; vendor only through `scripts/vendor.sh` with provenance; never its name, art, copy or plugin catalog contents (ADR 0003, `paradev-analysis.md` §4).
