# B-084: Stacked PRs, merge queue and restack
Layer: be+fe   Status: todo   Branch: feat/stacked-prs   Cluster: A   Size: M   User value: 3/5

**Goal:** A chain of workspaces whose branches build on each other shows as a stack; one button restacks children after a parent merges; one button turns on auto-merge or the merge queue.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev v2.0.15 shipped stacked merge, merge queue and restack (https://github.com/paradevai/paradev/releases). T3 lists stack-aware ops in the older gap doc (carried, not re-read).
**Owns (may edit):**
- core/packages/belayd/src/workspaces/{gitflow,pulls,prwatch}.ts
- core/packages/protocol/src/gitflow.ts (new `stack.*` requests)
- apps/mac/Sources/Belay/BaseCamp/{PullsScreen,PullsModels,GitFlowViews}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Stack is inferred from base branches of open PRs: three fixture branches a<-b<-c give one stack of 3 in `stack.list` (unit test with a fake `gh`).
- [ ] `stack.restack` rebases b and c onto the new base after a is merged, always as an approval card; a conflict stops and reports the file, never force-pushes without a card.
- [ ] `pr.automerge` calls `gh pr merge --auto` (or the queue flag) only after an Allow; refused without `gh` with one plain line.
- [ ] The Pulls page shows a stack chip and one verdict per stack (all checks green or not).

## Verify
`cd core/packages/belayd && bun test stack; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Make three stacked branches with open PRs in a scratch repo -> the Pulls page shows one stack of three.
2. Merge the first on GitHub, press Restack -> a card appears; Allow -> children rebase.

## Out of scope
- Stack creation via `gh stack`; cross-fork stacks.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
