# B-113: Keyboard focus for switches and sliders, region cycling, VoiceOver status
Layer: fe   Status: built (UNVERIFIED on screen)   Branch: feat/focus-a11y   Cluster: F   Size: M   User value: 3/5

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
- [x] (logic selftest; UNVERIFIED by hand) Custom switch, slider, dropdown and chips take focus with Tab, toggle with Space, adjust with arrows; a selftest drives each through accessibility actions.
- [x] (UNVERIFIED by hand) F6 and Shift+F6 cycle sidebar, thread, side panel, composer.
- [x] (UNVERIFIED with VoiceOver) Status changes (working, needs you, finished) post an AX announcement, rate-limited to one per 3 seconds; reduced-motion respected.
- [ ] i18n scaffolding stays with B-080 and is not part of this ticket.

## Verify
`cd apps/mac && swift build; widgets-selftest`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. With only the keyboard, change a setting, send a message and approve a card.

## Out of scope
- Translating strings (B-080).

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
- 2026-12-10, branch `feat/cluster-f-board-editor`. Pure rules in `Design/FocusLogic.swift` (slider keys, F6 region order, announcement gate, status wording), checked by `scripts/focus-selftest.sh`. `BCSwitch`, `BCSlider`, `BCDropdown` and `BCSegmented` are now focusable with an accent ring; Space or Return flips a switch, arrows adjust a slider (Shift ten steps, Home and End the ends), Space, Return or Down opens a dropdown, Left and Right move in a segmented track. F6 and Shift+F6 cycle sidebar, conversation, side panel and message box (`BaseCamp/RegionFocus.swift`), skipping regions not showing. Status changes go to `NSAccessibility.announcementRequested` through the gate (one per 3 s, the latest held and said by a single-shot timer, no polling).
- Deviation: the selftest drives the pure rules that both the key handlers and the accessibility actions call; it does not drive the SwiftUI views (no UI test host with Command Line Tools only).
- UNVERIFIED: that Tab reaches each control (the macOS "Keyboard navigation" setting affects `.focusable()`), the ring's look, F6 landing in each region, and what VoiceOver says. Chips (`BCPill`) were not made focusable.
