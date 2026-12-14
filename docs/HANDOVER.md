# Handover: read this first if you are a new agent

Written 2026-12-14 at the end of the "competitive pass" session. Then read `docs/STATE.md`, `docs/tickets.md`, `CLAUDE.md`, `AGENTS.md`.

## What Belay is
A free, open-source (MIT) desktop app that supervises AI coding agents and runs "buddies" (always-on helpers with a job, memory, routines and approval levels) on the AI the user already pays for: Claude Code, Codex, ACP agents (Gemini, Cursor, Copilot...), any API key, or a local model (Ollama). Mac first (Swift notch app, `apps/mac`), Tauri shell for Windows/Linux/Mac later (`apps/desktop`, spike only). All product logic is in `belayd` (Bun + TypeScript, `core/packages/belayd`); shells only render and call OS APIs.

**The goal the owner set:** a user should choose Belay over T3 Code, Paradev and dusk bot (Duskbot). Paradev's parallel-agent workspaces are the biggest inspiration; the notch, buddies, approvals-that-fail-closed and the safety floor are Belay's own edge. Ship v0.1 (Mac) on Tue 2026-12-22. Order: features first, then a hand-test by the owner, then a UI pass that must beat the reference apps.

## The owner's rules (do not break)
- The owner writes rough prompts. Do the planning, the building and the testing yourself. Do not quiz them. At the end give a short numbered hand-test list.
- Swarm: parallel subagents, one git worktree and branch each (`feat/<ticket>`). Claude merges with `--no-ff`, rebuilds the app. **Never push before the owner says it works.**
- Before any commit: `.claude/skills/belay/scripts/verify-repo.sh`, `cd core/packages/belayd && bun test`, `cd apps/mac && swift build` (0 warnings).
- Never touch the six cluster worktrees in `.claude/worktrees/` (branches `feat/cluster-*`). No new dependency without asking. No GPL code. dusk bot (`refs/newbot`, PolyForm Noncommercial) is ideas-only, never copied. Paradev and T3 Code are MIT: code may be adapted with the notice kept (see `docs/oss-reuse.md`). OpenMausBot is Apache-2.0 except its `enterprise/` folder (do not read).
- Fail closed on approvals; untrusted content never grants permission (ADR 0011, 0047, 0050). Never read agent logins (ADR 0004).

## Reference material
- `refs/` (git-ignored clones): `t3code`, `paradev`, `newbot` (= dusk bot), `OpenMausBot`, `perch`, `clicky`, `avo`, `DynamicNotchKit`, `openclicky`.
- `refs/t3codeparadevduskbot.txt` (4,853 lines): a feature inventory of the three competitors (appendix A, with a "Top 25" list per app), the gap table (section 4), and ticket prompts T-00..T-50 (section 5, ordered in section 6). Read with `sed -n` by line range, it is large. Its ticket numbers (T-20, T-28, T-34, T-35, T-36...) are the master plan.

## State of the code (local `main`, NOT pushed)
Engine tests: `bun test` in `core/packages/belayd` = 1522 pass, 0 fail. `swift build` = 0 warnings. verify-repo PASS.

