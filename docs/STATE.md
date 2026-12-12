# STATE: Belay
Updated 2026-12-12. Branch: `main`. Plan: `docs/tickets.md`. Goal: ship v0.1 on Tue 2026-12-22, then fix and add what users ask for. Competitors: T3 Code, Paradev, dusk bot.

## Loop (every ticket)
1. Plan mode: files + tests, owner approves. 2. Tests first, build until green. 3. Owner checks by hand (exact steps given). 4. Commit, update this file, explain-back quiz, one question at a time.
Before any commit: `.claude/skills/belay/scripts/verify-repo.sh`; `cd core/packages/belayd && bun test`; `cd apps/mac && swift build` (0 warnings).

## Current ticket
**T-01** DONE on `feat/t01-t02-drivers` (2026-12-12). Failed turns now carry `errorKind` (login | usage-limit | not-started | other) from one classifier, `agents/errors.ts`; `contract.test.ts` runs the same scenarios on the Claude, Codex, ACP and API-key drivers. Verified by Claude against the real `claude`: e2e live smoke 24/24; quit, restart, same session id and memory kept; empty config folder gives `errorKind: login`. NOT yet seen on screen: that the chat UI shows a clear message for each `errorKind` (the Swift side decodes it but does not use it yet). Next: explain-back quiz.
**T-02** Codex: contract tests pass on recorded frames; Codex is not installed on the dev Mac, so live check pending.
**Next idea (owner to approve):** read the official ACP registry (47 agents, `cdn.agentclientprotocol.com/registry/v1/latest/registry.json`) for all harnesses instead of hand-written presets.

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
