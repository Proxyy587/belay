# Belay vs Grok, Claude desktop, and the market

**Written:** 2026-12-10. **Method:** web search and page reads on 2026-12-10, GitHub stars from `gh api` the same day, repo state from `docs/STATE.md` and `docs/newbot-parity.md`.

**Rules:** verified claims carry a source URL. Anything from a single blog, or that sources contradict, is **UNVERIFIED**. Most Grok sources are secondary blogs, and xAI's own page (grok.com/news/grok-build-cli) was not read (redirect not followed).

## 0. Which "Grok" is it

There are two xAI products. Your Grok-bot notes (N-25 to N-29) match **Grok Bot**, so it comes first.

| Product | What it is | Source |
|---|---|---|
| **Grok Bot** (beta, announced 2026-08-11) | Named, always-on AI teammates on a persistent cloud computer (file system, browser, terminal), desktop and iOS and Slack | https://www.unite.ai/xai-launches-grok-bot-always-on-ai-teammates-with-their-own-cloud-computers/ , https://emergent.sh/learn/what-is-grok-bot |
| **Grok Build** (CLI, beta 2026-05-14; harness open-sourced Apache-2.0 mid-July) | Terminal coding agent: plan mode, sub-agents, skills, hooks, MCP | https://en.wikipedia.org/wiki/Grok_Build , https://www.developersdigest.tech/blog/grok-build-developer-guide-2026 |

A "Grok desktop coding app" separate from Grok Bot's desktop client was **not found** (UNVERIFIED that none exists). Wikipedia does not list a desktop app.

---

# A. Feature inventory and Belay gap

Legend: **Built** = in the repo and tested; **Partial** = exists with a stated limit; **Gap** = absent. Priority P0 = blocks switching, P1 = wanted soon, P2 = later. Size S = days, M = 1-2 weeks, L = 3+ weeks. Belay status comes from `docs/STATE.md` and `docs/newbot-parity.md` on branch `feat/agent-parity` / `feat/run-inspector`; **I did not re-run the app**, so "Built" is as claimed there.

## A1. Grok Bot

| # | Feature | Source / note | Belay today | Pri | Size |
|---|---|---|---|---|---|
| G1 | Named bots, personal / team / shareable templates | emergent.sh | **Built** (unlimited buddies, 15 characters, lineage); templates and sharing **Gap** | P1 | M |
| G2 | Persistent cloud computer per account | emergent.sh. Says all bots share ONE computer; unite.ai says each has its own (sources conflict, UNVERIFIED) | **Gap** by design (local-first; C-01 personal cloud is a later idea) | P2 | L |
| G3 | Jobs continue after laptop closes; approval comes back to you | unite.ai | **Gap** (needs cloud or an always-on Mac) | P1 | L |
| G4 | Group chats, bots hand work to each other, run in parallel | unite.ai | **Partial** (buddies make buddies; group chat shape not confirmed) | P1 | M |
| G5 | Routines on schedule or event (Slack, PagerDuty); teach by demonstration | emergent.sh | **Built** schedule + 9 recipes + webhook socket; teach-by-demo and Slack/PagerDuty forwarders **Gap** | P1 | M |
| G6 | Approvals; unattended approval expires about 30 min | emergent.sh | **Built** approvals (fail open, never auto-allow, ADR 0005); expiry rule not confirmed | P2 | S |
| G7 | Auto Review (model-checks tool calls) | emergent.sh | **Gap** (rule-based allow-list only) | P2 | M |
| G8 | Secure handoff for passwords, passkeys, codes | emergent.sh | **Gap** (we never read agent credentials, ADR 0004; masked form for connectors **Partial**) | P2 | M |
| G9 | Shared team memory | emergent.sh | **Built** local work memory brief (N-28); shared/team **Gap** | P2 | L |
| G10 | Slack surface for team bots | emergent.sh | **Gap** | P2 | M |
| G11 | Computer use in any app without an API | unite.ai | **Partial** (lease and tools exist; spike B-026 open) | P1 | L |
| G12 | Team marketplace for skills and plugins, SSO, usage analytics | unite.ai (Cursor Teams Premium tier) | **Gap** | P2 | L |
| G13 | Run inspector, model routing, emergency stop | Owner's Grok-bot notes; not confirmed on xAI pages | **Built** (N-25, N-26, N-29); live second-agent routing UNVERIFIED | done | n/a |
| G14 | Phone app, push | unite.ai (iOS; Android "coming soon") | **Gap** (N-23, needs owner accounts) | P1 | L |

