# e2e: verified continuation (A6)

Live tests: a real Claude Code and Codex session in a temp repo triggers an approval, Belay answers allow /
deny-with-message, and the test asserts the agent continued as instructed. Run before every release. Results feed the
README's support matrix.

UNVERIFIED: whether `PermissionRequest` fires in headless `claude -p`; if not, drive an interactive session through a pty.

## Live smoke (2026-12-11)

`bun e2e/live-smoke.ts <belayd socket> [report.json]` runs 24 checks against a real headless `belayd` and the user's own `claude` on a toy app (Ask first cards, deny, steer, stop, fork, race, terminal, backup, vault). Start the daemon with `bun core/packages/belayd/src/main.ts --headless --state-dir <tmp dir>`. Results: `docs/gap/LIVE-TEST-2026-12-11.md`. It spends about a cent of real agent usage.

`e2e/live-smoke2.ts <state dir>` (crew, notes, rooms, routing, automations, issues and PRs via `gh`, plugins preview, connectors, pairing) and `e2e/live-hooks.ts <state dir>` (a real `claude -p` run with Belay's hooks in a temp settings file: held question, allow, deny, fail open) need the same headless daemon. Both pass 11/11.

## Live Codex (2026-12-13, T-02)

`bun e2e/live-codex.ts <dir that holds the codex binary> [state dir]` starts its own headless `belayd` on a throwaway state dir and drives the user's real `codex app-server`: detection, streamed text, an approval card that waits (Deny, then Allow), Stop, restart with the same session, and a signed-out account giving `errorKind: login`. Codex uses its own login; Belay reads no credential file. It spends a few cents of Codex usage. Set `CODEX_MODEL` if the default model (`gpt-6-luna`) is not one your account can use. The signed-out step makes and removes an empty `~/.codex-belaylive` folder.

## Live build loop (2026-12-14, AGENT-F)

`bun e2e/live-build-app.ts` starts its own headless `belayd` (with a headless Chromium-family browser) and has a real `claude` start a tiny todo app with `dev_start`, look at it with `check_my_work`, fix a seeded phone-layout bug in `style.css`, and check again; then it runs the same check itself and expects a clean report. It spends a few cents of Claude usage and needs Brave, Chrome, Chromium or Edge.

## Connector sign-in (2026-12-15, ADR 0053)

`bun e2e/live-connector-signin.ts` needs no credentials: part A runs belayd against a fake OAuth + MCP server and plays the browser; part B does the 401 challenge, discovery and dynamic registration against real public MCP servers (Linear, Notion, Sentry) and stops before the sign-in page. It skips part B with the reason when the network is unreachable. It leaves a client registration on those servers, which is harmless.
