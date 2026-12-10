# 0043: CLI 2: replies and terminal reads print more, typing and scripts ask, the launchd service is opt-in and marked

- **Status:** accepted (2026-12-10, B-099). Extends ADR 0037; reverses nothing in it except point 5's "no agent text" for one command.
- **Context:**
  - Outside agents and scripts need to read what an agent said, drive a terminal, see ports and start a project script, and tab-complete all of it. They also need belayd to be there when the app is not (ADR 0041's headless mode).
- **Decision:**
  1. **`replies` is the one command that prints the agent's words**, and `terminals read` prints what a shell showed. Both are reads of text the same user can already see in the app. They are documented as such in `docs/cli.md`; no other command prints either. Over MCP, `belay_replies` and `belay_terminals` (list and read) are offered; typing into a terminal and running scripts are not.
  2. **Typing and scripts ask, every time, in that workspace.** `terminals send` and `scripts run` raise the same card an agent's tool raises (no "allow for this chat"), showing the exact text. A line matching the terminal tool's danger list says why in the card title. Unanswered is a no (exit 6). Which script text may run is still decided by the project's approval of it; the CLI only picks `setup`, `run` or `teardown`.
  3. **The service is a launchd user agent, off until asked.** `belay service install` prints the plist and writes nothing; `--yes` writes `~/Library/LaunchAgents/app.belay.belayd.plist` and loads it. The plist carries a marker comment; `uninstall` and a second `install` touch only a file with that marker. No root, no network listener unless `--listen` is given.
  4. **Completion and schema come from one command table** (`cli/commands.ts`), so they cannot disagree; a test checks every row appears in `--help`.
- **Consequences:**
  - `terminals read` can show a secret that a shell printed. It is local, to the same user, over a 0600 socket; the doc says so.
  - With the app not running and the service running, `belay` falls back to `~/.belay/headless/belayd.sock`.
  - UNVERIFIED: a real `launchctl bootstrap`, and Tab in an interactive zsh.
