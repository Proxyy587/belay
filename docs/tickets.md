# Tickets

One ticket at a time. Loop: plan (files + tests) -> owner approves -> write tests, build until green -> owner checks by hand in the app -> commit, update `STATE.md`, explain-back quiz. Order below is the build order. Do not start a ticket before the one above is checked by the owner.

Status: `todo` | `current` | `done` | `parked`. "Built" in STATE.md means code exists, not that it works live.

## v0.1: MVP (ship Tue 2026-12-22)

| # | Ticket | Plan features | Files to look at | Status |
|---|---|---|---|---|
| T-01 | Driver interface + Claude driver: send a turn, stream, resume after restart, typed errors (login refused, usage limit) | 1, 2 | `core/packages/belayd/src/agents/{manager,claude,process,usage-limit}.ts`, `protocol/src/agents.ts` | current |
| T-02 | Codex driver (`codex app-server`), nothing outside the driver changes | 3 | `agents/codex.ts`, `agents/codex.test.ts` | todo |
| T-03 | API-key driver: OpenAI-compatible + local Ollama, own tool loop, key in a 0600 file | 4 | `agents/openai.ts`, `providers/providers.ts` | done (2449846, merged 5843dba; owner hand-check skipped by owner's choice) |
| T-04 | Provider setup screen: Ready / Needs sign-in / Not installed, exact command to run, test call | 5 | `engines/{detect,connect,catalog}.ts`, Swift Settings > Agents | done (engine only), commit 988e8c1 |
| T-05 | Buddies as contacts: templates, job description reaches every driver, provider + model + folder | 6-9 | `crew/`, `agents/custom.ts`, Swift buddy list + profile | built, owner check pending |
| T-06 | Streaming chat, collapsible tool steps, Stop, chats survive restart | 10-12 | `sessions/`, `agents/transcript.ts`, Swift ConversationView | built, owner check pending |
| T-07 | Approval cards (once / always / deny), level per buddy, safety floor, fail closed on timeout or closed app | 13-16 | `agents/rules.ts`, `sessions/`, `rules/` | built, owner check pending |
| T-08 | Schedules, run log, desktop notifications, catch-up once after sleep | 17-19 | `automations/`, `runs/`, `notify/` | built, owner check pending |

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

## Ideas for later (from T-05F, not built)
- Sidebar rows could show each buddy's agent and model under its name, and a small dot when its agent is not Ready.
- The chat could read `errorKind` on a refused send and offer "Sign in" or the install command right in the message (reuse the setup row).
- New buddy sheet: a Folder picker (today the folder is set on the profile) and a "same as" copy from another buddy.
- Changing a buddy's agent mid-conversation could offer to carry the chat over (`agent.switch` already exists).
- The Tauri profile should reuse the same rules as `BuddyFormLogic.swift` through the protocol, not a second copy.
