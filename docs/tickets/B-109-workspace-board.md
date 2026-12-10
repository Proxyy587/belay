# B-109: Workspace board, bulk actions, pin and groups
Layer: fe+be   Status: built (UNVERIFIED on screen)   Branch: feat/workspace-board   Cluster: F   Size: L   User value: 4/5

**Goal:** See every workspace as columns (Idle, Working, Needs you, Needs review, Merged), select many and archive or delete with a preview of unsaved work.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev has board and list views, pin, drag groups and bulk move or delete with a dirty-work preview (https://github.com/paradevai/paradev; detail from the older gap doc, carried). T3 has Pinned/Active/Settled/Snoozed sections (carried). Belay lists workspaces in the sidebar and Agents page only.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{CampSidebar,Workspaces,CampView}.swift
- new WorkspaceBoard.swift
- core/packages/belayd/src/workspaces/service.ts (`workspace.bulk`, `workspace.pin`)
- core/packages/protocol/src/workspaces.ts
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [x] A pure `columnFor(workspace)` maps state to a column; table test covers every state in the protocol enum.
- [x] `workspace.bulk archive|delete` takes a list, returns a preview (dirty files, unpushed commits per workspace) first, and acts only after Confirm; unpushed work is never deleted on the preview call (test).
- [x] Pin state and group names persist in belayd, not Swift defaults.

## Verify
`cd core/packages/belayd && bun test workspaces; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Select three workspaces, Archive -> preview lists unpushed work.

## Out of scope
- Kanban drag to change state.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
- 2026-12-10, branch `feat/cluster-f-board-editor`. New protocol file `core/packages/protocol/src/board.ts` (instead of editing `workspaces.ts`, to keep clear of clusters A and D): `workspace.board.get`, `workspace.pin`, `workspace.group`, `workspace.bulk` (no `token` = preview, changes nothing; with the preview's `token` = act), events `workspace.board.result`, `workspace.bulk.preview`, `workspace.bulk.result`. belayd: `workspaces/board.ts` (pins and groups in `board.json`, 0600, atomic write; tokens are single use, expire after 5 minutes and are bound to the action and the exact id list) and one additive method `Workspaces.forget`. 9 tests in `board.test.ts` (real git), 1 over the socket in `board-server.test.ts`, Swift mirror in `swiftdrift.test.ts`.
- Bulk semantics, decided here: both actions remove the worktree without force. A worktree with uncommitted files is skipped with a reason (preview marks it, confirm re-checks). Archive keeps the record and branch. Delete also drops the record and deletes the branch only when `git branch -d` accepts it, so a branch with commits no remote has is always kept. A Local workspace is only hidden; its folder and branch are never touched. Unpushed commits are shown in the preview but are not lost by either action.
- Swift: `BoardLogic.swift` (pure, `scripts/board-selftest.sh`: `columnFor` table over all six `BuddyRunState` values plus merged PR, ordering, selection, preview words), `WorkspaceBoard.swift` (columns, cards, selection bar, group menu, preview sheet with waiting, refused, preview and result states), a Board button in the sidebar's Projects header, pinned workspaces lead the sidebar list.
- Deviation: "state in the protocol enum" has no workspace-state enum; columns derive from the buddy's run state, the PR state and the changes, all already in the shell. A card's column needs the PR status, which belayd only sends for workspaces whose pane watches it, so a merged card may show under its run-state column until its PR was looked at (UNVERIFIED how often).
- UNVERIFIED: none of the board UI was seen on screen; the Group menu, selection bar and sheet layouts are compiled only.
