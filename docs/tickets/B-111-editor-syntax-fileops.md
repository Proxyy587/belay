# B-111: Editor: syntax colours, file operations, git marks, previews
Layer: fe+be   Status: todo   Branch: feat/editor-syntax-fileops   Cluster: F   Size: M   User value: 3/5

**Goal:** The light editor gets colour, create/rename/move/delete files, git status marks in the tree, and image and Markdown preview.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev's explorer has git decorations and create/rename/move and a CodeMirror editor (https://github.com/paradevai/paradev; detail carried). T3 has a file browser with HTML/PDF viewers (carried). Belay's Files tab (B-078) has list, find, search, read and write only (`files.ts` protocol).
**Owns (may edit):**
- core/packages/belayd/src/files/{files,handler}.ts
- core/packages/protocol/src/files.ts
- apps/mac/Sources/Belay/BaseCamp/{FilesPanel,FilesStore}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `files.create|rename|delete` obey the same path check as `files.write` (traversal and symlink-out tests); delete moves to Trash and asks a card for more than 5 files.
- [ ] `files.status` returns git state per path; the tree shows a mark for modified and untracked.
- [ ] Syntax colours for at least TypeScript, Swift, Python, JSON, Markdown from a bundled tokenizer; files over 1 MB stay plain.

## Verify
`cd core/packages/belayd && bun test files; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Rename a file in the tree, see the git mark change.

## Out of scope
- LSP, multi-cursor.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
