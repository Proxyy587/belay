# 0038: Issues are tasks; GitHub through gh, Linear through the user's key; issue text is untrusted

- **Status:** accepted (2026-12-04). Builds on ADR 0004, 0011, 0034.
- **Context:**
  - The owner wants issues to flow straight into a workspace with their text as the prompt, replacing the harnesses that do this today.
  - Issue text, titles, labels and comments are written by other people.
- **Decision:**
  - **GitHub** is read only through the user's own `gh` (argv arrays, no shell). Belay never reads or stores a GitHub token (ADR 0004). Repositories come from the `origin` remote of the user's projects.
  - **Linear** uses a personal API key the user pastes. It is kept in a separate 0600 file (`linear-key.json`), like connector secrets, and is never returned, logged or put in an error. The MCP-connector route was not taken: the connector probe is stdio only and a plain GraphQL read is simpler to test. A Linear MCP connector can still be added beside it.
  - **Start workspace** is decided in belayd (`issues.start`): it reads the issue fresh, creates the worktree titled from the issue (key and title), records the link in `issue-links.json`, and returns the first prompt. The shell sends it through the normal agent path.
  - **Untrusted:** the prompt is one trusted line from Belay plus the whole issue (title, labels, body, last comments) inside the same marked untrusted-data block automations use (a closing tag in the text is broken). The mode is coerced to one that asks; a mode that skips questions is dropped. Nothing in an issue can approve anything.
  - The workspace link (workspace to issue) is shown in the workspace panel. Posting a comment or PR link back to the issue is not built; when it is, it must be an approval card.
- **Consequences:**
  - New protocol messages `issues.*` (additive within v1). The Swift types are hand-mirrored like the other DTOs.
  - Everything is UNVERIFIED against live GitHub and Linear: tests use a fake `gh` and a fake Linear fetch.
