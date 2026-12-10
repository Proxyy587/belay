# B-087: Auto-name workspaces from the first prompt; clone and publish repos
Layer: be+fe   Status: todo   Branch: feat/auto-name-clone   Cluster: A   Size: M   User value: 3/5

**Goal:** A new task gets a readable title and branch from its first prompt, and a folder can be cloned from a URL or published as a new repo without leaving Belay.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev names workspaces and branches in the background from the prompt and takes per-project naming instructions; T3 has AI branch names and clone/publish (older gap docs, carried). Belay's `names.ts` only slugs typed titles.
**Owns (may edit):**
- core/packages/belayd/src/workspaces/{names,service}.ts
- core/packages/belayd/src/workspaces/repoconfig.ts (naming instructions key)
- apps/mac/Sources/Belay/BaseCamp/{NewWorkspaceScreen,ProjectScreen}.swift
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] After the first send, a workspace titled 'New task' is renamed from the prompt through the user's own cheap model; the branch is renamed only while nothing is pushed (test: pushed branch keeps its name).
- [ ] Naming instructions in `.belay/config.toml` are in the naming prompt; a naming failure leaves the old title and never blocks the send.
- [ ] `project.clone <url> <dir>` clones in the background with progress; `project.publish` runs `gh repo create` only after an Allow card.

## Verify
`cd core/packages/belayd && bun test names; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Start a task with 'fix the login redirect' -> title and branch update within a few seconds.

## Out of scope
- Choosing the naming model per project.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
