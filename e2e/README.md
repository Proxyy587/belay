# e2e: verified continuation (A6)

Live tests: a real Claude Code and Codex session in a temp repo triggers an approval, Belay answers allow /
deny-with-message, and the test asserts the agent continued as instructed. Run before every release. Results feed the
README's support matrix.

UNVERIFIED: whether `PermissionRequest` fires in headless `claude -p`; if not, drive an interactive session through a pty.

## Live smoke (2026-12-11)

`bun e2e/live-smoke.ts <belayd socket> [report.json]` runs 24 checks against a real headless `belayd` and the user's own `claude` on a toy app (Ask first cards, deny, steer, stop, fork, race, terminal, backup, vault). Start the daemon with `bun core/packages/belayd/src/main.ts --headless --state-dir <tmp dir>`. Results: `docs/gap/LIVE-TEST-2026-12-11.md`. It spends about a cent of real agent usage.

`e2e/live-smoke2.ts <state dir>` (crew, notes, rooms, routing, automations, issues and PRs via `gh`, plugins preview, connectors, pairing) and `e2e/live-hooks.ts <state dir>` (a real `claude -p` run with Belay's hooks in a temp settings file: held question, allow, deny, fail open) need the same headless daemon. Both pass 11/11.
