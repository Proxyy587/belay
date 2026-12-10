# B-109: Workspace board, bulk actions, pin and groups
Layer: fe+be   Status: todo   Branch: feat/workspace-board   Cluster: F   Size: L   User value: 4/5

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
- [ ] A pure `columnFor(workspace)` maps state to a column; table test covers every state in the protocol enum.
- [ ] `workspace.bulk archive|delete` takes a list, returns a preview (dirty files, unpushed commits per workspace) first, and acts only after Confirm; unpushed work is never deleted on the preview call (test).
- [ ] Pin state and group names persist in belayd, not Swift defaults.

## Verify
`cd core/packages/belayd && bun test workspaces; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Select three workspaces, Archive -> preview lists unpushed work.

## Out of scope
- Kanban drag to change state.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
