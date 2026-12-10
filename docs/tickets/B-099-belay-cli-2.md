# B-099: `belay` CLI 2: terminals, ports, scripts, replies, completion, launchd service
Layer: be   Status: done   Branch: feat/belay-cli-2   Cluster: D   Size: M   User value: 4/5

**Goal:** An outside agent or script can do what the app does most: read a reply, drive a terminal, list ports, run a script, and tab-complete it all.
**Blocked by:** none
**Read first:** `docs/gap/AUDIT-2.md` (row for this feature); `docs/STATE.md`; ADR 0001, 0005 and 0011 for anything that touches approvals or untrusted text.
**Source of the claim:** Paradev's CLI has about 25 command groups plus `--json`, `schema` and `completion` (https://github.com/paradevai/paradev; counts from the older gap doc). Belay's has 7 commands (`docs/cli.md`) and no completion.
**Owns (may edit):**
- core/packages/belayd/src/cli/{run,service,mcp}.ts
- core/packages/protocol/src/cli.ts
- docs/cli.md
**Do not touch:** files owned by other clusters (see the cluster map in `docs/gap/AUDIT-2.md` section 5); for a shared hotspot add a new file and keep the edit in the shared one to a few lines.
**Public interface:** additive protocol messages only; regenerate Swift types, never hand-edit them (golden rule 2).

## Acceptance criteria
- [ ] `belay terminals list|read|send`, `belay ports` and `belay scripts run <ws> <name>`: mutating ones raise a card as `send` does (tests in `cli.test.ts`).
- [ ] `belay replies <ws> [--last n]` prints the agent's last reply text; documented as the one command that prints agent text.
- [ ] `belay completion zsh|bash|fish` prints a script; `belay schema` prints JSON of every command; a test runs `zsh -n` on the zsh output.
- [ ] `belay service install|uninstall|status` writes a launchd user agent for `belayd --headless` (off unless the user runs it; plist shown first, removal deletes only the file Belay wrote; test with a temp LaunchAgents dir).
- [ ] Exit codes in `docs/cli.md` unchanged.

## Verify
`cd core/packages/belayd && bun test cli`; then `.claude/skills/belay/scripts/verify-repo.sh`

## Manual test (user runs)
1. Source the zsh completion and press Tab after `belay ` -> commands appear.

## Out of scope
- Hosts and plugin commands.

## Log (filled by the implementing agent)
- Done in full. The launchd code is in `cli/launchd.ts` (not `service.ts`, which is CliService). `scripts run` takes setup, run or teardown.
- Deviation: `belay` falls back to the headless socket when the app socket is absent; `service` and typing/script commands are not offered over MCP (ADR 0043).
- UNVERIFIED: real `launchctl bootstrap`, Tab in an interactive zsh, compiled binary locating `belayd` beside itself.
