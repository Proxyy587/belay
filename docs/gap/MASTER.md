# Belay master plan: features first, UI after

**Written:** 2026-12-10. **Inputs:** `t3code.md`, `paradev.md`, `duskbot.md`, `grok-claude-market.md` (this folder). Belay status in those reports comes from `STATE.md` and grep, not from running the app. Anything marked UNVERIFIED there stays UNVERIFIED here.

**Owner direction (2026-12-10):** stop polishing UI/UX. Build the full feature list first, then do one design pass over everything. Goal: people who use Grok Bot, the Claude app, Paradev and T3 Code switch to Belay.

## 1. CTO decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Feature freeze on UI polish until the P0 and P1 sets below ship.** One design pass at the end against `belay-design` and `dusk-feel`. | Owner direction. Polish before features is the most common way to ship nothing. |
| D2 | **Wedge: "the free, open-source control room for Claude Code and Codex, in your notch."** Supervision you can glance at, not "another worktree manager". | Nobody else has the notch. Paradev and T3 already own "worktree manager". |
| D3 | **Local is free and MIT forever. Paid later only for things that cost us money to run** (phone relay, cloud home, team sharing). | Answers the Conductor and Vibe Kanban shutdown fear. `features-final.md` says "Never: paid tiers" and `belay-workspace-direction` says "free now, paid later": these conflict, so write an ADR (B-029) that supersedes the "Never" line with this rule. |
| D4 | **Mac-native stays the product. Cross-platform comes through the phone and a web client, not a Tauri port.** | A Windows/Linux port splits a solo maintainer. The phone app reaches the biggest missing audience first. |
| D5 | **Import-everything migration is a feature, not a doc.** Read `.paradev/`, `.superset/` configs, existing worktrees, Claude Code sessions. | Cheapest way to take Paradev and T3 users: zero re-setup. |
| D6 | **Vendor MIT code where it fits** (T3 `packages/ssh`, git-host clients, port-scanner from Paradev), with attribution and `refs.lock`. **dusk bot stays clean-room.** | ADR 0003, 0008, 0018. Saves months on plumbing. |
| D7 | **Do not claim "replaces Claude app" until remote control, review loop and preview ship.** Say "works alongside, then replaces". | Honesty. Launching with a false claim costs more than it gains. |
| D8 | **Telemetry: none by default; opt-in ping only.** Audit before saying "no telemetry". | T3's telemetry is a live complaint. |

## 2. Merged gap list

Sources in brackets: T = T3 Code, P = Paradev, D = dusk bot, G = Grok/Claude/market. S/M/L = size. Items already on the board keep their B- id.

### P0: without these, nobody switches (build first)

| # | Feature | From | Size | Existing id |
|---|---|---|---|---|
| 1 | **Notarized, auto-updating install**, Homebrew cask, nightly channel | T P D | M (owner: Apple account) | B-027 |
| 2 | **Codex first-class** (adapter, approvals, usage) | T P | L | B-052, B-038 |
| 3 | **Verify the UNVERIFIED core live**: hooks on real Claude/Codex, held approvals, voice, Mac tools, terminal look | all | M | B-016, A6 |
| 4 | **Review loop**: per-turn diffs, inline comments sent to the agent, PR checks, CI watch, merge | T G | L | B-023, B-054 |
| 5 | **Checkpoints and rewind** (edit an earlier prompt, revert files) and **steer while running** | T G | L | new |
| 6 | **Migration import**: `.paradev/`, `.superset/` configs, existing worktrees, open a PR as a workspace | P | S–M | new |
| 7 | **Dev-server preview and per-workspace port detection** (vendor Paradev port-scanner) | P G | M | B-059 |
| 8 | **Notification policy**: quiet hours, tell/never lists, focused-silence, per-buddy mute, deep link to exact task | D | S | B-007 |
| 9 | **Routine catch-up after sleep** and visible missed-run state | D | S | verify B-043 |
| 10 | **Onboarding, ⌘K, empty and error states, light theme, keybinding editor** | T P D | M | B-008, B-005, B-009, B-004, B-006 |

### P1: reasons to stay (build second)

