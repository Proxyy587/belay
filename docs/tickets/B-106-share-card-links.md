# B-106: Share card and belay:// deep links
Layer: fe+be   Status: todo   Branch: feat/share-card-links   Cluster: E   Size: M   User value: 3/5

**Goal:** A shareable image of 'my crew this week' with a Get Belay footer, and links that open a thread or prefill a prompt.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Master plan marketing loop item 5 (share card) and `docs/gap/duskbot.md` (carried). T3 Code has `t3code://` prompt and thread links and copy-reference chips (older gap doc, carried).
**Owns (may edit):**
- new apps/mac/Sources/Belay/BaseCamp/ShareCard.swift
- core/packages/belayd/src/runs/ (weekly numbers already exist)
- apps/mac/Sources/Belay/App/ (URL scheme handler)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] The card renders runs, time and cost from `runs.json` for 7 days; contains no prompts, paths or repo names (test asserts the render model has only numbers and buddy names).
- [ ] `belay://thread/<id>` focuses a thread; `belay://prompt?text=` prefills a draft and never sends it (URL parser tests).
- [ ] Copy link and Copy reference are in the thread menu.

## Verify
`cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Open the share card, Save as image; click a belay:// link in Notes.

## Out of scope
- A hosted share page.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
