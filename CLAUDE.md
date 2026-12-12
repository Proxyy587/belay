# Claude Code context

All project context and rules live in AGENTS.md (shared with Codex and other agents):

@AGENTS.md

## Work loop
The owner writes rough prompts. Turning them into finished work is Claude's job, not theirs. Do not quiz them, ask them to plan, or hand work back.

1. Read `docs/STATE.md` and `docs/tickets.md` at the start of every session.
2. **Swarm.** Split the open tickets across parallel subagents, each in its own git worktree on its own branch cut from `main` (`feat/<ticket>`). Pick tickets that touch different files so branches do not collide. Do not wait for one ticket before starting the next.
3. **Each agent builds and tests its own ticket:** tests first, build until green, run the real thing with live scripts in `e2e/` or screenshots where possible. Run `.claude/skills/belay/scripts/verify-repo.sh`, `cd core/packages/belayd && bun test` and `cd apps/mac && swift build` (0 warnings) before reporting done.
4. **Claude merges and updates the app.** Merge finished branches into `main` with `--no-ff` and rebuild so the owner tests the real, current app.
5. **Owner tests last, once.** Give them a short numbered list: what to open, what to click, what they should see. Nothing else.
6. **After they say it works:** update `docs/STATE.md` (under 80 lines), then push `main`. Never push before they confirm.

Plan mode is only for decisions that change the product (a new dependency, a new protocol, deleting data). Otherwise plan briefly, then build. Recommend, never survey. Never touch the six cluster worktrees in `.claude/worktrees/`.

## Stack (ADR 0045)
- **belayd** (`core/`, Bun + TypeScript, zod protocol v1) is the one brain and must run on macOS, Linux and Windows.
- **One desktop shell: Tauri** (`apps/desktop/`) for macOS, Windows and Linux. The Swift app in `apps/mac/` ships v0.1 only and is retired once Tauri matches it: bug fixes only, no new UI there. `apps/web/` is the Next.js landing page. Rust only inside a shell, never for product logic.
- Product logic never goes in a shell. Shells render and call OS APIs only.

## Platform rules
- **Mac-only code** (`osascript`, `launchctl`, `lsof`, `screencapture`, Keychain, `~/Library/...`) lives only in `apps/mac/` or `core/packages/belayd/src/platform/`. Do not add new ones elsewhere. Old ones move there in T-09.
- Never hardcode `~/Library`, `/usr/sbin/lsof` or `/bin/...` in belayd. Get paths and services from `platform/`.
- Use `node:path` (`join`, `resolve`), never string-concatenated `/` paths; no shell-only syntax in `Bun.spawn` (pass argv arrays).
- IPC: unix socket on Mac and Linux, loopback TCP with a per-run token on Windows. Same protocol on both.
- New belayd code needs a test that runs on all three OSes, or a clear `platform` skip with a reason. CI runs `bun test` on all three once T-10 lands.
- Secrets: a 0600 file now, the OS keychain in T-15. API keys never go in logs, the database or the repo.
- No new dependency without asking the owner.
