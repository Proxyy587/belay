# T3 Code live run (2026-12-10)

**Result: partial.** T3 Code's dev server and web app started and answered requests from an isolated copy. The UI was **not** inspected: no browser automation was available in this session, so there are no screenshots and no first-hand notes on its screens or flows. For behavior, use `docs/gap/t3code.md` (static read of docs and code).

## What was run

- Copy of `refs/t3code` (no `.git`) in the session scratchpad, so `refs/` stayed untouched.
- `pnpm install --ignore-scripts` (pnpm 12.26.0, Node 24.22.2 although the repo pins Node 26.14.0): succeeded in 1m10s, 2049 packages. `blume` and `e2e` skills packages were left awaiting approval (not approved).
- `node scripts/dev-runner.ts dev --home-dir <scratchpad>/t3home --no-browser` with `node_modules/.bin` (`vp`) on PATH. No curl-pipe installer was used. The isolated home dir meant `~/.t3` was not touched.

## What was observed

- Server ran all SQLite migrations (100+ listed), logged "Listening on http://127.0.0.1:13773", and completed "V2 orchestration recovery" with all counts at 0.
- Web dev server answered HTTP 200 on 127.0.0.1:5733.
- On start the server logged "Authentication required. Open T3 Code using the pairing URL" and printed a one-time `/pair#token=...` URL. So even on localhost the first visit is a pairing flow, not an open page. (Token not recorded here.)
- Log line "agent activity publishing standby; waiting for T3 Connect link reconciliation" shows the server tries to reach the hosted T3 Connect service. It stayed on standby without that link, so local use does not need it.
- No WARN or ERROR lines at startup.

## Not done

- No UI interaction, no Replay provider session, no screenshots, no agent turn. Needs a browser driver (Chrome extension or Playwright) or a human.
- Node version mismatch (24 vs pinned 26) did not block install or startup, but was not tested further.

## Cleanup

Dev processes were killed after the check. The scratchpad copy and `t3home` remain in the session scratchpad.
