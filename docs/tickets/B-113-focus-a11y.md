# B-113: Keyboard focus for switches and sliders, region cycling, VoiceOver status
Layer: fe   Status: todo   Branch: feat/focus-a11y   Cluster: F   Size: M   User value: 3/5

**Goal:** Everything in Settings and Base camp is reachable and operable from the keyboard, and VoiceOver hears status changes.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has screen-reader announcements and an F6 focus map (older gap doc, carried). Belay: labels and contrast are done (CHANGELOG B-004/B-010) but custom switches and sliders are not keyboard focusable (UNVERIFIED by hand; B-010's acceptance 'Tab reaches everything' is not marked met).
**Owns (may edit):**
- apps/mac/Sources/Belay/Design/ and BaseCamp/BC.swift (custom controls)
- apps/mac/Sources/Belay/Settings/SettingsScreen.swift
- apps/mac/Sources/Belay/BaseCamp/CampView.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Custom switch, slider, dropdown and chips take focus with Tab, toggle with Space, adjust with arrows; a selftest drives each through accessibility actions.
- [ ] F6 and Shift+F6 cycle sidebar, thread, side panel, composer.
- [ ] Status changes (working, needs you, finished) post an AX announcement, rate-limited to one per 3 seconds; reduced-motion respected.
- [ ] i18n scaffolding stays with B-080 and is not part of this ticket.

## Verify
`cd apps/mac && swift build; widgets-selftest`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. With only the keyboard, change a setting, send a message and approve a card.

## Out of scope
- Translating strings (B-080).

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
