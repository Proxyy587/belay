# B-091: Side chats, /goal pass-through and a chore model
Layer: be+fe   Status: todo   Branch: feat/side-chats   Cluster: B   Size: M   User value: 3/5

**Goal:** Ask a quick question about the current thread without polluting it; set a persistent goal; titles and commit text can use a cheaper model.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has `/side` and `/btw` throwaway child threads, `/goal`, and a separate text-generation model for chores (older gap doc, carried; https://github.com/pingdotgg/t3code). Belay has none of the three.
**Owns (may edit):**
- core/packages/belayd/src/agents/{manager,fork}.ts
- core/packages/belayd/src/router/ (chore model slot)
- core/packages/protocol/src/agents.ts
- apps/mac/Sources/Belay/BaseCamp/{ComposerKit,ConversationView}.swift (slash menu entries only)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `/side <q>` forks a read-only child session with the last N turns as briefing (reuse `agent.fork`), answers, and offers 'bring back' that pastes the answer into the parent draft; the parent history is unchanged (test).
- [ ] `/goal <text>` is forwarded only for engines that list a goal command in `agent.commands`; others say so.
- [ ] Router has a `chore` slot used for titles and commit text; unset means the current model.

## Verify
`cd core/packages/belayd && bun test fork; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. In a thread type /side what does this function return -> a child answers; the thread stays clean.

## Out of scope
- Multi-turn side threads kept forever.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
