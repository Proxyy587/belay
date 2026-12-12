# Claude Code context

All project context and rules live in AGENTS.md (shared with Codex and other agents):

@AGENTS.md

## Work loop
Start every session by reading `docs/STATE.md` and `docs/tickets.md`. Work one ticket at a time: plan mode (files + tests) -> owner approves -> tests first, build until green -> tell the owner exactly what to check by hand -> after they confirm, commit, update `docs/STATE.md` (keep it under 80 lines), then quiz them with explain-back questions one at a time. Never start the next ticket before the owner confirms the current one. The owner is not a software engineer: explain choices plainly and give a recommendation, not a survey.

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
