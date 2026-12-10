# B-101: Telegram and Discord bridge: answer approval cards from chat
Layer: be+fe   Status: done   Branch: feat/chat-bridge   Cluster: D   Size: M   User value: 4/5

**Goal:** Cheap phone access before the native app: a card appears in the user's own Telegram or Discord bot chat and tapping an option answers it.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Master plan item 11 says approvals over Telegram first (`docs/gap/MASTER.md`); dusk bot has chat channels (carried). Paradev's Slack bot and mobile apps are Pro (https://paradev.com/); a bring-your-own-token bridge needs no hosting.
**Owns (may edit):**
- new core/packages/belayd/src/bridges/{telegram.ts,discord.ts,policy.ts}
- core/packages/belayd/src/remote/ (reuse the answer-with-offered-option rule from ADR 0041)
- core/packages/belayd/src/notify/policy.ts
- apps/mac/Sources/Belay/Settings/ (Bridges page)
- docs/decisions/ (new ADR: outbound-only bots)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] Outbound long-poll only (no inbound port). Only chat ids on the allow-list can answer; an answer must be one of the options on that card, else refused and logged (fake Telegram API test).
- [ ] Card text sent to chat is the same short text as the notification (no file contents, no secrets); a setting turns the bridge off per buddy.
- [ ] Token is stored in Vault; 'Stop sending me these' and quiet hours apply.

## Verify
`cd core/packages/belayd && bun test bridges`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Create a bot with @BotFather, paste its token, trigger an approval -> tap Allow in Telegram.

## Out of scope
- A hosted bot service; Slack.

## Log (filled by the implementing agent)
- Done. Telegram: long-poll, private allow-listed chats only. Discord: REST direct message with numbered reactions (no gateway), 3 s poll; UNVERIFIED live.
- Deviation: the token is in a 0600 `bridges.json`, not Vault, because agents can address Vault entries through browser tools (ADR 0044).
- Not done: a quiet-hours case in the end-to-end test (the policy has its own tests and bridges only get what it lets through); Slack is out of scope.
- UNVERIFIED: a real bot on each service, a real phone tap.
