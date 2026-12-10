# Gap analysis: dusk bot (newbot) vs Belay

**Written:** 2026-12-10. **Route:** clean-room (ADR 0008, 0018). dusk bot is PolyForm Noncommercial; `refs/newbot` is study-only. Everything below is behaviour in our own words, taken from its docs (`refs/newbot/docs`, `apps/site/pages/docs`), component and server file names, the site's pricing and home pages, and a live fetch of dusk.bot on 2026-12-10. No code, CSS, copy or assets are reused.

**Method and honesty.** This goes past the 30-row list in `docs/newbot-parity.md` (cited as "N-xx"). "Belay today" was checked by listing `core/packages/belayd/src` and `apps/mac/Sources/Belay` and grepping for the concept. Where `docs/newbot-parity.md` or `STATE.md` says Built and I only confirmed a source file exists, I say **Built (file seen)**. Nothing was run or screenshotted. Anything I could not confirm is **UNVERIFIED**.

Status: Built / Partial / Gap / Skip. Priority P0 (blocks trust or first run), P1 (daily value), P2 (polish or later). Size S (days), M (1-2 weeks), L (more).

## 1. Every user-visible feature

### 1a. First run and onboarding

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| Two-screen first run | Welcome and one AI choice, then straight into chat. Account, cloud, phone, permissions are never steps; each is raised the first time something needs it. Their funnel data: about 40% of sign-ups never sent a message when the run had seven screens | Built (file seen): `BaseCamp/Onboarding.swift`. Screen count and "ask later" rule UNVERIFIED | P0 | S |
| "Use the AI you're already signed into" | Detects the CLI already logged in, answers a test message, one tap to adopt it | Built (file seen): `engines/detect.ts`, `MacBridge/AIAccounts.swift` | P0 | S |
| Bot speaks first with one question card | Chat opens focused; the bot says one line and offers three first jobs fitted to what is connected, plus "something else" | Partial: `StarterLogic.swift` exists; whether it is a card tied to connected apps is UNVERIFIED | P0 | S |
| Free model preinstalled and warmed | A free local model downloads in the background at first launch and gets a silent test message so the first reply is fast | Gap (no model bundled; Belay uses the user's CLIs) | P2 | L |
| Late offers instead of steps | Cloud trial, phone, import from other AI apps, apps and Mac permissions each appear as a chip or notice at the moment of need | Partial: permission notices UNVERIFIED; no cloud or phone to offer | P1 | S |
| Import what other AI tools know | On first run, finds `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, editor rules and project memory and files them as unverified imported notes, one topic per tool | Partial: `notes/import.ts` (B-061); source list vs theirs UNVERIFIED | P1 | S |

### 1b. Bots, identity, memory

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| Many bots, one job each | Each has name, role, mascot, colour, instructions, own chat and memory | Built (buddies, `crew/registry.ts`) | - | - |
| Templates gallery and a "ready bots" gallery | Starting roles (researcher, inbox helper, code reviewer, bookkeeper, travel, social) fill everything but model, folder and approval level | Built (6 roles, `packs/templates.ts`) | - | - |
| Departments | Sidebar groups bots into named departments; one department shares as a single file; skills travel as text only | Gap (no "department" concept; squads in ADR 0027 differ) | P2 | M |
| Soul / personality field | A free-text character the bot keeps beyond task instructions | Gap (instructions only) UNVERIFIED which one dusk shows to users | P2 | S |
| Avatar image generator, picker, group avatar, mascot colour | Make a bot's picture from a prompt; faces react to state | Partial: 15 characters and 12 moods built; no image generation, no group avatar | P2 | M |
| About me plus per-bot memory | Shared profile, per-bot notes, every line stamped with day and which bot learned it, editable, undoable | Built (file seen): `notes/notes.ts`, `Settings/AboutMePage.swift`. Per-line "learned by, date" stamp UNVERIFIED | P1 | S |
| "N notes so far" memory surfaced on the site | Memory is shown as a living list with "new" badges, not hidden | Partial: `NotesTab.swift`; new-badge behaviour UNVERIFIED | P1 | S |
| Memory upkeep pass | Periodic tidy of notes without rewriting the person's own goal lines | Gap UNVERIFIED (no upkeep job found) | P2 | M |
| Archive and restore bots, bulk select | Archive panel; select many bots and act at once | Partial (archive built per parity doc; bulk select not found by grep) | P2 | S |
| Turn limit per conversation | A cap on turns in one conversation with a popup when reached | Partial: task limits in `tasks/machine.ts`; user-facing popup UNVERIFIED | P2 | S |

### 1c. Chat surface

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| Find, pin banner, reactions, quote reply, export, retry, day dividers, new-messages divider | Standard polish set | Built (N-16; `ChatPolish.swift`, `ChatExport.swift`) | - | - |
| Queued messages and failed-send tray | Send while the bot is busy; failed sends stay as retryable chips | Built (file seen): `MessageQueue.swift` | - | - |
| Attachments gallery and previews (HTML, PDF, table, text, image) | Click a file chip, see it inline; gallery of everything shared in a chat | Partial: `HTMLPreview.swift`, `ReportPDF.swift`; gallery not found | P1 | M |
| Mermaid diagrams render in chat | Diagram code blocks become pictures | Gap (no mermaid anywhere) | P2 | M |
| Rich tables with filter | Tables render and can be filtered | Partial: `ChatTable.swift`; filtering UNVERIFIED | P2 | S |
| Live reply bubble, turn narration, working mascot | While working, one line says what step it is on, in words, with the mascot's mood | Partial: tool rows and moods exist; plain-language narration of each step Gap (grep "narrat" = 0) | P1 | M |
| Selection "ask about this" pill | Select text anywhere in chat, an inline pill opens a follow-up | Gap UNVERIFIED | P2 | S |
| @mention menu with colours, slash menu | Mention bots or files; slash commands | Built (file seen): palette, slash, `@` | - | - |
| Cancelled-turn and partly-done rows | A stopped or half-finished turn is shown honestly as such | Partial UNVERIFIED | P2 | S |
| Context warning and engine-update prompt | Warns at context fill; offers to update the engine CLI | Partial: context meter built; update prompt Gap | P2 | S |

### 1d. Proactivity and routines

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| Routines in plain words (once, daily, interval, cron, event, webhook) | Say it once, it becomes a schedule or an event trigger | Built (`automations/service.ts`, `crew/routines.ts`) | - | - |
| Routine run cards, results navigation, "late routine" card | Each run is a card; a routine made later is offered with a yes | Partial: `AutomationsScreen.swift`; late-offer card UNVERIFIED | P1 | S |
| Catch-up after sleep or downtime | Missed runs fire when the machine wakes | Gap UNVERIFIED (parity doc says "verify catch-up") | P0 | S |
| One proactive owner bot | One named bot is the one allowed to speak first; others never are | Gap (suggestions exist but owner rule not found) | P1 | S |
| Suggestions with Do it / Not now (3 days) / Don't suggest | Goal weights, skips lower weight, unanswered 3 days counts as skip, capped passes with jitter | Built (`notes/suggestions.ts`); weights, jitter, cap UNVERIFIED | P1 | S |
| **Quiet hours and "tell me about / never tell me about" lines** | A plain memory file: topics to alert on, topics never, one quiet-hours range; "stop sending me these" on any routine message pauses it and adds it to Never | **Gap** (grep for quiet hours = 0 in core and Mac) | **P0** | S |
| Daily "keep an eye on my day" card | One card, 08:00 routine, only on a yes | Built (`DayBriefCard.swift`) | - | - |
| Background jobs with wake command | A bot's long-running watcher wakes it with a message; start asks once; logs show `[secret]` | Built as `terminal_watch` | - | - |
| Goal runs | A multi-step goal shown as one card with progress | Partial: `tasks/machine.ts` goal states; card UNVERIFIED | P1 | M |
| Value-first notification policy | Interrupt only for: needs approval, has a question, needs your hands, finished with non-empty result, routine failed. Per-bot off switch. Suppressed when window focused. Click lands on the exact task | Partial: `AttentionNotifier.swift`; "empty result stays quiet" and exact-task deep link UNVERIFIED | P0 | S |
| Notification read-sync | Opening a chat marks its notifications read everywhere and drops badges | Gap on multi-device (single Mac only); local badge UNVERIFIED | P2 | S |
| Presence-aware phone push | A push waits 4 s and is dropped if read anywhere; never pushes for the chat on screen | Gap (no phone) | P1 | L |
| Routine failure receipt, once | Failed routine emits exactly one notification | UNVERIFIED | P1 | S |

### 1e. Connections, tools, models

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| 60+ integrations | Gmail, Calendar, Slack, Notion, GitHub, Stripe etc. by one-click hosted sign-in, token guide, or aggregator account | Partial: 4 token apps plus Linear; Google, Microsoft, Zoom, Dropbox, Jira "Soon" (N-09) | P1 | L |
| App-event triggers catalog | Pick an app and an event (new GitHub issue) as a routine trigger | Partial: `automations/sources.ts`, webhook; catalog breadth UNVERIFIED | P1 | M |
| Custom MCP server editor with secret rows, result-size budget, per-bot grants | Add any MCP server in a form | Partial (registry, probe; editor polish N-10) | P1 | M |
| Per-bot tool allow/exclude | Exclude wins | Built (N-04) | - | - |
| Tool bridge (find_tool/use_tool) for small local models | Short tool list plus lookup | Gap (N-05, P2) | P2 | M |
| Saved secrets vault; secret-request card | A bot asks for a secret in a card; stored sealed; never shown to the model | Partial: `tools/vault.ts`; in-chat secret-request card UNVERIFIED | P1 | S |
| Sign-in request card | Bot asks the person to sign in to a site; person does it in the live browser; bot never sees password | Partial: `tools/browser.ts` own-profile; request card UNVERIFIED | P1 | M |
| Signed-in sites list | Settings page listing sites a bot is logged in to, with sign out | Gap UNVERIFIED | P2 | S |
| One searchable All Models page, per-thread model line | Search every provider's models | Built (N-11, no price/context) | - | - |
| Reasoning/effort menu | Per-turn effort | Built (effort levels on Agents page) | - | - |
| Cache keep-warm setting | Keeps the provider's prompt cache from expiring between turns | UNVERIFIED (grep "cache" hits exist, purpose unchecked) | P2 | S |
| Engine usage and limit reset times | Shows plan usage windows and when they reset | Built (Agents page, Claude windows) | - | - |
| Decision model (cheap classifier for routing) | Few-hundred-ms picks of which bot handles a message | Partial: keyword `router.json` (N-26); model-based Gap | P2 | M |
| Many engines (Claude Code, Codex, Grok, OpenCode, Copilot, Cursor, Antigravity, ACP) | Bring any | Partial: Claude, Codex, OpenCode, ACP custom; others per `agents/` | P1 | M |
| Free-model backup (Antigravity free space) | Falls back to a free tier when limits hit | Gap | P2 | M |

### 1f. Computer, browser, voice

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| Bot's own browser, watchable live | Separate profile, live view | Partial: `BrowserPane.swift` shows a refreshed picture, not a stream; no profile manager | P1 | M |
| Take control and hand back | Person drives the bot's browser or desktop for a sign-in or captcha, then returns it | Gap UNVERIFIED (pane has address bar; true handoff not found) | P1 | M |
| Bot-wall ladder | Detect Cloudflare/captcha pages; wait for self-clearing; reload; try another route (API, connected app); ask the person once per site per task; never solve or evade checks | Gap | P1 | M |
| Computer use on the user's Mac with permissions flow | Accessibility and Screen Recording grants, per-bot "this computer", takeover | Partial (`tools/computer.ts`, spike B-026 open) | P1 | L |
| Per-bot "bot computers" on cloud/VPS, live screen | Hosted or own-server desktop per bot | Skip (hosting) / P11 SSH hosts later | P2 | L |
| Call mode, read aloud, voice picker, voice notes bubble, first-run voice sheet | Hands-free loop; many TTS providers; voice notes inline | Built (call mode `Voice/CallMode.swift`; N-15 mic loop UNVERIFIED). Provider variety and voice-note bubbles Partial | P1 | M |
| Spoken register | Text is rewritten to be spoken (no paths, tables, link soup) | UNVERIFIED (`SpeechLogic.swift` exists) | P1 | S |
| Local TTS (Chatterbox-style) | Offline voice | Gap | P2 | M |

### 1g. Platform, reach, admin

| Feature | Behaviour in our words | Belay today | Pri | Size |
|---|---|---|---|---|
| iPhone and Android app, QR pairing, E2E relay, phone web, push | Approve, chat and get pushes away from the desk | Gap (N-23, B-024 spike) | P0 for retention; L | L |
| Chat with a bot from messaging apps (Telegram long-poll template, Slack, Discord) | A bot watches a chat app and wakes on keywords | Partial: `slack` source in automations; Telegram/Discord Gap | P1 | M |
| Bot API (per-bot key, off by default) | A script sends a message and gets the reply; key shown once, hashed | Partial: CLI (B-053) and MCP server (B-063) exist; per-bot HTTP key Gap | P2 | S |
| Local MCP server for other clients | Another MCP client lists bots, reads transcripts, sends work; cannot approve or delete | Built (B-063) | - | - |
| Headless CLI | Scripts and CI | Built (B-053) | - | - |
| Command palette, shortcuts modal, drag sections | Keyboard-first nav | Built / Partial (⌘K done; editor B-006) | P2 | S |
| Open at login, auto-update, release mirror | Updates silently | Partial: `LoginItem.swift`, `UpdateChecker.swift`, Sparkle mentioned; end-to-end signed update UNVERIFIED | P0 for shipping | M |
| Notarised signed builds | Needed for non-technical users | Partial: ad-hoc signed DMG (STATE) | P0 for shipping | M |
| Localisation, translation checker | JSON packs with fallback, placeholder parity check | Gap (a few i18n hits only) | P2 | L |
| Windows, Linux, desktop-to-desktop companion | Cross platform | Skip (ADR 0028) | - | - |
| Encrypted backup/restore, workspace backup | Export all | Built (B-065) | - | - |
| Health check, log doctor, sentinel scanner | Read-only scan of data folder and logs, ranked recurring failures, out-of-process on a schedule, cost and queue-wait thresholds | Partial: `Settings/HealthGroup.swift` (permissions, engines). Log doctor and sentinel Gap | P2 | M |
| Diagnostics row, bug report note, feedback card, error detail copy | One-click copy of redacted error context | Gap UNVERIFIED | P1 | S |
| Brand-studio screenshots and GIF framing | Scripted before/after captures for PRs and the site | Gap (we have the launch-video skill, not a capture tool) | P2 | M |
| Analytics funnel events | Step and choice events for onboarding | Gap by design (Belay has no telemetry; decide) | P2 | S |
| Cloud: plans, sleep/wake, usage meter, trial, move to cloud, team, org branding, library, admin API, self-host | Paid hosted layer | Skip (needs accounts and billing, ADR 0027); self-host story is N/A for a local app | - | - |

## 2. What makes dusk bot feel premium and sticky

**Premium feel (what the owner sees).**
1. **No wall before value.** The account gate was removed after funnel data. Free plan needs no card and no account; the paid plan is only for hosting and a work license, not for AI. Trust comes from "we never bill your AI".
2. **Time to first useful reply is the single metric.** Two screens, the bot speaks first, one question with three jobs fitted to what is connected, input focused, free model pre-warmed so the first answer is fast.
3. **Honest, quiet copy and tonal surfaces** (already captured in the `dusk-feel` skill).
4. **Everything the bot learned is a visible, editable list.** Notes show "new", where they came from ("from Dana's email, on Tuesday") and have an edit pencil. People trust what they can read and fix.
5. **Risk is a card, not a block.** Allow / Deny / Always, the same card on desktop, phone and in a call. Hard lines are stated (never defeats bot checks).
6. **Interruptions are rationed.** A short list of notification reasons, per-bot mute, quiet hours, suppression when the window is focused, no "finished" ping when there is nothing to show.

**Retention loops.**
- **Routines that run while you sleep** are the main loop: ask once, get a result every morning. Cloud sells "keeps working with the lid shut".
- **Memory compounding and import.** The more it knows, the worse it is to leave; first-run import from other AI apps makes day one already personal.
- **Proactive offer loop.** One owner bot, a single daily card, goal-based suggestions with decay (skip lowers weight, "don't suggest" ends it) so the loop never nags.
- **Phone push and approve-from-anywhere** pull the person back for a one-tap yes.
- **Group chats with hand-offs** make the person manage a "team", which raises switching cost.
- **Templates and shareable bots/departments** give a reason to invite others; org library is the team lock-in.
- **Default levels:** starts at Ask, with a clear ladder up. People graduate by choice.
- **First-run defaults:** reuse the already-signed-in CLI, hide every decision that can wait.

## 3. Top 10 gaps for Belay (ranked)

1. **Phone and push (N-23).** Presence-aware push, approve from the phone, QR pairing. Biggest retention lever and the biggest build. P0/L. Cheap bridge first: Telegram or iMessage-style channel for approvals (P1/M).
2. **Quiet hours and tell/never lists** plus a "stop sending me these" on any routine message. Missing entirely; trust-critical before any proactivity is turned up. P0/S.
3. **Notification policy audit.** Deep link to exact task, silent when focused, no empty "finished", per-buddy mute, one failure notice per routine. P0/S (mostly verification).
4. **Routine catch-up after sleep** and a visible missed-run state. A Mac lid-shut is the common case. P0/S.
5. **Signed, notarised, auto-updating build.** Ad-hoc DMG blocks non-technical installs. P0/M.
6. **Take control and bot-wall ladder** in the browser pane (stream or fast refresh, hand back, one human-check card per site per task, never evade checks). P1/M.
7. **Connected apps breadth**, especially Google (Gmail, Calendar) via a hosted or local OAuth flow. P1/L.
8. **Plain-language turn narration** and goal-run card, so long runs feel supervised rather than silent. P1/M.
9. **Secret-request and sign-in-request cards** in chat, plus a signed-in sites page. P1/M.
10. **Chat messaging channels** (Telegram, Discord, Slack as a conversation, not only a trigger). P1/M.

Next tier: attachments gallery, mermaid, departments, log doctor, localisation, avatar generation, free-model preinstall.

## 4. What dusk bot lacks that coding-agent users want

(Based on dusk bot's own docs; nothing here was tested in the app.)
- **Git-native isolation.** No worktree-per-task, branch naming, local commit, or archive of a task's tree. Belay has these (workspaces, `gitflow.ts`).
- **Diff, review and PR cards.** dusk's "code reviewer" is a role template; there is no first-class diff review, push/PR/merge, or issue-to-task flow. Belay has `PullsScreen`, `IssuesScreen`, `DiffLogic`.
- **Supervising agents it did not start.** Hooks and a session bus attach to a Claude Code or Codex session running in any terminal (ADR 0035); dusk bots only run chats it owns, per its docs.
- **Races and compare.** Run the same task on two agents and compare cost, time and result (`races/`, `RunsScreen`). dusk has no equivalent.
- **Real terminals that survive quit** (`ptyd`), with risky commands always asking.
- **Notch glance and sub-second approvals** from the menu-bar area; dusk is a window-and-phone product.
- **Run inspector:** steps, timing, reported cost, rerun with changes.
- **Per-agent plan usage windows** (5-hour, weekly) read from each CLI.
- **Zero account, zero hosting, MIT, local-only.** dusk's free tier is noncommercial and its work use needs a license ($12 to $30 per person per month); Belay can state "free for work".
- **Transparent routing across users' own subscriptions** with no cloud intermediary.

Opportunity: Belay should borrow dusk's first-run, notification restraint and memory visibility, while keeping the coding depth above. Do not copy its cloud or team-licence model.

## 5. Not verified, check next

- Whether `Onboarding.swift` actually reaches first reply in two screens and offers fitted first jobs.
- Catch-up on missed routines, one-failure-notice, and exact-task notification deep links.
- Whether memory lines carry the day and learner stamp, and whether the new-badge exists.
- Sparkle appcast flow and signing/notarisation state.
- Any real use of `cache` in core relating to prompt-cache keep-warm.
- All "UNVERIFIED" rows above.
