# B-089: Amp adapter and more catalog agents (Kiro, Pi, Muse Code, fx, Droid)
Layer: be   Status: todo   Branch: feat/amp-adapter   Cluster: B   Size: M   User value: 2/5

**Goal:** Amp chats inside Belay like the other agents, or the Agents page says exactly why it cannot; the other agents T3 and Paradev list are added to the catalog where they speak ACP.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev lists Amp, Droid, Kiro, Pi, Muse Code, fx and more (https://github.com/paradevai/paradev); T3 Code lists Kiro, Pi, Muse Code, fx and any ACP agent (https://github.com/pingdotgg/t3code). Belay detects Amp but marks it no-chat ('no ACP mode', `more-agents.test.ts`). Whether `amp` has a streaming or ACP mode is UNVERIFIED: spike first.
**Owns (may edit):**
- core/packages/belayd/src/engines/catalog.ts
- core/packages/belayd/src/agents/{acp,process}.ts
- docs/spikes/engine-flags.md
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] A spike note records `amp --help` output and one real non-interactive run (needs the user's own Amp install and login).
- [ ] If a stream or ACP mode exists, `agent.send` to engine `amp` returns events and permission requests become cards (fake-process test of the parser).
- [ ] If not, the catalog `noChat` reason is updated with the exact finding, and terminal launch plus session-bus detection stay.
- [ ] Each added agent has a catalog entry with detect command, ACP start arguments or a `noChat` reason, and a `more-agents.test.ts` row; whether each speaks ACP is UNVERIFIED until its CLI is installed.

## Verify
`cd core/packages/belayd && bun test more-agents`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Install Amp, sign in, ask it a question in a workspace.

## Out of scope
- Amp's cloud features.

## Log (filled by the implementing agent)
- decisions / deviations / discovered tickets