Merged this session (all engine + tests; none seen on screen by the owner):
| Ticket | What | Notes |
|---|---|---|
| T-20 | Safe computer use engine: per-window lease (5 min), a card for every action, take-control, blocked-app list, before/after log | Mac backend in `platform/computer.ts`; `JXA_AX`/`JXA_SECURE` never run live; no Swift UI (take-control button, Esc hook, pointer = T-21F/T-22F); Cua Driver NOT added (licence needs owner OK) |
| T-21 | "continued on <provider>" marker + chip when a backup answers; buddy right-click: pin, unread, duplicate, hide | Mac UI never seen on screen; marker not persisted in history |
| T-22 | Signed webhook triggers (GitHub, Linear, Sentry, generic HMAC), dedupe, rate limit; Slack bridge (outbound only, reactions answer cards) | ADR 0048; header formats UNVERIFIED; no Slack row in Settings; "talk to a buddy from Slack" NOT built (ADR 0044 forbids free text becoming agent input; needs an owner decision + ADR) |
| T-23 | Team from one Markdown file; `belay pack import|export` | engine + CLI only, no Swift UI |
| T-24 | Auto-router for un-mentioned room messages (cheap model, keyword fallback, never above the level); per-routine cost cap + daily run budget | no UI for route reason or caps; Codex reports no dollars so cost cap can't stop it |
| T-25 | Seven contrast-checked themes, theme import with Keep/Undo, keybinding editor hardening | `docs/theme-format.md`; screenshots NEVER taken |
| T-26 | Workflows (JSON/Markdown, durable, approval step fails closed) + `belay orchestrate` + MCP tools | ADR 0049; cancelling a run doesn't close its open card |
| T-34 | Money and message gate folded into `agents/floor.ts` (`floor-rules.json`), no Allow-for-chat/Always on gated steps | ADR 0050 (README table order is off) |
| T-35 | SKILL.md folder skills, import only on explicit user action, `~/.claude` logins unreachable | protocol has `skills.import/export`; Swift unused |
| Pixel buddies | Settings > Home > Look > "Buddy style": Smooth / Pixel, applies to notch, chats and lists | new `AppSettings.buddyStyleName`; `BuddyView(style:)` is now optional and follows the setting; not seen on screen |

Earlier (see `docs/STATE.md`): T-01..T-08F, T-17, T-19F, T-09..T-16 built.

## Not done / next (in order)
1. **Owner hand-test** of the numbered list given at the end of the session, then fix what they see. Then the **UI pass** ("above the benchmark" vs T3 Code and Paradev; use skills `belay-design`, `dusk-feel`, `frontend-design`).
2. T-28 routine pre-check (skip a run when nothing changed) and T-36 job-description history (`crew/`, now free of conflicts).
3. T-21F / T-22F: computer-use UI (summon shortcut + floating chat, visible pointer, take-control button, Esc). Needs the T-20 engine (merged).
4. T-02 Codex live check and T-12 ACP live check: **Codex is not installed on the owner's Mac** (`npm install -g @openai/codex` needs their OK). Codex file-change cards name no file.
5. Swift UI for engine-only features: team pack import/export, routine caps, route reason, Slack row, workflows list, triggers form, skills import.
6. T-11 Tauri shell to parity (retire `apps/mac` after), Windows/Linux CI (T-10) never run.
7. Paradev-style swarm UI: many agents in parallel workspaces, diff review, PR flow already exist in engine+Swift (see `docs/STATE.md`); needs a polish pass and a visual "army" overview.
8. Parked pending owner decisions: phone relay + push (biggest gap vs Paradev and T3 Code), one-click connected-apps/OAuth marketplace (new deps), design mode in the browser pane, guest links, i18n, Apple Developer ID / notarization (owner, B-027), accepting ADR 0042.

## Gotchas learned
- **Agent worktrees were cut from a stale base**, not local `main`, so merges conflicted (CHANGELOG, `run.ts`, `server.ts`, `floor.ts`). Tell every agent: `git merge main` in the worktree first. Conflict-prone files: `CHANGELOG.md`, `docs/decisions/README.md`, `cli/run.ts`, `cli/commands.ts`, `server.ts`, `protocol/*`. ADR numbers collide: next free is 0051.
- **Disk fills up.** Every worktree gets `apps/mac/.build` (~600 MB) and `node_modules`. On 2026-12-14 the disk hit 0 bytes and blocked all tools; about 14 GB of rebuildable build dirs in non-cluster worktrees plus npm/bun/brew caches were deleted. Delete worktree build dirs after merging; do not run many `swift build`s in parallel.
- A fresh worktree needs `bun install` in `core/` or tests fail with missing `@belay/protocol`.
- Screen capture (`screencapture`, computer-use) was never permitted in agent sessions, so almost no UI was ever seen on screen. Ask the owner to grant Screen Recording + Accessibility, or let them look.
- Run the app: `apps/mac/scripts/run.sh` (kills a running Belay; `--build-only` just builds `apps/mac/build/Belay.app`). Demo flags: `--buddies-demo`, `--settings-pane <name>`.
- Merged feature branches (`feat/t2*`, `worktree-agent-*`) and their worktrees can be removed once the owner is happy (not the cluster ones).
