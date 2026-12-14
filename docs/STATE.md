# STATE: Belay
Updated 2026-12-14. Branch: `main`. Plan: `docs/tickets.md`. Goal: ship v0.1 on Tue 2026-12-22, then fix and add what users ask for. Competitors: T3 Code, Paradev, dusk bot.

## Loop (every ticket)
1. Plan mode: files + tests, owner approves. 2. Tests first, build until green. 3. Owner checks by hand (exact steps given). 4. Commit, update this file, explain-back quiz, one question at a time.
Before any commit: `.claude/skills/belay/scripts/verify-repo.sh`; `cd core/packages/belayd && bun test`; `cd apps/mac && swift build` (0 warnings).

## 2026-12-14: T-04, T-04F, T-17, T-05, T-05F, T-06, T-06F done (self-verified, on `main`, NOT pushed)
belayd 1200 pass, `swift build` 0 warnings, Swift self-tests pass, verify-repo PASS. Seen on screen against a temp state dir: Settings > Agents (Claude Ready + Test = Working, Codex not installed + Copy command), New buddy sheet (all 9 roles, provider chips, grouped "Not installed" line), profile ("Browser" tab), pip + routine back after restart, the four chat banners (login, limit "resets at 3 pm", other + Show details, not installed + install command), Stop visible, idle CPU 0.0%.
Live: `e2e/live-buddy-drivers.ts`, `live-chat.ts` (claude + opencode), `live-persist.ts`, `live-provider-setup.ts`. Owner has NOT checked any of it by hand.
Not seen: first-run welcome screen, queued chips, a tool step opening (buddy chats hide steps; see ideas in tickets.md). Codex live still pending; Windows/Linux unverified.
Left alone in the checkout: uncommitted Codex work (`agents/codex.ts`, `codex.real.test.ts`, `e2e/live-codex.ts`) belongs to T-02; old T-04F/T-05/T-06 branches and worktrees are now merged and can be removed.
**Next: owner hand-check of T-04F/T-05F/T-06F, then T-02 (Codex live) or T-12 (ACP agents live).**

## 2026-12-13 swarm merge (T-05..T-16, all on `main`, NOT pushed)
Eight agents built in parallel worktrees; merged and re-tested by the lead: belayd 1096 pass in unix mode AND `BELAY_TRANSPORT=tcp` mode, `swift build` clean, verify-repo PASS.
Live-verified against real `claude` (temp state dirs): T-05 job description reaches Claude; T-06 streaming/Stop/restart (`e2e/live-chat.ts`); T-07 held/allow/deny/timeout/app-closed (`e2e/live-approvals.ts`); T-08 scheduled run + sleep catch-up (`e2e/live-schedule.ts`); T-13 failover signed-out Claude to real opencode (`e2e/live-failover.ts`); T-15 real macOS Keychain; T-16 `belay doctor`; T-10 TCP+token path on Mac; T-11 Tauri spike builds and shows buddies (native window).
UNVERIFIED: anything on Windows/Linux (T-10, T-15 backends, CI never run); Codex live (not installed); Swift screens for T-05 profile, T-13/T-14 (no UI yet) beyond one screenshot of the profile; new deps for `apps/desktop` (vite, tauri crates) need owner OK; ADR 0005 "fail open" vs T-07 "fail closed" needs a short ADR; AGENTS.md rule 6 "No TCP ports" needs updating for ADR 0046.
UI: workspace tabs are icon-only, side panel keeps one width on every tab, side panel stays reachable in small windows (full-width with "Back to chat"). Compiled and checked only on a 1010pt window; small widths not yet seen.

