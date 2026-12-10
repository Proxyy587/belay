# B-110: Multi-repo projects: one task across several repos
Layer: be+fe   Status: todo   Branch: feat/multi-repo-groups   Cluster: F   Size: L   User value: 3/5

**Goal:** A project can hold several repos; a task creates the same branch in each and the agent sees all folders.
**Blocked by:** B-109
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev's most asked request upstream is multi-repo workspaces (issue #4018 per the older gap doc, carried; cloud-only today); T3 has multi-repo projects and `.code-workspace` import (carried). Belay: one repo per project.
**Owns (may edit):**
- core/packages/belayd/src/workspaces/{service,repoconfig}.ts
- core/packages/protocol/src/workspaces.ts
- apps/mac/Sources/Belay/BaseCamp/{ProjectScreen,NewWorkspaceScreen}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Project config accepts `repos = [...]`; creating a task makes N worktrees with one branch name and returns all paths (fixture with 2 repos).
- [ ] The agent's working directory is a generated parent folder of symlinks; writes outside the real repos are refused as before.
- [ ] Archiving removes every worktree or none (test with one dirty repo).

## Verify
`cd core/packages/belayd && bun test workspaces`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Add two repos to one project, start a task, see two worktrees.

## Out of scope
- Cross-repo PR linking.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