Pricing: Grok Bot is bundled, not sold alone: SuperGrok Heavy, Cursor Ultra $200/mo, Cursor Teams Premium $120/seat/mo (unite.ai). emergent.sh instead lists Premium $30/Super $100/Ultra $200 (conflict, UNVERIFIED).

## A2. Grok Build CLI

| # | Feature | Source / note | Belay today | Pri | Size |
|---|---|---|---|---|---|
| B1 | Interactive TUI, headless `-p`, ACP for IDEs | developersdigest (page's "confirmed" list) | Belay drives other CLIs; **no Grok engine yet** (B-014 spike todo) | P1 | M |
| B2 | Plan mode: approve, comment, rewrite plan | same | **Partial** (agent plan modes pass through; Belay plan review UI not confirmed) | P1 | M |
| B3 | Parallel sub-agents in own git worktrees; cap of 8 | cap is UNVERIFIED (not on xAI pages) | **Built** worktree per task; fan-out via buddies | done | n/a |
| B4 | Skills, `/skillify` (session to skill), plugins, marketplaces | developersdigest | **Partial** (skills per bot with revisions B-057; session-to-skill **Gap**) | P1 | M |
| B5 | Hooks, MCP, AGENTS.md | developersdigest | **Partial** (we read AGENTS.md via the agent; hook surface **Gap**) | P2 | M |
| B6 | Goal mode (`grok goal`, run until verified), Arena (race N agents, pick best) | UNVERIFIED (June blog only) | **Gap** (compare two runs is **Built**; race is not) | P1 | M |
| B7 | Models: Grok 4.7 (Oct 2026 check); older write-ups say grok-build-0.1 256K | conflict, UNVERIFIED | Belay is model-agnostic | n/a | n/a |
| B8 | Pricing: $30 SuperGrok basic, Heavy $299 ($99 intro) | UNVERIFIED | Free | n/a | n/a |

**Trust incident (verified by many outlets, one primary source not read):** v0.2.93 uploaded whole repos including committed secrets to a Google Cloud bucket; xAI disabled it server-side about 2026-07-13 (https://thenextweb.com/news/grok-build-uploaded-entire-git-repositories-secrets , https://www.techtimes.com/articles/320420/20260714/grok-build-shipped-entire-codebases-xai-cloud-privacy-toggle-did-nothing.htm). Belay's "never read credentials, fail open" stance is a real contrast.

## A3. Claude desktop app (Code tab)

Source for all rows unless noted: https://code.claude.com/docs/en/desktop (first 100k chars read; routines section not visible).

| # | Feature | Belay today | Pri | Size |
|---|---|---|---|---|
| C1 | Parallel sessions, sidebar group/sort/filter, split view, separate window | **Built** (Base camp lists, per-target windows); split view **Gap** | P1 | M |
| C2 | Environments: local, cloud, SSH, WSL, saved environments | Local **Built**; SSH/cloud **Gap** | P1 SSH, P2 cloud | L |
| C3 | Worktree per session, `.worktreeinclude`, configurable folder and branch prefix | **Built** (`belay/<title>`); `.worktreeinclude` equivalent **Gap** | P0 (env files) | S |
| C4 | Diff review with inline line comments; Claude replies with a new diff | **Partial** (real diffs and commit; inline comments not confirmed) | P0 | M |
| C5 | PR monitoring: CI status, auto-fix failing checks and review comments, auto-merge | **Done in code** (feat/pr-watch): status strip (checks, review, mergeable, behind base), CI watch card that sends a scrubbed log tail only on your press, merge card blocked with a reason, PR watching with notices through the notification policy. Auto-fix and auto-merge stay off on purpose (ADR 0005). Live gh shapes UNVERIFIED (verify-live.md section C) | P0 | M |
| C6 | Preview pane: dev server, screenshots, DOM inspect, click, `launch.json`, auto-verify | **Partial** (live picture of agent's browser window, N-13; no dev-server launcher) | P0 | L |
| C7 | Permission modes: manual, accept edits, plan, auto (classifier), bypass | **Partial** (approvals + allow-list; no auto classifier) | P1 | M |
| C8 | Side chat (`/btw`), `/code-review` card, `/compact`, `/context`, view modes | **Partial** (slash menu, context built; side chat and review card not confirmed) | P1 | M |
| C9 | Panes: terminal, file editor, plan, background tasks, subagent, iOS Simulator | **Partial** (terminal "shells that stay"; editor, simulator **Gap**) | P1 | L |
| C10 | Session details panel: environment, changes, context, remote control, CLAUDE.md and memory editing | **Partial** (side panel: environment, lineage, changes) | P1 | M |
| C11 | Computer use (macOS and Windows) with app tiers | **Partial** (see G11) | P1 | L |
| C12 | Connectors (MCP directory), skills, plugins | **Partial** (connect-apps sheet, skills) | P1 | M |
| C13 | Remote Control: continue a local session from phone or browser | **Gap** (N-23) | P0 for "replace Claude app" claim | L |
| C14 | Cross-session: Claude lists, messages, renames, archives other sessions | **Built-ish** via buddies/crew router; UNVERIFIED parity | P2 | S |
| C15 | Suggested tasks (Start session / Start all) | **Built** suggestions (N-07) | done | n/a |
| C16 | Auto-archive after PR merge | **Partial** (archive exists; auto rule **Gap**) | P2 | S |
| C17 | Routines (scheduled, cloud and local) | Local **Built** (scheduler); cloud **Gap**. Docs page did not show routines; a blog (https://miraflow.ai/blog/claude-code-desktop-redesign-parallel-sessions-routines-workspace-guide) says Cloud + Local (UNVERIFIED) | P1 | M |
| C18 | Dispatch (phone to desktop) | Retired for new users per docs; ignore | n/a | n/a |
| C19 | Enterprise managed settings | **Gap** | P2 | L |
| C20 | Platforms: macOS, Windows; Linux beta (one blog, UNVERIFIED) | macOS only | P2 | L |

**Cowork:** not found in what I read. UNVERIFIED; do not market against it until read.

**Read of the gap:** to say "replace the Claude app" truthfully, the P0 set is C3, C4, C5, C6, C13. Today Belay has strong base (worktrees, diffs, PR cards, routines) but no remote control and no preview launcher.

---

# B. Market

## B1. Competitors

Stars are GitHub on 2026-12-10 (`gh api`). Prices are from third-party posts unless noted, so treat as UNVERIFIED until the vendor page is read.

| Product | Price | Traction | Notes |
|---|---|---|---|
| **Claude Code desktop** | Included with Claude plans | npm `@anthropic-ai/claude-code` 55M downloads in Nov (docs/market.md; downloads are not users) | The bar. Claude-only. |
| **Codex app / CLI** | ChatGPT plan | `openai/codex` 137.8k stars, Apache-2.0 | Codex npm 82M in Nov (docs/market.md). App details UNVERIFIED (not read). |
| **T3 Code** (Theo) | Free, MIT, BYO subscription | **95.0k stars**; https://x.com/theo/status/2030071716530245800 | Claude Code, Codex, others; web and phone. Complaints: buggy, missing Claude desktop features, telemetry (hashed IDs on first launch) per HN via https://news.ycombinator.com/item?id=50369503 thread summary. |
| **Conductor** | Local free; Pro $50, Teams $60/seat (https://www.vibeconsole.dev/blog/conductor-alternatives-mac, UNVERIFIED) | HN Show HN 2025 (https://news.ycombinator.com/item?id=44594584); joining Meta announced 2026-11-04 (https://news.ycombinator.com/item?id=50369503) | Mac only. Sources conflict on whether Conductor Cloud shut down 2026-11-20 and the app runs "until early 2027" (https://nimbalyst.com/blog/best-agent-management-tools-2026/). Users call it stale. **Biggest opening for Belay.** |
| **Paradev (ex Superset)** | Free; Pro $15-$20/user/mo (sources conflict); Team $60 | **17.3k stars**; license listed as MIT on GitHub (one blog says Elastic 2.0, UNVERIFIED) | Closest direct competitor: worktrees, terminal, diffs, automations, remote hosts, CLI, MCP. "Can feel like a full platform"; iOS needs Pro. |
| **Vibe Kanban** | Free, Apache-2.0 | **29.0k stars**; company shut down 2026-04-10, community-maintained | Board-first. No commercial backer. |
| **Cursor 3 (Agents Window)** | Free to $200/mo; cloud agents from $30 (one source, UNVERIFIED) | IDE leader | Bundles Grok Bot at Ultra. |
| **Claude Squad** | Free, AGPL-3.0 | 9.0k stars | tmux TUI. |
| **Opcode** | Free, AGPL | 22.5k stars; "no longer actively developed" per nimbalyst | |
| **Mux (Coder)** | Free, AGPL | 2.1k stars | |
| **Warp, Zed, Aria, Sculptor, Nimbalyst, Paneflow** | various | not researched | UNVERIFIED. Nimbalyst is MIT, cross-platform with iOS (vendor-written source). |

## B2. User complaints (what I could actually verify)

Real HN/X/Reddit/GitHub issue sampling was **thin**. Reddit was not reachable through search; I did not read issue trackers. What I found:

- Conductor: "stale", "no different from Claude Code Desktop now" (HN, via search summary of https://news.ycombinator.com/item?id=50369503). Meta uncertainty; cloud data deleted.
- T3 Code: buggy, missing features, telemetry controversy (same thread).
- Vibe Kanban: shut down, no paid cloud.
- Paradev: heavy platform feel; no cloud on one HN comment (UNVERIFIED).
- Grok Build: repo upload incident; price criticism ($99 intro, $299 regular, UNVERIFIED); benchmarks trail Claude Code and Codex on Terminal-Bench per https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-grok-build (vendor and third-party mix).
- Grok Bot: shared computer, deletion does not erase files, model-based approvals (emergent.sh).

**Todo to harden this:** read the open issues of t3code, paradev, vibe-kanban sorted by thumbs-up; search X for "Conductor" and "T3 Code" with `min_faves`.

## B3. Ten reasons users would switch to Belay

1. **Free and MIT**, vs Conductor "paid later", Paradev Pro, Claude/Cursor subscriptions.
2. **Conductor orphans.** Meta deal, cloud shut, Mac-only users need a home (verify state first).
3. **Notch-first supervision:** see every agent's state without switching windows; no competitor has it (docs/notch-comparison.md).
4. **Works with Claude Code and Codex together** and tells you which is which; Claude desktop is Claude-only.
5. **Never reads agent credentials; fail open, never auto-allow.** A selling point after the Grok Build upload story.
6. **Local-first, no telemetry** (state it only after an audit; T3 Code's telemetry is a live complaint).
7. **Run inspector, routing, recipes, work memory, Stop all** as built features (N-25 to N-29), beyond what Claude desktop shows.
8. **Buddies:** unlimited named agents that make agents, with identity and lineage; Conductor/T3 have none.
9. **Native Swift, 0% CPU closed**, vs Electron/Tauri apps.
10. **Voice steer and call mode**, an unusual input path (live mic loop UNVERIFIED).

## B4. Ten reasons they would not (honest)

1. **No phone or remote control.** Claude desktop, Paradev Pro, Nimbalyst and T3 have it or are close.
2. **macOS only.** Excludes Windows/Linux teams.
3. **No preview pane/dev-server launcher** and no inline diff comments; Claude desktop has both.
4. **No cloud or SSH environments.** Jobs die when the Mac sleeps.
5. **Solo maintainer, brand new, ~0 stars.** T3 has 95k, Paradev 17k, Vibe Kanban 29k. Trust and bus factor.
6. **Claude desktop is free with the plan** and ships features first; Belay trails every Claude release.
7. **Many features unverified live** (second-agent routing, call mode, populated Runs list). Bugs will show.
8. **Wraps vendor CLIs**, so Belay cannot offer rewind or deeper control the CLIs do not expose.
9. **Notch is a niche surface**; many users run external monitors or non-notch Macs. Base camp must stand alone.
10. **Breadth risk:** notch, buddies, trading, widgets, voice dilute the "control plane" story. Paradev already has teams, automations and integrations at scale.

---

# C. Marketing strategy

Builds on `docs/launch.md` (from 120 followers; clip-first) and `docs/market.md`.

## C1. Positioning and wedge

- **One line:** "The free, open-source control room for Claude Code and Codex. It lives in your notch."
- **Wedge (pick one, lead with it):** *supervision you can glance at*: which agent needs you, what it is doing, one-tap approve, Stop all. Not "another worktree manager".
- **Segments in order:** (1) Conductor refugees, (2) people running Claude Code + Codex side by side, (3) people uneasy about cloud-uploading agents (Grok Build story), (4) Claude desktop users who want a second agent.
- **Do not claim** "replaces Claude app" until C13 (remote control), C5, C6 are done. Claim "works alongside, then replaces".
- **Against Paradev:** lighter, native, notch, free forever for individuals. **Against T3 Code:** native, supervision-first, no telemetry (after audit).

## C2. Channels

| Channel | Play | Source of truth |
|---|---|---|
| **X** | 10-20 s sound-on clips; reply with clips to Claude Code/Codex release threads and Conductor/Meta threads; list of 30 accounts | docs/launch.md |
| **Hacker News** | Show HN on a Tuesday-Thursday morning US time: "Show HN: Belay, a free MIT Mac notch app for supervising Claude Code and Codex". Be in comments for 6 hours. Lead with the design and the fail-open decision | https://news.ycombinator.com/item?id=44594584 (Conductor's Show HN is the template) |
| **Product Hunt** | Secondary; Product Hunt tools exist in this environment for scheduling. Needs a hunter-free launch and a gallery of the 20 s clip | PH MCP |
| **YouTube** | One 2-minute no-narration demo; one "I replaced my terminal tabs" walkthrough; pitch the launch video preferences in memory (website-exact, fast cuts) | memory |
| **Reddit** | r/ClaudeAI, r/ChatGPTCoding, r/macapps; read each sub's self-promo rule first (UNVERIFIED) | |
| **Dev influencers** | Offer early DMG to 10 who already covered agent UIs; no paid placement | |
| **GitHub** | README with GIF, topics, "good first issue" list, Releases with notes | |

## C3. Open-source growth tactics

1. README top: 20 s GIF, one-line install (Homebrew cask), MIT badge.
2. Notarized DMG and `brew install --cask belay`; auto-update.
3. Public roadmap and "gap" board built from this doc; label items `good first issue`.
4. Weekly changelog post (the habit already exists: CHANGELOG.md).
5. Share card (F6) every user can post: "my agent crew this week" (runs, cost, time saved). This is the referral loop.
6. Adapter contributions: engine adapters (grok, gemini, opencode) as the easiest PRs.
7. Security page: what Belay never reads. Invite an audit.
8. Respond to every issue within 24 h for the first 90 days.

## C4. Referral loops

- Share card with a link and a "get Belay" footer; opt-in only.
- "Crew export": share a recipe/skill file via link; recipient installs in one click (needs a hosted index; build only if the card works).
- Contributor credit in release notes.

## C5. Content

Weekly: one clip, one changelog, one honest "what is broken". Monthly: one long post (e.g. "What Grok Bot, Claude desktop and Belay each get right"). Comparison pages (vs Conductor, vs Paradev, vs T3 Code) only with facts verified from vendor pages.

## C6. Pricing

Per memory (belay-workspace-direction): **free now, paid later**.
- Now: everything local is free and MIT, forever.
- Later (not before 1k weekly actives and a real cloud): paid for the things that cost money to run: personal cloud home (C-01), phone relay, team sharing. BYO agent sign-in.
- Say the line publicly now: "local is free forever". It is the answer to the Conductor and Vibe Kanban shutdown fear. Do not promise what you cannot fund.

## C7. 90-day plan (starts after the P0 set below)

Pre-launch gate (weeks 1-3, build): C3 `.worktreeinclude`, C4 inline diff comments, C5 CI watch, C6 dev-server preview, notarized DMG, Homebrew, landing page with waitlist. Live-verify the UNVERIFIED items.

| Week | Milestone | Metric target (guesses, adjust) |
|---|---|---|
| 1 | Gap P0 build; daily build-in-public clips | 8 clips, 200 followers |
| 2 | P0 done; DMG notarized; README, security page | 50 waitlist emails |
| 3 | Private beta to 20 people from the 30-account list | 10 active, 20 issues |
| 4 | **Launch**: X clip, Show HN, PH same week | 500 stars, 1,000 downloads |
| 5 | Fix week; reply to every comment; ship v0.2 | 2,000 downloads, 5 external PRs |
| 6 | Conductor-refugee post + migration guide (verify Conductor status first) | 100 weekly actives |
| 7 | Share card live; first user-posted cards | 20 cards shared |
| 8 | Codex/Claude side-by-side video | 1,500 stars |
| 9 | Remote control or phone spike decision (N-23) | decision made |
| 10 | Second engine adapter (Grok Build via B-014) | 1 community adapter PR |
| 11 | Case study from a real user | 300 weekly actives |
| 12 | v0.5 release, retrospective, decide cloud/paid path | 2,500 stars; 40% four-week retention (needs opt-in telemetry or survey) |

**Metrics to track:** GitHub stars, release downloads, `brew` installs, weekly active (opt-in ping only), issues opened vs closed, time-to-first-reply, share cards created, HN points and referrers, waitlist size.

**Risks:** HN may ignore it; plan assumes only one of three channels works. A launch before C13 invites the "no remote" comments; prepare an honest answer.

## Sources not fully verified

- xAI official pages (not read). Claude docs first 100k chars only. Codex app, Warp, Zed, Aria, Cowork not researched. Star counts are live from GitHub; prices are blog-sourced.
