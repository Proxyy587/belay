# B-085: Git hosts: GitLab, Bitbucket, Forgejo/Gitea, Azure DevOps
Layer: be   Status: built (UNVERIFIED live and by eye)   Branch: feat/git-hosts   Cluster: A   Size: L   User value: 4/5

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
- [x] `detectHost(remoteUrl)` returns the right host for https and ssh remotes of all five (table test).
- [x] Each client lists PRs, creates one and reads checks against a local fake HTTP server in tests; no network in CI.
- [x] Tokens are read from Vault only, never logged, never in a protocol result (grep test over captured output).
- [x] A host without a token says what to add; nothing falls back to `gh` on a non-GitHub remote.

## Verify
`cd core/packages/belayd && bun test hosts`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Add a project with a GitLab remote and a token -> Pulls lists its merge requests.

## Out of scope
- Issues for these hosts; self-signed TLS options.

## Log (filled by the implementing agent)
- 2026-12-10, `feat/cluster-a-git-hosts`. Own clients, nothing vendored (no T3 code copied, so no `refs.lock` or `THIRD_PARTY_NOTICES.md` change).
- Deviation: all four clients and `detectHost` live in `hosts/host.ts` (one file, ~330 lines) instead of five files; the glue is `hosts/flow.ts`. Tokens use the same private 0600 file pattern as the Linear key (`git-host-tokens.json`), not a separate Vault module, because the repo has no other Vault API for this.
- How it plugs in: `GitFlow` (options `hosts`) asks `HostFlow` first for `prStatus` and `propose`; it answers null unless the remote is one of the four, so GitHub still goes through `gh` unchanged. Create and merge are `exec` cards: the host call runs only from Allow. `Pulls.list` also lists host projects (rows carry `host`). Push stays plain git. A saved token also teaches belayd that hostname (so a self-hosted Forgejo or GitLab on its own domain works once its token is saved).
- Limits, on purpose: closing a pull request, opening one into a review workspace, fix-checks and review threads are GitHub only for now (refused with one plain line or hidden). Rows from hosts are all marked `mine` (no author filter yet) and have no per-row checks in the list (checks are read per workspace). Bitbucket merge strategy `fast_forward` for rebase is a guess. Issues for these hosts are out of scope, as written.
- UNVERIFIED: every URL, header and JSON shape (GitLab `PRIVATE-TOKEN` and `detailed_merge_status`, Bitbucket Bearer and `/statuses`, Forgejo `token` header and `/commits/{sha}/status`, Azure Basic PAT and `lastMergeSourceCommit`) is from memory of each host docs and was only run against local fakes. Never run against a real server or seen on screen.
