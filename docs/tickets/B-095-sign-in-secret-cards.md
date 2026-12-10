# B-095: Sign-in and secret request cards; 1Password references
Layer: be+fe   Status: built, UNVERIFIED by eye (see log)   Branch: feat/sign-in-secret-cards   Cluster: C   Size: M   User value: 4/5

**Goal:** When an agent hits a login or needs a secret it asks with a card; the user signs in or picks a Vault item and the agent never sees the value.
**Blocked by:** B-094
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has an in-thread secret card and `op://` 1Password references (older gap doc, carried); Paradev added a sign-in modal for signed-out chat agents in v2.0.15 (https://github.com/paradevai/paradev/releases). Belay has Vault (B-064) but no request card and no 1Password.
**Owns (may edit):**
- core/packages/belayd/src/vault/
- core/packages/belayd/src/tools/{vault,toolkit}.ts
- core/packages/protocol/src/ (additive `secret.request`)
- apps/mac/Sources/Belay/BaseCamp/ChatParts.swift (new card view in a new file)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [x] Tool `request_secret(name, why)` raises a card; the answer is stored in Vault, and the tool result is only 'stored as NAME' (test: value never in any protocol message or transcript).
- [x] A Vault item may hold an `op://vault/item/field` reference resolved by the user's `op` CLI at use time; with no `op`, the item says so.
- [x] 'Sign in yourself' card opens the pane at the URL and continues after the user clicks Done.

## Verify
`cd core/packages/belayd && bun test vault; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Ask an agent to log in to a test site -> card -> fill in the pane -> agent continues without the password in its log.

## Out of scope
- Password manager import.

## Log (filled by the implementing agent)
- Decisions: the card is the user's action, so these tools raise no separate Allow card; a timeout or Stop only gives up, never approves. The pane is switched to user control while a sign-in card waits and handed back after. A plain secret has an empty site; `vault_fill` refuses it. `VaultEntry` gained `reference: boolean` (Swift mirror and drift test updated). `vault_fill` fills the Chromium window, not the pane (a value would have to travel as a pane command); for the pane the answer is `request_signin`. How an agent *uses* a stored plain secret (for example as an environment variable for a command it runs) is not built: discovered follow-up.
- Not seen: both cards on screen, the Settings row for a reference, Touch ID unlock through `op`.
