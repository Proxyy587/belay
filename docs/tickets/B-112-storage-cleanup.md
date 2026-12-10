# B-112: Storage cleanup, auto-settle, restore and fast checkout
Layer: be   Status: todo   Branch: feat/storage-cleanup   Cluster: F   Size: M   User value: 3/5

**Goal:** Old worktrees clean themselves up safely, finished work settles on merge, a removed workspace can come back, and new worktrees appear fast on APFS.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has cleanup rules, auto-settle and copy-on-write checkout (older gap doc, carried; the 12-10 nightly added non-blocking worktree deletion and shared-worktree protection, https://github.com/pingdotgg/t3code/releases). Paradev restores deleted or merged workspaces (carried).
**Owns (may edit):**
- core/packages/belayd/src/workspaces/{service,git}.ts
- core/packages/belayd/src/workspaces/prwatch.ts (merge event)
- core/packages/protocol/src/workspaces.ts
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] A rule 'merged and idle 7 days' lists candidates without deleting; `workspace.cleanup` deletes only after Confirm and never a dirty or unpushed worktree (test).
- [ ] A merged PR settles its workspace once; a per-workspace 'never' is respected.
- [ ] `workspace.restore` recreates the worktree at the old branch for an archived workspace whose branch still exists; refuses cleanly otherwise.
- [ ] Where the repo and the managed folder share a volume, checkout uses `cp -c` clonefile; the test asserts a fallback to plain checkout elsewhere.

## Verify
`cd core/packages/belayd && bun test workspaces`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Merge a PR; a week later (simulated clock) the workspace shows as a cleanup candidate.

## Out of scope
- Cleanup of non-Belay worktrees.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
