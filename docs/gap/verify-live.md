# Verify live: what a script can check, and what only a person can

**Run:** 2026-12-10 on the dev Mac, branch `feat/p0-foundation`. Source of the list: the UNVERIFIED and "built, not seen" items in `docs/STATE.md`. Rule for this file: a script may only run things that never trigger a macOS permission prompt, play audio, open a window, or touch the owner's settings or agent logins. Output below is copied from real runs. Anything not run is marked UNVERIFIED.

## A. Scriptable, and run

| # | Check | Command (repo root) | Result |
|---|---|---|---|
| 1 | `belayd` and protocol logic (crew, workspaces, automations, notifications, CLI against a real `belayd` socket, agents against fake CLIs, session bus shim round trip) | `cd core/packages/belayd && bun test` | **PASS.** `506 pass, 0 fail, 1967 expect() calls, 44 files, 31.66 s` |
| 2 | Swift app builds with 0 warnings | `cd apps/mac && swift build 2>&1 \| grep -c 'warning:'` (after touching the new files to force a recompile) | **PASS.** Output `0`; last line `Build complete!` |
| 3 | Notch widget, hover, sessions, diff, race and notification-link logic | `apps/mac/scripts/widgets-selftest.sh` | **PASS.** Last lines: `ok notify: half-hour steps for quiet hours` then `PASS` |
| 4 | Terminal emulator and layout logic | `apps/mac/scripts/terminal-selftest.sh` | **PASS.** Last line `PASS` |
| 5 | Command palette logic | `apps/mac/scripts/palette-selftest.sh` | **PASS.** Last line `PASS` |
| 6 | Repo rules (licences, ADR index, no credential reads, CHANGELOG) | `.claude/skills/belay/scripts/verify-repo.sh` | **PASS.** Last line `verify-repo: PASS` |
| 7 | Routine catch-up after sleep (B-043) | part of 1: `bun test src/automations` | **PASS.** 79 tests in that folder; catch-up once, catch-up off (shows Missed), restart after a long sleep (one run, none on the next ticks), disabled owes nothing |
| 8 | `belay` CLI as a real process against a real `belayd` (B-053 "done in code") | part of 1 (`src/cli`) | **PASS** in `bun test`. The Swift side (approval dialog, install button) is not covered, see B. |
| 9 | Workspaces, worktrees, local commit, archive against real `git` in temp folders | part of 1 | **PASS** in `bun test` |
| 10 | Fake `gh` and fake Linear for PR list and issue sources (B-054, B-055) | part of 1 | **PASS against the fakes only.** Real GitHub and Linear output shapes stay UNVERIFIED (B below) |

Not run on purpose: `apps/mac/scripts/beat-selftest.sh` (audio tap code, may touch audio capture permission), `Belay --core-probe` (launches the app).

## B. UNVERIFIED, and why a script cannot settle it

| Item (from STATE.md) | Why not scriptable | Who or what settles it |
|---|---|---|
| macOS notification banner, permission prompt, click-through and "Stop sending me these" button (this branch) | Needs the Notifications permission prompt and a bundled `.app` | Owner: run the DMG build, trigger a finished routine |
| Finder double-click launch brings Base camp to the front | Needs a GUI launch | Owner |
| Real new-workspace flow through the folder chooser | Opens a native panel | Owner |
| Notarization with the 89 MB bundled Bun binary, hardened-runtime entitlements (B-027) | Needs Apple Developer ID | Owner |
| Voice input (B-041), picture attachments and paste | Microphone and speech permissions | Owner |
| Mac tools, computer lease, Esc takeback (B-026) | Screen Recording and Accessibility permissions | Owner |
| Real Claude Code and Codex hook events (`async: true`, `permission_prompt`, `SessionEnd`, `Interrupt`, `SubagentStart`) (B-016) | Needs real signed-in agents; hooks install writes into the user's agent config | Owner session with a throwaway project |
| Codex adapter live (B-052) | Codex not installed on the dev Mac | Install Codex, then run `e2e/` |
| Live race with real agents (B-022) | Spends real agent usage | Owner |
| Real GitHub `gh` output shapes for PR checks (B-054) and real Linear (B-055) | Needs the owner's `gh` login and a Linear key | Owner |
| Settings Save bar, approved-config state, setup terminal opening (B-050); terminal splits looks, vim in a real shell, idle CPU (B-013, B-051); dragging dividers and shortcuts by hand | Needs eyes and a pointer | Owner, or a UI-automation session granted permission |
| Idle CPU of the notch and terminal | Needs a running app and `docs/performance.md` measurement procedure | Owner or a measured run |
