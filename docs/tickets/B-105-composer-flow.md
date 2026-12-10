# B-105: Composer flow: send and go next, stash, recall, mention threads and PRs, cite a reply
Layer: fe   Status: todo   Branch: feat/composer-flow   Cluster: E   Size: M   User value: 3/5

**Goal:** Faster keyboard flow in the message box.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code: background send with next draft, prompt stash and recall, `@` threads and `#` PRs, cite a passage into the composer (older gap doc, carried; stashed drafts keeping thread mentions in the 12-10 nightly, https://github.com/pingdotgg/t3code/releases). Belay's `@` is files only.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{ComposerKit,MessageQueue,PaletteSources}.swift
- core/packages/belayd/src/agents/manager.ts (`agent.files` neighbour: `agent.mentions`)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Cmd+Enter sends and opens a fresh draft in the next needs-you workspace (pure ordering function tested).
- [ ] Up-arrow on an empty box recalls the last sent prompt; Cmd+S stashes the draft and a stash list restores it.
- [ ] `@` also completes workspaces and models; `#` completes PRs from `pulls.list`; selecting text in a reply and pressing Cmd+Shift+C quotes it.

## Verify
`cd apps/mac && swift build; selftests under apps/mac/scripts`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Stash a draft, restart, restore it.

## Out of scope
- Rich-text editor rewrite.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
