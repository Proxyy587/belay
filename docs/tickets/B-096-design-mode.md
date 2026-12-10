# B-096: Design Mode: pick an element in the pane and send it to the agent
Layer: be+fe   Status: todo   Branch: feat/design-mode   Cluster: C   Size: L   User value: 4/5

**Goal:** Click an element in the preview and the agent gets its selector, DOM snippet, computed styles and a cropped screenshot as a context chip.
**Blocked by:** B-094
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev ships Design Mode (https://paradev.com/); T3 Code has an element picker and annotations (older gap doc, carried). Belay: none.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/BrowserPanel.swift (injected picker script)
- new apps/mac/Sources/Belay/BaseCamp/DesignMode.swift
- core/packages/belayd/src/agents/ (chip into the prompt, untrusted block)
- apps/mac/Sources/Belay/BaseCamp/ComposerKit.swift (chip only)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] The picker script returns {selector, outerHTML capped at 4 KB, 12 computed styles, rect}; tested against a local HTML fixture in a headless WKWebView selftest.
- [ ] The chip appears in the composer, can be removed, and reaches the agent inside an untrusted-data block with the screenshot attached.
- [ ] Pressing Esc leaves the mode; the script is removed from the page.

## Verify
`cd apps/mac && swift build; a new apps/mac/scripts/designmode-selftest.sh`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Open a local page, enable Design Mode, click a button, ask 'make it blue' -> the agent sees that element.

## Out of scope
- React component name lookup (UNVERIFIED how Paradev does it).

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
