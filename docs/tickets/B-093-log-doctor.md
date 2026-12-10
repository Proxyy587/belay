# B-093: Log doctor: health scan and a redacted diagnostics bundle
Layer: be+fe   Status: todo   Branch: feat/log-doctor   Cluster: B   Size: S   User value: 3/5

**Goal:** One button checks the things that usually break (belayd reachable, hooks installed, CLIs found, ports, disk, permissions) and saves a redacted bundle for a bug report.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 ships `t3 doctor`, trace export and a diagnostics UI (older gap doc, carried); Paradev has a `doctor` skill (https://github.com/paradevai/paradev). Belay has the run inspector but no health scan.
**Owns (may edit):**
- new core/packages/belayd/src/diagnostics/{doctor.ts,bundle.ts}
- core/packages/protocol/src/ (additive `doctor.*`)
- apps/mac/Sources/Belay/Settings/DataPage.swift
- core/packages/belayd/src/cli/run.ts (`belay doctor`)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `doctor.run` returns a list of checks each pass/warn/fail with one fix line; fixture test with a missing CLI and a stale socket.
- [ ] The bundle zip contains logs and check results with home paths, tokens and any `sk-`/`ghp_` pattern redacted; a test greps the zip for planted secrets and finds none.
- [ ] Nothing is uploaded; the bundle is saved where the user chooses.

## Verify
`cd core/packages/belayd && bun test doctor`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Break the hook install on purpose -> doctor names it and the fix.

## Out of scope
- Remote upload of bundles.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
