# B-102: Settings export, import and sync folder
Layer: be+fe   Status: todo   Branch: feat/settings-export   Cluster: D   Size: S   User value: 2/5

**Goal:** Move Belay's settings (not secrets, not transcripts) to another Mac as one file, or keep them in a synced folder.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev has settings get/set and about 25 settings pages (https://github.com/paradevai/paradev); T3 has `keybindings.json` and managed policy (older gap doc, carried). Belay has encrypted backup (B-065) but no light settings-only export.
**Owns (may edit):**
- core/packages/belayd/src/backup/
- apps/mac/Sources/Belay/Settings/{DataPage,AppSettings}.swift
- core/packages/protocol/src/data.ts
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `settings.export` writes a versioned JSON with shortcuts, themes, notification policy, widgets, project defaults; a secrets scan test finds none.
- [ ] `settings.import` shows a diff and applies only after Confirm; unknown versions are refused.

## Verify
`cd core/packages/belayd && bun test data; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Export, change a shortcut, import -> the diff shows it.

## Out of scope
- Cloud sync (paid, later).

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
