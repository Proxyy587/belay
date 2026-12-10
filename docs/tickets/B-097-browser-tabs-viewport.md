# B-097: Browser pane: tabs, viewport presets, zoom, find, history
Layer: fe   Status: todo   Branch: feat/browser-tabs-viewport   Cluster: C   Size: M   User value: 3/5

**Goal:** The pane is a usable preview browser, not a single page.
**Blocked by:** B-094
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code's browser has tabs, profiles, viewport presets, zoom and find (older gap doc, carried); Paradev's pane has tabs, history and DevTools (https://github.com/paradevai/paradev). Belay has one WKWebView and dev-port chips.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{BrowserPanel,BrowserPane}.swift
- new BrowserTabs.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Cmd+T, Cmd+W and Cmd+L work in the pane; tabs persist per workspace across restart (selftest on the pure tab model).
- [ ] Viewport presets (phone, tablet, desktop) resize the page container; zoom 25 to 300 percent; Cmd+F finds in page.
- [ ] A PR's preview deployment URL, when `gh` reports one, shows as a chip.

## Verify
`cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Open two tabs, choose phone width, restart Belay -> tabs return.

## Out of scope
- DevTools, extensions, cookie import.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
