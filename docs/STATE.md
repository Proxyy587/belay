# STATE: Belay
Updated 2026-12-14. Branch: `main` (pushed to 8c4c131). Plan: `docs/tickets.md`. Goal: ship v0.1 on Tue 2026-12-22. Competitors: T3 Code, Paradev, dusk bot.
**New agent? Read `docs/HANDOVER.md` first**, then `docs/tickets.md` (next batch T-40..T-47) and `docs/dogfood-clarity.md`.

## Loop (every ticket)
Swarm: parallel agents, one worktree + branch each (`git merge main` first, `bun install` in `core/`); Claude merges `--no-ff`, rebuilds, gives the owner a short hand-test list; STATE updated and `main` pushed only after the owner says so.
Before any commit: `.claude/skills/belay/scripts/verify-repo.sh`; `cd core/packages/belayd && bun test`; `cd apps/mac && swift build` (0 warnings). Never use `scripts/run.sh` while other Belay instances run (it pkills them): `--build-only`, then `open -n`.

## 2026-12-15 (latest): parity swarm, workbench layout, connector sign-in, polish merged and pushed
belayd 1830 pass, `swift build` 0 warnings, verify-repo PASS, all Swift selftests pass. Merged: connectors/Settings bug sweep (bridge timeouts, URL-connector Check, provider errors), engine bug hunt (rooms seq, restart-safe tasks, policy/fuzz, crash guard, `platform/pathutil`), T-42 checks panel + T-47 fan-out/recipes/scope alarm/merge-back, parity gaps (webhook log, gate command, job history, failover UI, banner actions, `belay://`, notch "Blocked", doctor in Settings), workbench layout (Environment + Context cards, per-file Undo, helper report pane, footer), release readiness (`scripts/package-mac.sh`, DMG, README, 0700 state dir, second-daemon fix), browser sign-in for MCP servers (ADR 0053), copy cut + demo/debug flags behind `#if DEBUG`.
Live e2e vs real `claude` pass (chat, build-app, buddy drivers, policy, qa-engine, sessions, failover, schedule, smoke, hooks, routines).
**Not seen / unverified:** no real provider sign-in completed in a browser (only up to the sign-in page on Linear/Notion/Sentry); Crew room, Issues, PRs, notch, welcome card and most Settings pages not viewed after the copy cut; New buddy sheet may overflow at 960x560 with chips + roles; spacing/radius audit not done; Undo and Context numbers only tested with a fake CLI.
**Owner to-do:** Apple Developer ID + notarization (B-027, see `docs/release.md`); OK for Sparkle (new dependency); OK to install Codex for live checks; register Linear/Slack OAuth apps (client ids); B-028; ADR 0042. Old worktrees `~/Developer/belay-t05f`, `belay-t06` hold uncommitted changes (left alone).

## Open bugs and unverified
- Codex/ACP drivers never run live (Codex not installed: `npm install -g @openai/codex` needs the owner's OK). Windows/Linux and T-10 CI never run.
- Pointer position maths tested, never seen on a Retina or second display. Rooms (`rooms.onEvent`) events carry no `seq`.
- `agent.cards` on connect and replay may both deliver one card: check the Swift handler tolerates a repeat.
- Policy (ADR 0052) can be slipped by computed file names (`python -c`); reads outside the folder not covered; "shown on the notch" only partly done.
- Rename was Mac-local before T-45; old renames are handed to belayd once.
- One flaky engine test seen twice in full runs, cause unknown.
- Real Claude usage-limit wording, `gh`/Linear output shapes, real agent hooks, `lsof` on other macOS versions UNVERIFIED.
- `e2e/live-panel.ts` and `live-policy-worktree.ts` create worktrees under the real `~/.belay/worktrees`; `~/.belay/worktrees/belay-*` leftovers are old.
- Old merged worktrees outside the repo: `~/Developer/belay-t04f`, `belay-t05`, `belay-t05f`, `belay-t06` (removable). `~/belay-backups/b094-browser-pane-wip.patch` is already applied by AGENT-F.

## Next (see docs/tickets.md)
Owner hand-test list (last message), then fix what they see. T-42 checks panel, T-47 fan-out + audit recipes + merge-back helper, then the UI pass against T3 Code and Paradev. Clarity: 4 fixes on `belay/improve` in `~/Developer/worktrees/clarity-belay` (not pushed); 5 more issues listed in the dogfood log.
Owner decisions pending: `check_my_work` needs a Chromium-family browser (kept); `dev_start` asks every time (done); Codex install; Apple Developer ID (B-027); ADR 0042.

## Decisions (with reasons)
- 2026-12-12 belayd (Bun/TS) is the cross-platform brain; Tauri is the single desktop shell; Swift app ships v0.1 only; OS code only in `platform/` (ADR 0045). Why: ~8 of 157 files are Mac-only; a rewrite loses ~800 tests.
- 2026-12-12 MVP = Claude, Codex, API key + local models; ACP month 1. Approvals are never cut. Why: approvals are the edge over T3 Code and Paradev.
- 2026-12-14 Project policy file refuses, never asks, at every level (ADR 0052). Money and message gate in the floor (ADR 0050). Workflows fail closed (ADR 0049).
- 2026-12-14 Buddy chat = simple composer; workspace chat = workbench composer. Why: owner wants buddies simple.
- 2026-12-14 No continuous face animation; stills + blink. Why: one animated face cost ~40% CPU (rule: no idle animations).
- Swift renders, TypeScript decides (ADR 0001). Never touch agent logins (0004). Fail open to the agent's own prompt, never auto-allow (0005). No GPL; dusk bot study-only (0003, 0008). Free and open source now (0042 proposed).

## Owner to-do
Apple Developer ID + notarization (B-027); ask Anthropic about launching the user's own `claude` (B-028); accept or change ADR 0042 (B-029); pick 5 testers; 
