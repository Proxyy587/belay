# B-103: SSH hosts: run a workspace on another machine
Layer: be+fe   Status: todo   Branch: feat/ssh-hosts   Cluster: D   Size: L   User value: 4/5

**Goal:** Add a Linux box or a Mac mini over SSH and run a workspace's agent and terminal there, with reconnect.
**Blocked by:** B-099
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has desktop SSH hosts with fast reconnect (https://github.com/pingdotgg/t3code/releases, 2026-12-09 nightly) and `packages/ssh` (MIT; reuse is UNVERIFIED, check `refs.lock`). Paradev has hosts added by SSH (older gap doc, carried). Belay's headless belayd exists (ADR 0041) but nothing starts it remotely.
**Owns (may edit):**
- new core/packages/belayd/src/hosts-ssh/
- core/packages/belayd/src/workspaces/service.ts (host field only)
- core/packages/belayd/src/tools/ptyd.ts
- apps/mac/Sources/Belay/Settings/ (Hosts page)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Host entries come from `~/.ssh/config` names or `user@host`; Belay shells out to the system `ssh` (no key handling, ADR 0004 spirit).
- [ ] A fake `ssh` shim in tests proves: connect, start `belayd --headless` over a tunnelled socket, list workspaces, answer a card, survive a dropped connection with a visible 'reconnecting' state.
- [ ] Nothing runs on the host until the user approves the first command card.

## Verify
`cd core/packages/belayd && bun test hosts-ssh`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. With Remote Login on, add `localhost` as a host and run a workspace there.

## Out of scope
- Windows hosts, port forwarding UI.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
