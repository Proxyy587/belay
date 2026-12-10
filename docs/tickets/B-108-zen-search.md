# B-108: Zen mode and message search
Layer: fe+be   Status: todo   Branch: feat/zen-search   Cluster: E   Size: S   User value: 2/5

**Goal:** Hide tool-call noise on demand, and find any past message across threads from the palette.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has Zen mode and palette search over threads, messages and PRs (older gap doc, carried). Belay's palette finds actions, buddies and workspaces only.
**Owns (may edit):**
- apps/mac/Sources/Belay/BaseCamp/{ConversationView,PaletteSources,PaletteModel}.swift
- core/packages/belayd/src/agents/transcript.ts (search)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `transcripts.search(q)` returns thread id, turn and a 120-char snippet from persisted chats; test over a fixture of 3 threads.
- [ ] Palette rows for messages open the thread at that turn.
- [ ] Zen mode (View menu and shortcut) collapses tool and thinking parts to one line; approval cards stay visible.

## Verify
`cd core/packages/belayd && bun test transcript; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Search a phrase said last week -> jump to it.

## Out of scope
- Semantic search.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
