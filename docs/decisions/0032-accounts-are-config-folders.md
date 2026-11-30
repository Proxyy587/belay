# 0032: Several accounts per agent are config folders the agent's own CLI is pointed at

- **Status:** accepted (2026-12-01, phase A2b of ADR 0030)
- **Context:**
  - People have more than one login for the same agent (work and personal Claude Code, a second Codex plan). Paradev (MIT, `refs/paradev`) handles this with **profiles**: a folder such as `~/.claude-work`, selected by `CLAUDE_CONFIG_DIR` (Claude Code) or `CODEX_HOME` (Codex). Its docs: add an account, make one the default for new agents, a running agent keeps its account, logins stay per account.
  - Paradev also reads each profile's credential file and Keychain item to fetch quota. Belay may not (ADR 0004).
  - Verified on this Mac (2026-12-01): `CLAUDE_CONFIG_DIR=<empty folder> claude auth status --json` reports `loggedIn: false` while the default reports Pro, so the variable really separates logins.
- **Decision:**
  1. **An account is a name and a folder.** The system login (no folder) is always there. A profile is `~/.claude-<name>` or `~/.codex-<name>`, made by Belay or adopted from a folder that already has that name. `accounts.json` (0600) keeps only id, agent, name and folder, plus which account is the default for each agent.
  2. **The CLI owns every login.** Belay asks `claude auth status --json` and, for usage, the control request `get_usage` with the account's variable set. It never opens a credential file, `.claude.json` or the Keychain. Finding existing profiles reads only folder names in the home folder.
  3. **Sign-in is the vendor's own command** in a visible Terminal (`CLAUDE_CONFIG_DIR=… claude auth login`), watched until the CLI says signed in, as in ADR 0025. Belay never sees the password or the token.
  4. **A chat runs under one account.** `agent.send` may name one; otherwise the agent's default is used. Changing the account starts a new session and does not resume the old one (Claude Code keeps conversations per config folder). A running turn keeps its account.
  5. **Forgetting an account leaves its folder and login untouched.** Deleting a login is the user's to do. (Paradev deletes the profile; Belay does not delete anything it did not make a copy of.)
  6. **Emails are not shown.** Accounts are told apart by the name the user gave and the plan the CLI reports.
- **Consequences:**
  - New protocol messages `accounts.*` and an optional `account` on `agent.send` (additive within v1).
  - Only Claude Code and Codex have accounts. Codex chat is not wired yet, so a Codex account can be added, signed in and measured now but not chatted with (A5).
  - **UNVERIFIED:** adding a real second account end to end (Terminal sign-in, then chat under it), and Codex's `CODEX_HOME` status. The unit tests cover the folder, environment, default, adopt and session rules.
