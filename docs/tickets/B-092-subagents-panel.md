# B-092: Subagents side panel and provider switch with portable context
Layer: be+fe   Status: todo   Branch: feat/subagents-panel   Cluster: B   Size: M   User value: 4/5

**Goal:** A persistent panel lists the agent's subagents with state and their questions; a thread can switch agent mid-way carrying a bounded summary.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code's 2026-12-09 nightly added a persistent Subagents side panel and 12-10 added subagent question answers (https://github.com/pingdotgg/t3code/releases); T3 and Paradev both do model or agent switching with a bounded history handoff (older gap docs, carried). Belay shows sub-agent names on the Agents page only and the fork briefing is per turn.
**Owns (may edit):**
- core/packages/belayd/src/agents/{manager,fork,claude}.ts
- core/packages/belayd/src/sessions/
- core/packages/protocol/src/agents.ts
- new apps/mac/Sources/Belay/BaseCamp/SubagentsPanel.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Claude `Task` tool events become `agent.subagent` records (id, name, state, last line) in the thread store; replay after restart keeps them (test).
- [ ] A subagent's permission request shows as a card in the parent thread, labelled with the subagent's name.
- [ ] `agent.switch` starts a new session on another engine with a summary capped at 16k tokens as untrusted history; the old session stays readable.

## Verify
`cd core/packages/belayd && bun test subagent; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Ask Claude to use two subagents -> panel lists both with live state.

## Out of scope
- Cross-host thread links.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
