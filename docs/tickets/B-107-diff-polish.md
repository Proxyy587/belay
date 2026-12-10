# B-107: Diff polish: split and unified, find in diff, commits list, colourblind palette
Layer: fe   Status: done   Branch: feat/diff-polish   Cluster: E   Size: M   User value: 3/5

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
- [x] Pure `splitRows(hunks)` pairs removed and added lines side by side; table test including uneven hunks.
- [x] Cmd+F in the diff highlights matches and jumps with Return; a `diffPalette` setting swaps red/green for blue/orange and contrast stays at 4.5:1 (widgets-selftest).
- [x] `workspace.commits` lists base..HEAD commits and a click shows that commit's diff.

## Verify
`cd core/packages/belayd && bun test turndiffs; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Toggle split on a two-file change; search for a word.

## Out of scope
- Review guides written by an agent.

## Log (filled by the implementing agent)
- Decisions: the commits source is a new `belayd/src/workspaces/commits.ts` (read-only, base name validated, only commits on the branch can be fetched) instead of growing `turndiffs.ts`. Message names are `workspace.commits` and `workspace.commits.diff` (`workspace.commit` is already the commit action). `splitRows` works on the flat line list (hunk headers span both sides) rather than on hunk objects. The palette switches `BC.add`/`BC.remove` app-wide, so check marks and status dots follow it too. Row tint on a changed line is checked at 3:1 for the sign glyph (the code text itself stays ink).
- UNVERIFIED on screen: split layout widths and truncation, Cmd+F focus when the Changes tab and the chat are both visible, scroll-to-match in a long diff (LazyVStack with nested ids), the Commits list against a real branch. Find inside the Commits source only highlights; it does not jump.
