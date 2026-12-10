# B-090: Plain-language turn narration and a goal-run card
Layer: be+fe   Status: done (built, UNVERIFIED on screen)   Branch: feat/turn-narration   Cluster: B   Size: M   User value: 4/5

**Goal:** While a long turn runs, one calm line says what the agent is doing in plain words; a long task shows its goal, steps and what is left on a single card.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** dusk bot narrates work in plain language and shows goal runs (read for design only, ADR 0008/0018; see `docs/gap/duskbot.md`, carried). Belay has `tasks/machine.ts` steps and the run inspector but no live narration line.
**Owns (may edit):**
- core/packages/belayd/src/tasks/machine.ts
- core/packages/belayd/src/agents/manager.ts (event summariser)
- new apps/mac/Sources/Belay/BaseCamp/NarrationCard.swift
- core/packages/protocol/src/agents.ts (additive `agent.narration` event)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] A pure `narrate(events)` maps tool events to one sentence each ('reading 3 files', 'running the tests'); table test over recorded events; no model call needed.
- [ ] `agent.narration` is emitted at most once per second and never contains file contents or command output.
- [ ] The goal card shows goal, done steps, current step and a Stop button that calls `agent.stop`; hidden when Plain-language mode is off.

## Verify
`cd core/packages/belayd && bun test narrate; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Send a task that reads files and runs tests -> the line changes as it works.

## Out of scope
- LLM-written summaries.

## Log (filled by the implementing agent)
- 2026-12-10, `feat/cluster-b-agent-ux`. `agents/narrate.ts`: pure `narrate(events)` (table test of 27 cases incl. a leak test: no command, path, output or secret can appear because only a tool category and a count are read) and a `Narrator` (at most one line per second per thread, only when the sentence changed, newest wins, cancelled at turn end) wired into the manager sink as the `narration` AgentEvent. It is built from the same tool titles every engine already produces, so Codex and ACP agents get it too where their titles start with the same verbs; other titles read "working on the next step".
- UI: `NarrationCard.swift` has the one-line `NarrationLine` and the `GoalRunCard` (goal, thin progress bar, "2 of 5 steps done", what it is doing now, Stop). Both sit above the composer in `ConversationView` (one small VStack) and are hidden when the Words switch is on git words (Plain-language mode off). Stop calls `agent.stop` and also `task.stop` for the task shown.
- Deviation: the goal card reads the existing `task.*` data (goal, steps) rather than new belayd fields, so `tasks/machine.ts` is unchanged. A goal sent as an ordinary chat message has no steps and shows only the narration line.
- UNVERIFIED: not seen on screen; sentences for real Claude Code and Codex runs were not checked live, only against recorded-shape events.
- Tests: `bun test narrate`, `apps/mac/scripts/narration-selftest.sh`.
