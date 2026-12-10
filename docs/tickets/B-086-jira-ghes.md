# B-086: Jira Cloud issues and GitHub Enterprise Server
Layer: be+fe   Status: todo   Branch: feat/jira-ghes   Cluster: A   Size: M   User value: 3/5

**Goal:** Jira issues become tasks like Linear and GitHub issues do; GitHub Enterprise Server hosts work with the user's own `gh` login.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code ships Jira Cloud issues (older gap doc, carried) and its 2026-12-10 nightly added GitHub Enterprise Server pull requests (https://github.com/pingdotgg/t3code/releases). Belay lists Jira as 'coming' only (`ConnectApps.swift` line 43).
**Owns (may edit):**
- core/packages/belayd/src/issues/{jira.ts (new),service.ts}
- core/packages/protocol/src/issues.ts
- apps/mac/Sources/Belay/BaseCamp/{IssuesScreen,IssueModels,ConnectApps}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `issues.list` with provider jira returns issues from a fake Jira REST server; text is marked untrusted exactly as Linear text is (ADR 0038).
- [ ] Jira token and site live in Vault; the Connected apps tile for Jira changes from 'coming' to connectable.
- [ ] A `gh` host other than github.com (`GH_HOST`) is detected from the remote and PR calls pass `--hostname` (unit test with fake gh).

## Verify
`cd core/packages/belayd && bun test issues; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Connect Jira with a token -> issues list; start a workspace from one -> its text reaches the agent as untrusted data.

## Out of scope
- Jira write-back (comments, transitions).

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
