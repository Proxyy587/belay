# Tickets

One ticket at a time. Loop: plan (files + tests) -> owner approves -> write tests, build until green -> owner checks by hand in the app -> commit, update `STATE.md`, explain-back quiz. Order below is the build order. Do not start a ticket before the one above is checked by the owner.

Status: `todo` | `current` | `done` | `parked`. "Built" in STATE.md means code exists, not that it works live.

## v0.1: MVP (ship Tue 2026-12-22)

| # | Ticket | Plan features | Files to look at | Status |
|---|---|---|---|---|
| T-01 | Driver interface + Claude driver: send a turn, stream, resume after restart, typed errors (login refused, usage limit) | 1, 2 | `core/packages/belayd/src/agents/{manager,claude,process,usage-limit}.ts`, `protocol/src/agents.ts` | current |
| T-02 | Codex driver (`codex app-server`), nothing outside the driver changes | 3 | `agents/codex.ts`, `agents/codex.test.ts` | todo |
| T-03 | API-key driver: OpenAI-compatible + local Ollama, own tool loop, key in a 0600 file | 4 | `agents/openai.ts`, `providers/providers.ts` | done (2449846, merged 5843dba; owner hand-check skipped by owner's choice) |
| T-04 | Provider setup screen: Ready / Needs sign-in / Not installed, exact command to run, test call | 5 | `engines/{detect,connect,catalog}.ts`, Swift Settings > Agents | done, engine 988e8c1, screen 19bfeb2 (merged 03db570); self-verified live 2026-12-14 |
| T-04F | Setup screen in the Mac app: coloured dot, Copy command, Test under the row, welcome lists providers | 5 | `Settings/AgentsPage.swift`, `ProviderSetupRow.swift`, `SetupModels.swift` | done, 19bfeb2 (merged 03db570); first-run welcome logic self-tested, not seen on screen |
| T-17 | Save buddies, routines and tasks to disk (atomic, 0600, quarantine a broken file, in backups) | - | `persist/jsonfile.ts`, `crew/{registry,routines}.ts`, `tasks/store.ts` | done, d6bd5c7 (merged 4590a71); live restart check `e2e/live-persist.ts` |
| T-05 | Buddies as contacts: templates, job description reaches every driver, provider + model + folder | 6-9 | `crew/`, `agents/custom.ts`, Swift buddy list + profile | done, fad52c5 + 9841ed2 (merged 03db570); live `e2e/live-buddy-drivers.ts` ALL PASSED |
| T-05F | Buddy list, New buddy sheet (all roles, provider picker, Ready only), profile, Computer tab renamed Browser | - | `BaseCamp/{NewBuddySheet,BuddyProfile}.swift` | done, 9841ed2 (merged 03db570); sheet and profile seen on screen |
| T-06 | Streaming chat, collapsible tool steps, Stop, chats survive restart | 10-12 | `sessions/`, `agents/transcript.ts`, Swift ConversationView | done, fc879fa (merged ba7cac1); live `e2e/live-chat.ts` passes on claude and opencode |
| T-06F | Chat error banners per errorKind, Show details, Stop visible, idle CPU 0% | - | `BaseCamp/{ErrorKindLogic,ErrorNoticeRow}.swift` | done, f8472f8 (merged 2a09503); four banners seen on screen with a fake claude |
| T-07 | Approval cards (once / always / deny), level per buddy, safety floor, fail closed on timeout or closed app | 13-16 | `agents/rules.ts`, `sessions/`, `rules/` | rebuilt 2026-12-14 to the new spec (levels ask/edits/full on all 4 drivers, floor in `agents/floor.ts`, decisions in the run log, ADR 0047); branches `t-07-approval-levels`, `t-07f-t-08-t-08f`; owner check pending |
| T-08 | Schedules, run log, desktop notifications, catch-up once after sleep | 17-19 | `automations/`, `runs/`, `notify/` | routines really run now (`crew/routine-runner.ts`, run records, overlap, catch-up once, busy state, plain-word schedules); owner check pending |
| T-19F | Keep the Mac awake while buddies work (setting, off under 20% battery), ask before quitting with work running, menu bar: Open Belay / Stop all / Quit | - | `MacBridge/{AwakeLogic,WorkAwake}.swift`, `App/BelayApp.swift` | done, 73be84c (merged cd071a8); owner hand-checked 2026-12-14; live `e2e/live-awake.ts` |

## Cross-platform (parallel track, starts after T-04)

| # | Ticket | Files | Status |
|---|---|---|---|
| T-09 | Create `belayd/src/platform/`: paths (no hardcoded `~/Library`), background service (launchd / systemd / Task Scheduler), port scan (`lsof` / `ss` / `netstat`), notifications. Mac behaviour unchanged | `cli/launchd.ts`, `files/ports.ts`, `workspaces/ports.ts`, `main.ts`, `sessions/hook.ts`, `trigger-cli.ts`, `cli/run.ts` | built, owner check pending |
| T-10 | Windows transport: loopback TCP + token instead of unix sockets; run `bun test` on Linux and Windows in CI | `server.ts`, `sessions/gateway.ts`, `tools/{socket,ptyd}.ts` | built, owner check pending |
| T-11 | Tauri shell: the single desktop shell for macOS, Windows, Linux. Spike first (buddies + chat over protocol v1), then match the Swift app feature by feature; retire `apps/mac` when it does (Swift ships v0.1 only) | new `apps/desktop/` | built, owner check pending |

## Month 1 (after T-08, ranked by what users ask)

| # | Ticket | Status |
|---|---|---|
| T-12 | Verify the ACP agents live (Gemini, Copilot, Cursor, Grok Build) + add-your-own agent by command | todo |
| T-13 | Backup provider when the first is limited or signed out | built, owner check pending |
| T-14 | Usage meter per provider; pause and resume at limit reset | built, owner check pending |
| T-15 | Secrets in the OS keychain (Mac Keychain, Windows Credential Manager, Linux Secret Service) | built, owner check pending |
| T-16 | `belay doctor` (providers, ports, database), README GIF, launch video | built, owner check pending |

## Parked (not before v0.2)
Cluster branches B-084 to B-113 (git hosts, side chats, browser pane, bridges, composer, board; worktrees under `.claude/worktrees/`, untouched), phone app and relay, hosted cloud tier, voice, computer use, notch widgets, i18n, signing and notarization (owner: B-027).

## Ideas for later (from T-03, not built)
- Ask the model server for its real context size (Ollama `/api/show`) instead of the fixed 120,000-character history budget; today `contextChars` is one default for every model.
- A per-model "sees pictures" switch in provider settings; today it is guessed from the model name (`vision` option in `openai.ts`).
- Summarise dropped turns instead of only dropping them.

## Ideas for later (from T-04, not built)
- Settings screen (Swift now, Tauri later) that shows `providers.setup` rows and a Test button; the engine call exists, no UI uses it yet.
- Sign-in commands are quoted for a POSIX shell (`shQuote`); on Windows they need PowerShell / cmd quoting before the UI shows them.
- Re-run the setup list automatically after the user signs in (today only `engines.signin` watches and pushes `engines.updated`).
- Windows/Linux live run of detection (`.cmd` shims, `~/.local/bin`): unit-tested with injected paths only.
- Tell the person which Claude/Codex plan a test used and show the cost of the test call.

## Ideas for later (from T-05, not built)
- Swift buddy profile has no Name field yet; `crew.buddy.update` accepts `name` now (the id stays). Tauri profile should have it from the start.
- The chat screens do not read `errorKind` on `agent.refused` yet: show "Sign in" for `login` and the install command for `not-started` (reuse the T-04F setup row).
- Keep a buddy's notes and description under one size budget per driver; today a very long description is only capped at 4,000 characters.
- Codex has no live check for the buddy job (not installed on the dev Mac): run `bun e2e/live-buddy-drivers.ts` once it is.
- More starter roles (Meeting notes, Study buddy) once people say which ones they want.

## Ideas for later (from T-17, T-05F, T-06F, not built)
- Task ids come from a counter (`t57`); a task that was `running` when belayd stopped is reloaded as `running` with nothing driving it: mark it `stopped` ("belayd restarted") on load.
- Chat banners: tool steps are hidden in buddy chats (only workspace chats show collapsible steps). Decide whether a buddy chat should show one collapsed "Used 3 tools" row.
- Show queued-message chips and the first-run welcome list on screen: self-tests cover the text, nothing was captured live.
- The profile has no approval-level control yet (T-05F says "approval level"); it lives under Advanced today.
- A model picker (not a text field) in the New buddy sheet once providers.setup also lists each provider's models.

- T-07F built (Mac): approval picker in the profile (Ask first / Auto edits / Full access, warning, floor list from the core), Allow / Deny in the notch needs-you bar, notification click opens the buddy's chat where the card waits. Seen on screen: picker, chat card at Full access for `sudo`. NOT seen: the notch bar (it only opens on hover) and a real notification click. Owner check pending.
- T-08F built (Mac): Routines page (`BaseCamp/RoutinesScreen.swift`) with plain-word schedule field and next 3 times, Continue/Fresh, Skip/Queue, Pause, Run now, Delete, history with icons that opens the chat at the run. Seen on screen with a real run; the New routine form was not clicked.
## Ideas for later (from T-07, T-07F, T-08, T-08F; not built)
- Codex file-change cards name no file, so they always ask; read the changed paths from the item once Codex sends them, then Auto edits can cover Codex edits.
- Let the floor be extended by the owner in a file (`floor.local.json`) without touching code.
- ACP kinds other than execute/edit/delete (fetch, read) always ask; map them once seen live.
- Show the run log's approval decisions (who answered, when) in the run inspector UI; today they are in `runs.json` only.
- Routine history: group by day, filter by result, and a "run was late" badge for catch-ups.
- Notch: a one-line routine "needs you" for a waiting run, and a Mac keep-awake hook that reads `activity` (T-19F).
- Screenshot flags `--routines-new` and a notch auto-open flag so the New routine form and the notch bar can be captured without hovering.
- Per-routine cost cap and a daily run budget, since a 1-minute routine can spend real money.

## Ideas for later (from T-19F; not built)
- The quit question names the buddy only when belayd narrates its turn; plain workspace turns say "A buddy". Send the working thread names with `agent.load`.
- Keep-awake for a routine run asks the engine for `nextRunAt` only when belayd pushes `crew.routines`; push it again when a routine is edited while idle (the app timer is correct only after the next push).
- Tauri port of this (T-11): same rules live in `AwakeLogic`; the Tauri shell should reuse the engine's busy state, not recompute it.
- A Settings choice for the 5-minute "routine due soon" window and the 20% battery limit.

## Competitive pass (2026-12-14, from the T3 Code / Paradev / OpenMausBot / dusk bot gap research)
Goal: a user picks Belay over those four. Not yet built; each agent works in `feat/<ticket>`.

| # | Ticket | Area | Status |
|---|---|---|---|
| T-21 | Failover you can see: chat chip and "continued on <provider>" marker when a backup answers; contact-roster right-click (pin, mark unread, duplicate, hide) | Swift BaseCamp | merged (see HANDOVER.md) |
| T-22 | Event triggers for routines (GitHub PR, Linear issue, Sentry, generic webhook) + Slack bridge (outbound-only, ADR 0044) | `automations/`, `bridges/` | todo |
| T-23 | Install a team from one Markdown file; export / import a buddy or crew as a file (secrets stripped) | `packs/` | todo |
| T-24 | Auto-router in rooms (message without @mention goes to the right buddy, with visible reason); per-routine cost cap + daily budget | `crew/` | todo |
| T-25 | Themes (import a theme file) + full keybinding editor in Settings | Swift `Settings/` | todo |
| T-26 | Workflows: multi-step durable runs with a human approval step; `belay orchestrate` so one agent can spawn and read workers | new `workflows/`, `cli/` | todo |
| Parked, needs owner decision | Phone relay + push (new protocol / hosting), connected-apps OAuth marketplace (new deps), design mode in browser pane, guest links, i18n | | |

Status of T-21 to T-26 (2026-12-14): all merged into local `main`, engine tests green, none hand-checked. Also merged: T-20 (computer use engine), T-34 (money/message gate, ADR 0050), T-35 (SKILL.md skills), pixel buddy style setting. Next: T-28, T-36, T-21F/T-22F. Full handover: `docs/HANDOVER.md`.

## Next batch (2026-12-14, from the UI/agent swarm and the Clarity dogfood, `docs/dogfood-clarity.md`)
| # | Ticket | Status |
|---|---|---|
| T-40 | Per-project policy file: deny-read `.env*`, deny `db:*`, `drizzle-kit`, `git push`, deploys, protected branches; enforced for every agent, shown on the notch | built and merged (notch "Blocked" wing added 2026-12-15, owner check pending) |
| T-41 | One-click worktree: branch + install command + env profile (placeholder/copy/none), listed with dirty state and agent | built on `feat/t40-t41-policy-worktrees` |
| T-42 | Checks panel (typecheck, lint, tests per worktree, auto re-run, failures link to file:line) | built on `feat/t42-t47-checks-fanout`, not seen on screen |
| T-43 | Visible agent pointer that flies to the target before a click (Clicky idea, MIT, ideas only) | built (branch feat/t43-t46-pointer-cursors), not seen on screen |
| T-44 | Branch picker + Commit dropdown + Search and Git tabs in the right panel (T3 parity) | done (branch picker, Commit dropdown, Search and Git tabs, Run row; not clicked through) |
| T-45 | Footer: avatar, usage, "Update all"; thread rename in belayd (`workspace.rename`); real started-at per thread | done (feat/t45-sidebar-chat-fixes) |
| T-46 | Event cursors so a reconnecting app replays missed deltas (T3 does this); today only `agent.history` + `agent.cards` | built (branch feat/t43-t46-pointer-cursors) |
| T-47 | Fan-out from findings, saved audit recipes, alarm when an agent works outside its worktree, merge-back helper | built on `feat/t42-t47-checks-fanout`, not seen on screen |
| Bug | Stuck Stop square and dev chat empty state: fixed in T-45. Stale ports after a refused `workspace.ports`: fixed in T-44 | fixed, not re-checked live |
