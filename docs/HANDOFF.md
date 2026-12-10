# Handoff: what is done, what is left (2026-12-10)

Read first: `AGENTS.md`, `docs/STATE.md` (board + repo rules), `docs/gap/AUDIT-2.md` (gap audit vs Paradev and T3 Code), ticket files in `docs/tickets/B-084..B-113`.

## On `main` (pushed, `90fd635`)
Everything below is merged, `bun test` green (817+), `swift build` 0 warnings, 24 selftests pass, release build clean:
- First run (onboarding, calm empty/error states, plain-language mode), shortcut editor, notification sounds + Dock badge, light theme + a11y labels + text size, ACP agents (Gemini, Cursor, Copilot, Grok Build, Antigravity), Codex insight + tool lending, file tree / ⌘P / search / editor, browser tab + dev ports, usage page + rings, working-at-once queue, fork / continue with another agent / auto-resume, headless `belayd` + device pairing (ADR 0041), plugin install with diff (ADR 0040), bug sweep (symlink escapes, duplicate notifications, save race, run-log flush), UI pass (screenshots in `docs/screenshots/ui-pass/`).

## Unfinished work: six cluster branches, NOT merged, NOT pushed
Each lives in a git worktree under `.claude/worktrees/agent-<id>/`. Commits exist, plus uncommitted edits. Each branch was cut from main `3ebf723`: finish, commit, `git rebase main`, then merge into main with `--no-ff` and push. Merge hotspots: `ConversationView`/`ComposerKit` (B and E), `workspaces/service.ts` (A, D, F), protocol `envelope.ts` / `index.ts` (all: union conflicts), `CHANGELOG.md` and `STATE.md` (keep both sides).

| Cluster | Worktree id | Branch | Committed | Still to do (tickets in `docs/tickets/`) |
|---|---|---|---|---|
| A git hosts / PR flow | a3c9d59e68c54d7e5 | `feat/cluster-a-git-hosts` | B-088 (fix checks, reply/resolve), B-085 (GitLab, Bitbucket, Forgejo/Gitea, Azure) | B-087 auto-name + clone/publish, B-084 stacked PRs, B-086 Jira + GHES; commit the 2 dirty files |
| B agent UX | ad80823ffaff2c51a | `feat/cluster-b-agent-ux` | B-090 (narration, goal card), B-092 (subagents panel, switch agent) | B-091 side chats + /goal + chore model, B-093 log doctor, B-089 Amp adapter; 9 dirty files to check/commit |
| C browser / capture | a86e60cb9509922c8 | none: detached, 0 commits | nothing committed; 21 dirty files (B-094, B-095 work in progress) | Inspect `git status` in the worktree, create branch `feat/cluster-c-browser`, run checks, commit; then B-097 tabs/zoom/find, B-096 Design Mode, B-098 SnapShots |
| D CLI / bridges | a67f6e58cfb8b5404 | `feat/cluster-d-cli-bridges` | B-099 (belay CLI 2), B-101 (Telegram + Discord bridge) | B-100 plugin catalog, B-102 settings export, B-103 SSH hosts; 3 dirty files |
| E composer / diff | ac87001a1825c2030 | `feat/cluster-e-composer-diff` | B-105 (composer flow), B-107 (diff polish) | B-104 attachments/Mermaid, B-106 share card + deep links, B-108 zen + search; 13 dirty files |
| F board / editor | ae2413ab83568b025 | `feat/cluster-f-board-editor` | B-113 (focus, F6, VoiceOver), B-109 (workspace board) | B-111 editor upgrades, B-112 storage cleanup, B-110 multi-repo; 12 dirty files |

Resume an agent with SendMessage to its id (context is kept), or start fresh in the same worktree. Before merging any branch run: `.claude/skills/belay/scripts/verify-repo.sh`, `cd core && bun install && cd packages/belayd && bun test`, `cd apps/mac && swift build` (0 warnings), `apps/mac/scripts/*-selftest.sh`.

Lesson learned: agents cut from an old base conflict heavily. Always branch from current `main`.

## Not started, needs the owner
- B-027 Apple Developer ID + notarization + Sparkle/Homebrew cask; B-028 Anthropic question about launching the user's `claude`; B-029 free/paid line (draft ADR `docs/decisions/0042-free-and-paid-line.md` is **proposed**, not accepted); B-030 Expo/Cloudflare/APNs accounts.
- B-074 phone app + relay, B-081 hosted cloud tier (after B-029).
- B-071 Codex live run (needs Codex installed); B-016/B-023/B-055 live checks with real hooks, `gh`, Linear (`docs/gap/verify-live.md`).
- B-080 i18n (after UI settles).

## Known open problems
- No TypeScript typecheck exists in `core/` (no tsconfig, no typescript dev dependency); types are only exercised by `bun test`. Worth a ticket.
- Possible steering races (unconfirmed): hard-kill timeout deleting the new turn's restart record; interrupt during a send still preparing waits out the 8 s timer and kills the session. See `core/packages/belayd/src/agents/steer.ts`.
- `crew.say` is a protocol request with no handler; two port scanners (`workspaces/ports.ts`, `files/ports.ts`) and two Swift port stores should be unified.
- Update checker contacts GitHub daily by default (owner to confirm). Repo moved to `github.com/Proxyy587/belay`; remote still points at the old `beyleaf` URL (works via redirect).
- Never seen on screen: file editor, ⌘P, shortcut recorder, fork menu, usage rings, agent picker popover, mode pill, sounds, light-mode contrast (not measured on every page), most real-data states. Everything for the new agents and Codex is UNVERIFIED live (only `claude` and `opencode` are installed here).
- UI leftovers: chat greeting has an exclamation mark and life-admin starter chips in coding workspaces; plain-language mode not applied everywhere; one native popup picker among `BCDropdown`s; STATE.md has old duplicate rows (B-025, B-041, B-042, B-056, B-058).
- Local branch `old/usage-fork-resume` can be deleted; agent worktrees can be removed with `git worktree remove` once their branches are merged.
