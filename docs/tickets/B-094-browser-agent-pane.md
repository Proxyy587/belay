# B-094: Agent drives the in-app browser pane, with a Take control banner
Layer: be+fe   Status: built, UNVERIFIED by eye (see log)   Branch: feat/browser-agent-pane   Cluster: C   Size: M   User value: 5/5

**Goal:** The agent's browser tools act in the pane the user can see, and one click takes the mouse and keyboard back without stopping the run.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** T3 Code has agent browser access with Take control and a floating preview (older gap doc, carried); Paradev's pane is drivable by agents (`paradev:browser` skill, https://github.com/paradevai/paradev). Belay's tools drive the user's own Chromium over CDP and the pane (`BrowserPanel.swift`) is a plain WKWebView.
**Owns (may edit):**
- core/packages/belayd/src/tools/{browser,toolkit}.ts
- core/packages/protocol/src/ (new `browser.ts`: pane commands)
- apps/mac/Sources/Belay/BaseCamp/{BrowserPanel,BrowserPane}.swift
- apps/mac/Sources/Belay/MacBridge/ (pane bridge)
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [x] `browser.navigate|click|type|read|screenshot` with `target: pane` reaches the WKWebView through a Swift bridge; a scripted-bridge test proves each command round-trips.
- [x] While an agent acts, the pane shows an 'Agent is driving' banner with Take control; after a click the agent's next action returns 'user has control' and waits (test).
- [x] Typing into a password field is refused for the agent and routed to the sign-in card (see sign-in-secret-cards); page text returned to the agent is marked untrusted (ADR 0011).

## Verify
`cd core/packages/belayd && bun test browser; cd apps/mac && swift build`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Ask the agent to open localhost:3000 and click Sign up -> it happens in the pane; click Take control -> it stops acting.

## Out of scope
- Controlling the user's default browser.

## Log (filled by the implementing agent)
- Decisions: pane commands are pushed to the app and answered with `pane.result` (no shared state in Swift); the pane is the default target only for a thread that is a workspace and while an app is connected, otherwise the Chromium window as before. `browser_eval` and `browser_console` stay Chromium-only (the pane has no CDP). The agent's click is `el.click()` plus pointer events from JS, so it is an untrusted-event click: sites that check `isTrusted` are UNVERIFIED. `vault_fill` still fills the Chromium window only; filling into the pane is left to B-095's sign-in card (values must not travel as pane commands).
- Not seen: the banner, the Take control press, the Browser tab reveal on an agent command, a real dev server in the pane.
