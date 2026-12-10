# B-085: Git hosts: GitLab, Bitbucket, Forgejo/Gitea, Azure DevOps
Layer: be   Status: todo   Branch: feat/git-hosts   Cluster: A   Size: L   User value: 4/5

**Goal:** Projects whose remote is not GitHub get PR list, create, checks and merge through a small `GitHost` interface.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code lists GitHub, GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps (https://github.com/pingdotgg/t3code and the older gap doc, carried). Paradev is GitHub-first (carried). T3 is MIT: check `refs.lock` and vendor through `scripts/vendor.sh` only if the licence and file fit; otherwise write our own clients (UNVERIFIED which T3 package).
**Owns (may edit):**
- new core/packages/belayd/src/hosts/{host.ts,gitlab.ts,bitbucket.ts,forgejo.ts,azure.ts}
- core/packages/belayd/src/workspaces/{gitflow,pulls}.ts (call the interface, not `gh`)
- core/packages/protocol/src/gitflow.ts (host field)
- Settings, Accounts page for tokens (stored in Vault, 0600)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `detectHost(remoteUrl)` returns the right host for https and ssh remotes of all five (table test).
- [ ] Each client lists PRs, creates one and reads checks against a local fake HTTP server in tests; no network in CI.
- [ ] Tokens are read from Vault only, never logged, never in a protocol result (grep test over captured output).
- [ ] A host without a token says what to add; nothing falls back to `gh` on a non-GitHub remote.

## Verify
`cd core/packages/belayd && bun test hosts`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Add a project with a GitLab remote and a token -> Pulls lists its merge requests.

## Out of scope
- Issues for these hosts; self-signed TLS options.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
