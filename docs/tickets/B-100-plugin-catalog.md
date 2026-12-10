# B-100: Plugin catalog: search, versions, updates
Layer: be+fe   Status: todo   Branch: feat/plugin-catalog   Cluster: D   Size: M   User value: 3/5

**Goal:** Browse a catalog of skills and plugins, see which have updates, and update through the same diff-first flow.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev has a plugin marketplace with tags as versions (https://github.com/paradevai/paradev; 15 first-party plugins per the older gap doc, carried). Belay installs from a typed source only (`plugin.preview` takes `source`).
**Owns (may edit):**
- core/packages/belayd/src/plugins/service.ts
- core/packages/protocol/src/plugins.ts (additive `plugin.catalog`, `plugin.updates`)
- apps/mac/Sources/Belay/Settings/ (Plugins page)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `plugin.catalog` reads one or more user-added catalog JSON files (local path or https raw URL) and supports text search (test with a fixture).
- [ ] `plugin.updates` compares the installed revision to the catalog's and lists changes; updating shows the existing diff and needs the same confirm of that exact plan (ADR 0040).
- [ ] No catalog is fetched until the user adds one; no telemetry.

## Verify
`cd core/packages/belayd && bun test plugins; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Add a catalog file, search 'review', install one, bump its version, see Update.

## Out of scope
- A hosted marketplace we run.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
