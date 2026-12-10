# B-098: SnapShots: capture a window and its text into the composer with a global shortcut
Layer: fe   Status: todo   Branch: feat/snapshots   Cluster: C   Size: M   User value: 4/5

**Goal:** Press a shortcut anywhere, pick a window, and its screenshot plus accessibility text land in the draft.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code ships SnapShots (https://github.com/pingdotgg/t3code/releases, the 12-09 nightly fixes saving after a draft's first message; behaviour from the older gap doc, carried). Belay has screenshot capture only inside the Mac-tools lease; this suits a native app.
**Owns (may edit):**
- apps/mac/Sources/Belay/MacBridge/ (capture + accessibility text)
- apps/mac/Sources/Belay/BaseCamp/{PasteLogic,ComposerKit}.swift
- apps/mac/Sources/Belay/Settings/ (shortcut id)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] The shortcut is a registered `ShortcutID` and appears in the Keyboard page; it is off until the user turns it on.
- [ ] The capture adds an image attachment and a text attachment (AX tree text capped at 20 KB); with Screen Recording denied it shows one calm line and a link to System Settings, never a crash.
- [ ] Pure logic (cap, skip fields marked secure) has a selftest.

## Verify
`cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Press the shortcut over Safari -> pick the window -> the draft has the image and text.

## Out of scope
- Video recording.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
