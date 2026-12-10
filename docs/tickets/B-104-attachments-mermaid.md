# B-104: Attachments gallery, Mermaid diagrams, large paste to file, image crop
Layer: fe   Status: todo   Branch: feat/attachments-mermaid   Cluster: E   Size: M   User value: 3/5

**Goal:** Everything attached or generated in a thread is findable in one gallery; Mermaid code blocks render as diagrams; a huge paste becomes a file.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code: large paste becomes an attachment (32 KiB per older gap doc), file attachments up to 2 GiB added in the 12-10 nightly (https://github.com/pingdotgg/t3code/releases). dusk bot has an attachments gallery and Mermaid (carried). Belay: paste, drop and button attach only.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{PasteLogic,ChatParts,ChatBubble,ComposerKit}.swift
- new AttachmentsGallery.swift, MermaidView.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] A paste over 32 KiB turns into a text file attachment; below it stays inline (PasteLogic table test).
- [ ] A fenced `mermaid` block renders in a sandboxed WKWebView with the library bundled locally (no network); a bad diagram shows the source with one calm error line.
- [ ] The side panel has an Attachments tab listing every image and file of the thread, click to open, with Reveal in Finder.

## Verify
`cd apps/mac && swift build; apps/mac/scripts/paste-selftest.sh (if present, else add one)`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Paste a 100 KB log -> a file chip appears.

## Out of scope
- Video attachments.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