| # | Feature | From | Size |
|---|---|---|---|
| 11 | **Phone app + pairing + push + approve from phone**, E2E relay, direct LAN/Tailscale mode. Cheap bridge first: approvals over Telegram/iMessage | T P D G | L (own phase, B-024 spike first) |
| 12 | **More agents**: Gemini, Cursor, Copilot, Amp, Grok Build, Antigravity, any ACP agent (wrapper adapters) | T P G | L |
| 13 | **Fork session, "continue with another agent"**, auto-resume of interrupted sessions | P | M |
| 14 | **Usage and cost page** (90 days, per model, per workspace), sidebar rings | T P | M |
| 15 | **Skills + plugin manager** (one-click install, per-agent toggles, revisions) | P D | M |
| 16 | **Issue sources** (Linear, GitHub, Jira) and "start a workspace from an issue"; git hosts (GitLab, Bitbucket, Forgejo, Azure) vendored from T3 | T P | M |
| 17 | **Provider-triggered automations** (GitHub review requested, Slack, Linear, Sentry) | P | L |
| 18 | **Bigger `belay` CLI** (terminals, sessions, wait, scripts, completion) | P | M |
| 19 | **File tree, ⌘P quick open, cross-workspace search, light editor** | P | L |
| 20 | **Terminal splits and tabs** | P | M |
| 21 | **In-app browser pane, take-control, sign-in/secret request cards, Design Mode** | P D G | L |
| 22 | **Grok Bot features** (run inspector, routing, recipes, work memory, Stop all) verified live | G | M (branch feat/run-inspector) |
| 23 | **Plain-language turn narration and goal-run card** | D | M |
| 24 | **Connected apps breadth** (Google Gmail/Calendar, token flows with guides) | D | L |

### P2: finish and polish

i18n (T3 has 11 locales; do after UI settles), screen-reader pass, chat messaging channels, attachments gallery and Mermaid, log doctor and health scan, workspace board and bulk actions, multi-repo grouping, share card (daily/weekly), departments, avatar generation, team apply file, cloud/SSH environments, channels (team chat), Pages sharing.

## 3. Where Belay already wins (lead with these)

Approvals on by default (Paradev launches agents with bypass flags), fail open and never auto-allow, never reads agent credentials, the notch, buddies and rooms, races with diff compare, native Swift at 0% CPU closed, per-session reach switches with a lease, voice steer. (See `grok-claude-market.md` B3.)

## 4. Honest reasons users would not switch (fix these)

No phone, macOS only, no preview pane, no inline diff comments, no cloud/SSH, solo maintainer with about 0 stars, Claude desktop is free and ships first, many features unverified live, wraps vendor CLIs so no deeper rewind, notch is niche so Base camp must stand alone, breadth dilutes the "control plane" story. Items 3, 4, 5, 7, 11 above answer most of these.

## 5. Marketing strategy (short; full version in `grok-claude-market.md` C)

1. **Positioning:** "The free, open-source control room for Claude Code and Codex. It lives in your notch." Lead with glanceable supervision and Stop all.
2. **First audiences, in order:** Conductor and Paradev refugees (migration import), people running Claude Code and Codex side by side, people uneasy about cloud-uploading agents, Claude desktop users who want a second agent.
3. **Open-source growth:** README with a 20 s GIF, Homebrew one-liner, public roadmap built from this folder with `good first issue` labels, easy adapter PRs, security page "what Belay never reads", reply to every issue within 24 h.
4. **Channels:** X clips (reply under Claude Code and Codex release threads), one Show HN (Tue–Thu morning US), Product Hunt same week, one 2-minute no-narration YouTube demo, Reddit after reading each sub's rules, 10 early DMGs to creators who covered agent UIs.
5. **Referral loop:** opt-in share card ("my crew this week": runs, cost, time saved) with a get-Belay footer.
6. **Launch gate:** do not launch until P0 items 1–7 are done and verified live. A launch without notarization, Codex or a review loop gets "no remote, no review, can't install" comments.
7. **Targets (guesses):** 500 stars and 1,000 downloads in launch week; 100 weekly actives by week 6; 2,500 stars by week 12.
8. **Comparison pages** (vs Paradev, T3 Code, Conductor) only after checking each vendor page again.

## 6. Build order (recommended)

1. Branch `feat/p0-foundation`: items 3, 8, 9 (verify live, notifications, catch-up). Small, builds trust in what exists.
2. Branch `feat/review-loop`: 4, 5 (diffs, comments, checkpoints, rewind, steer).
3. Branch `feat/codex`: 2.
4. Branch `feat/migrate`: 6, 7 (import, ports, preview).
5. Owner track in parallel: Apple Developer account and notarization (1), ADR for D3.
6. Then P1 in the order listed, phone app (11) as its own phase after a spike.

## 7. Open items needing the owner

- Approve D3 (free forever for local, paid only for hosted services) so an ADR can be written.
- Apple Developer Program account (B-027) and the written question to Anthropic about launching the user's own `claude` (B-028).
- Confirm "Grokbot" means **Grok Bot** (xAI's cloud teammate, beta 2026-08-11), not Grok Build.
- Research still thin: Codex app, Warp, Zed, Aria, Claude Cowork, xAI's own pages, Reddit and GitHub issue trackers.
