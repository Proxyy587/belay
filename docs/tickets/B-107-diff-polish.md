# B-107: Diff polish: split and unified, find in diff, commits list, colourblind palette
Layer: fe   Status: todo   Branch: feat/diff-polish   Cluster: E   Size: M   User value: 3/5

**Goal:** The review surface matches what T3 Code offers: split or unified, search inside the diff, a branch's commit list.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code's diff pane has four sources, split/unified, find in diff and a colourblind palette (older gap doc, carried; faster diff refreshes in the 12-10 nightly, https://github.com/pingdotgg/t3code/releases). Belay's `TurnChangesViews` shows unified turn diffs and no split view.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{DiffLogic,TurnChangesViews,TurnDiffModels}.swift
- core/packages/belayd/src/workspaces/turndiffs.ts (commits source)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Pure `splitRows(hunks)` pairs removed and added lines side by side; table test including uneven hunks.
- [ ] Cmd+F in the diff highlights matches and jumps with Return; a `diffPalette` setting swaps red/green for blue/orange and contrast stays at 4.5:1 (widgets-selftest).
- [ ] `workspace.commits` lists base..HEAD commits and a click shows that commit's diff.

## Verify
`cd core/packages/belayd && bun test turndiffs; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Toggle split on a two-file change; search for a word.

## Out of scope
- Review guides written by an agent.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