## Current ticket
**T-04** DONE (engine) on `t-04-provider-setup` (2026-12-13). `providers.setup` returns state + install/sign-in command per provider; `providers.test` runs one tiny prompt on the cheapest model. Live: real Claude ready and test ok (haiku, ~4 s), empty config gives needs-signin and `errorKind: login`, Codex not-installed, local OpenAI-style server ready then error. Unverified: Codex live, Windows/Linux. 
**T-01** DONE on `feat/t01-t02-drivers` (2026-12-12). Failed turns now carry `errorKind` (login | usage-limit | not-started | other) from one classifier, `agents/errors.ts`; `contract.test.ts` runs the same scenarios on the Claude, Codex, ACP and API-key drivers. Verified by Claude against the real `claude`: e2e live smoke 24/24; quit, restart, same session id and memory kept; empty config folder gives `errorKind: login`. Owner hand-check PASSED 2026-12-12: streaming, Stop, quit and resume, and the not-signed-in message all work on screen. Still open: the chat UI does not yet show a tailored message for usage-limit / not-started (Swift decodes `errorKind` but only login was seen). Next: explain-back quiz, then ACP registry ticket (plan first).
**T-02** Codex: contract tests pass on recorded frames; Codex is not installed on the dev Mac, so live check pending.
ACP registry now merged (see hand-checks).

## Hand-checks the owner still owes (all merged into `main` 2026-12-12, NOT pushed; no new work until these are checked)
Nothing below has been seen on screen by Claude; tests only (1003 pass, 0 fail). Build is frozen: T-05 and T-06 wait.
1. Chat error messages: sign `claude` out, send a message, see "Sign in to Claude Code to continue" + Copy command; then Try again after signing in. (usage-limit and not-started wording not seen live.)
2. ACP registry: Settings > Agents > Agent registry lists about 20 agents, each with `Runs: <exact command>`.
3. Registry Add: tap Add on one (e.g. Gemini CLI); only that row says Checking…, then it appears under "Your own agents"; nothing ran before the tap.
4. Registry offline: Wi-Fi off + Reload keeps the list with an "Offline: showing the list saved on …" line; download-only agents say "Download only".
5. T-03 API-key chats (live-checked with a stand-in server, `bun e2e/live-apikey.ts`): add a real Ollama or OpenAI-compatible provider, chat "My name is Ada", quit and restart, ask "What's my name?"; owner skipped the by-hand check.
6. T-09 platform: `belay ports` shows a dev server running in a workspace; `belay service install` prints the plist and writes nothing; `belay status` still connects.
7. T-04 Not installed rows: each shows `Run: <install command>` and the folders searched. Codex is installed only under Paradev's folder, so run `npm install -g @openai/codex` and confirm it moves to Installed. (Engine call `providers.setup` + `providers.test` done 2026-12-13; `e2e/live-provider-setup.ts`.)
8. Agents at once: stepper starts at 4 with no upper cap; above 8 the slow-down warning appears; the **No limit** chip in the same row dims the stepper and shows ∞, **Set a limit** brings it back; the choice survives a restart.

## Open follow-ups (not started)
T-04 UI: no screen shows `providers.setup` / Test yet (engine only); T-02 Codex live check (needs Codex on PATH); belayd's own default is still 6 when run without the app; old agent worktrees under `.claude/worktrees/` need cleanup.

## Done tickets
None under the new list. Code already on `main` (from the old board, tests green at 817+ on 2026-12-10, but mostly NOT checked live): Claude/Codex/ACP/OpenAI agents, buddies, workspaces + diffs, approvals and rope rules, automations + runs + notify, usage, fork/continue, headless belayd + pairing, plugins, onboarding. 2026-12-12: docs cut from 43 files to 17; tickets rewritten; ADR 0045.

## Open bugs and unverified
- Never seen on screen, only compiled: Notifications page, Import from Paradev, Ports list, macOS banner click-through, Settings save bar, "open PR or branch" field, Run button, per-day quiet hours.
- Real Codex, `gh` and Linear output shapes UNVERIFIED; real Claude usage-limit wording UNVERIFIED; real agent hooks UNVERIFIED (B-016, B-023, B-055, B-071).
- `lsof` output format on other macOS versions UNVERIFIED.
- Swift types for notify and migrate protocols are hand-mirrored; `swiftdrift.test.ts` catches renamed fields, not changed types.
- Leftovers from B-083: `failing` set never prunes deleted routines; Ports list says "Nothing yet" beside ports; stale ports after a refused `workspace.ports`.
- Not built: Paradev session import; `cli.approval` dialog never clicked.
- Unmerged work: 6 cluster branches in `.claude/worktrees/` (about 70 uncommitted files, 7.8 GB). Do not delete. Branch fresh from `main` if ever resumed.

