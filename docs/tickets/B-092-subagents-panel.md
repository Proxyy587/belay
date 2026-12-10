# B-092: Subagents side panel and provider switch with portable context
Layer: be+fe   Status: done (built, UNVERIFIED live)   Branch: feat/subagents-panel   Cluster: B   Size: M   User value: 4/5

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
- 2026-12-10, `feat/cluster-b-agent-ux`. Belayd: `agents/subagents.ts` (store persisted to `subagents.json`; on replay a row that was running reads stopped), a `subagent` AgentEvent, and `agent.subagents` and `agent.switch` requests. The Claude adapter turns `Task`/`Agent` tool calls into rows, keeps a sub-agent's inner tool use as its one latest line (never in the main answer) and labels a sub-agent's permission card with its name.
- Switch: same thread and folder, a fresh session on the other engine. The words stay on screen; the old session's words are saved under its id, so it can be reopened from the session list. The summary is at most 16,000 characters (stricter than 16k tokens), newest turns first, headed as untrusted history (ADR 0011). Refused while a turn runs, to the agent already in use, or to one that cannot chat.
- UI: a SUBAGENTS section at the top of the Activity tab (`SubagentsPanel.swift`, hidden when empty), "Continue this thread with" rows in the model panel, and a dismissable note after a switch. A card waiting on a sub-agent is answered in the chat as before.
- UNVERIFIED live: where Claude Code puts the parent id on a sub-agent's `can_use_tool` request (both `request.parent_tool_use_id` and the top level are read); that sub-agent inner messages arrive with `parent_tool_use_id` as the existing handler assumes; the panel and the switch were compiled and unit-tested, never seen on screen. The panel is a section of the Activity tab, not a separate always-open side panel.
- Tests: `bun test subagents`, `swiftdrift.test.ts`, `apps/mac/scripts/subagents-selftest.sh`.
