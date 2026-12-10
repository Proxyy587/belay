# B-088: One-tap 'Fix failing checks' and 'Address comments'; reply and resolve review threads
Layer: be+fe   Status: built (UNVERIFIED by eye)   Branch: feat/fix-checks-buttons   Cluster: A   Size: S   User value: 4/5

**Goal:** On a PR with red checks or open review threads, one button sends the right prompt to the workspace's agent; threads can be replied to and resolved from Belay.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev ships fix-checks and address-comments buttons and thread resolve (older gap doc, carried). Belay has `workspace.review.send` and PR checks but no one-tap prompts (`pulls.ts`, `ci.ts`).
**Owns (may edit):**
- core/packages/belayd/src/workspaces/{ci,pulls,review}.ts
- core/packages/protocol/src/gitflow.ts
- apps/mac/Sources/Belay/BaseCamp/{PullsScreen,GitFlowViews}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [x] `pr.fixchecks` builds a prompt from failing check names and log tails (log text marked untrusted) and sends it with `agent.send`; test with a fake `gh run view`.
- [x] `pr.thread.reply` and `pr.thread.resolve` call the GraphQL mutations behind an Allow card; refused cleanly without `gh`.

## Verify
`cd core/packages/belayd && bun test ci; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Open a PR with a failing check -> press Fix checks -> the agent receives the failing job's tail.

## Out of scope
- Auto-fix loops without a person.

## Log (filled by the implementing agent)
- 2026-12-10, `feat/cluster-a-git-hosts`. The older two-step CI flow (`workspace.pr.ci.prepare` then `workspace.pr.ci.send`) stays; `pr.fixchecks` is the one-tap path (up to 3 failing GitHub Actions jobs, one prompt, each log scrubbed and vault-redacted, quoted as output).
- New: `workspaces/threads.ts` (`PrThreads`: `gh api graphql` read of review threads, address-comments prompt, reply and resolve). Requests `pr.threads.list`, `pr.threads.address`, `pr.thread.reply`, `pr.thread.resolve`; events `pr.fixchecks.sent`, `pr.threads.result`, `pr.threads.sent`; card kinds `pr.thread.reply`, `pr.thread.resolve`. `GitFlow.proposeGh` is the one shared edit (a gate-preserving card for one gh call). A thread id is re-read from the PR before a card exists, so a made-up id never reaches gh.
- Swift: `PrThreadsViews.swift` (new, BC style), a "Fix failing checks" pill in the existing CI card, DTO mirrors covered by `swiftdrift.test.ts`.
- UNVERIFIED: the GraphQL response shape and mutation names are from GitHub's documented schema, never run against live GitHub; nothing was seen on screen. Threads of non-GitHub hosts are not supported (see B-085).