## Decisions (with reasons)
- 2026-12-12 Keep belayd (Bun/TS) as the cross-platform brain; Tauri is the single desktop shell for Mac, Windows and Linux; Swift app ships v0.1 only, retired when Tauri matches it; OS code only in `platform/` (ADR 0045). Why: only ~8 of 157 files are Mac-only, a rewrite loses ~800 tests, and one shell beats three.
- 2026-12-12 One ticket at a time, test by hand before moving on. Why: 100+ tickets were built but never verified live.
- 2026-12-12 MVP = Claude, Codex, API key + local models; ACP is month 1. Approvals are never cut. Why: approvals are the product edge over T3 Code and Paradev (both default to full access).
- Swift renders, TypeScript decides (ADR 0001). Never touch agent logins; run the user's own CLIs (0004). Fail open to the agent's own prompt, never auto-allow (0005). Why: trust is the whole pitch.
- No GPL code; dusk bot is study-only, never copied (0003, 0008). Why: keeps Belay MIT.
- Free and open source now; paid only for hosted services later (0042 proposed). Why: reach first.
- No idle animations. Why: a shimmer cost 22% CPU.

## Owner to-do
Apple Developer ID + notarization (B-027); ask Anthropic about launching the user's own `claude` (B-028); accept or change ADR 0042 (B-029); pick 5 testers (Claude, ChatGPT, API key, local model).

## Handoff for the next agent (2026-12-12)
- Branch `feat/t01-t02-drivers` (merged into `main` with `--no-ff`). Read `docs/tickets.md` for the order; **T-01 is done, T-02 (Codex) is built but unverified live (Codex not installed on the dev Mac)**, next is the quiz for T-01, then T-02/T-03.
- Owner is not a software engineer and wants YOU to test: run the app or the live scripts and show results, then ask only for what you cannot do. No computer-use tools existed in the last session, so clicking in the app was not possible; a screenshot of one window works via `screencapture -l <window id>`.
- Setup: `cd core && bun install` first (tests fail with "Cannot find module @belay/protocol" without it). Tests: `cd core/packages/belayd && bun test` (970 pass). Mac: `cd apps/mac && swift build`; run with `apps/mac/scripts/run.sh`. Checks: `.claude/skills/belay/scripts/verify-repo.sh`.
- Live scripts (real `claude`, about a cent): start `bun core/packages/belayd/src/main.ts --headless --state-dir <tmp>`, then `bun e2e/live-smoke.ts <tmp>/belayd.sock` (24 checks), `e2e/live-resume.ts` (restart memory), `e2e/live-signedout.ts` (typed login error). Never use the owner's real Belay state dir.
- Idea awaiting owner OK: read the official ACP registry `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` (47 agents: Qwen, Kimi, Cline, Droid, Kiro, goose...) so Settings lists every harness with its real launch command; user taps Add after seeing the exact command (most use `npx`). API-key and local providers (OpenAI, OpenRouter, Groq, Ollama) stay as provider presets (T-03). Swift UI should use `errorKind` to show a sign-in or wait message.
- T-03 DONE (2449846): `openai.ts` saves history to `<state>/api-history/<session>.json` (0600, no key, no pictures), trims old exchanges with a visible notice, sends tool pictures only to models that look like they see them (else a text note), and cleans the key out of streamed text, errors and history. Next: T-02 live check, T-04 test-call button, then the hand-checks above. Ideas at the bottom of `docs/tickets.md`.
- Git: one branch per major update, `--no-ff` into `main`, then push. Six old cluster worktrees under `.claude/worktrees/` are untouched on purpose.
