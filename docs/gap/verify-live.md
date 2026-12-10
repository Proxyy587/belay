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

## C. PR loop (B-070 part 4): assumptions about `gh` that need one live check

Written against gh's documented `--json` fields and tested only with fake `gh` scripts. Check each with a real signed-in `gh` on a throwaway repo that has a failing GitHub Actions job (read-only commands first; the merge check needs a disposable PR).

| # | Assumption | Live check | If wrong |
|---|---|---|---|
| C1 | `gh pr view --json ...,mergeStateStatus,baseRefName` is accepted, and `mergeStateStatus` is `BEHIND` when the base moved | `gh pr view --json mergeStateStatus,baseRefName` on a PR whose base has new commits | "behind base" never shows; field list in `PR_FIELDS` (`gitflow.ts`) |
| C2 | Check rollup entries carry `detailsUrl` (check runs) or `targetUrl` (status contexts), and a GitHub Actions one looks like `https://github.com/o/r/actions/runs/<run>/job/<job>` | `gh pr view --json statusCheckRollup` | No log offered ("not a GitHub Actions job"); `parseChecks`, `parseRunRef` |
| C3 | `gh run view <run> --job <job> --log-failed` prints only the failing steps' lines, exits 0, and works without `--repo` inside the worktree | run it for a failed job; also while the run is still in progress | "GitHub has no log yet" message; `ci.ts` |
| C4 | `gh repo view --json mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed` returns three booleans | run it; try a repo with only squash enabled | Merge falls back to allowing every method (GitHub still refuses a forbidden one) |
| C5 | `gh pr merge <n> --squash` etc. ends the PR as MERGED and exits 0 even with auto-merge or merge queue repos | merge a disposable PR; try a repo with a merge queue | The card reports failure with gh's first stderr line |
| C6 | A failing required-reviews state shows as `reviewDecision: CHANGES_REQUESTED` | request changes on a test PR | No "changes requested" notice or merge block |
| C7 | The scrub catches the secret shapes GitHub's own log masking leaves (GitHub masks registered secrets as `***`; unregistered ones show) | read a real failed log with a fake token printed | A token shape missing from `scrubLog`. Treat the scrub as best effort; the log is shown to you before it is sent |
| C8 | Polling cost: 30 s front pace uses about 1 `gh pr view` per watched PR; GitHub's rate limit tolerance for a handful of watched PRs | watch 3 PRs for an hour, read `gh api rate_limit` | Raise the base interval (`prPollMs`) |
| C9 | The shell's `notify.focus` reaches belayd, so "background" slows polling, and a real macOS banner appears for a watch notice | Watch a PR, switch apps, fail a check | Pace stays at front speed (harmless); banner path is the B section item above |
