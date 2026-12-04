# 0037: The `belay` command line tool speaks protocol v1 and asks before it changes anything

- **Status:** accepted (2026-12-04, B-053)
- **Context:**
  - Paradev lets users and outside agents drive the app from a CLI (`agents create`, `agents wait --until`). Belay's agents already reach the app through a per-session MCP server (ADR 0033), but a person's terminal, a script, or an agent Belay did not start has no way in.
  - Rule 3 and ADR 0005: nothing is allowed without a user action. A command line has no conversation of its own, and anyone who can open the socket is the same user.
- **Decision:**
  1. **One more client of protocol v1, nothing else.** `belay` is a small compiled program (`core/packages/belayd/src/cli/main.ts`) that connects to belayd's 0600 Unix socket (ADR 0006). No TCP, no reading of agent files (ADR 0004), no daemon of its own. It does not start the app: if the socket is absent it says so and exits 5.
  2. **New additive messages `cli.*`** (`protocol/src/cli.ts`). Reads (`status`, `agents`, `workspaces`) answer at once from real state. Changes (`workspace.create`, `workspace.archive`, `send`) raise a card and run only after a person's Allow. Unanswered, timeout, quit and "Don't allow" are all a no (exit 6).
  3. **The card is the one an agent's tool would raise.** `send` and `archive` put it in the target workspace's conversation (`AgentManager.ask`, with no "allow for this chat": asked every time). `create` has no conversation yet, so belayd pushes `cli.approval` and the app asks in a dialog; the answer comes back as `cli.answer`. The CLI never answers a card, and `wait` never answers one either.
  4. **`wait` reads real session state** (the manager's idle / working / blocked, the same as `wait_agent`), returns on idle (settled, exit 0) or blocked (exit 3) and times out with exit 4. It carries no agent text.
  5. **Output has no secrets.** Replies hold ids, titles, branches, paths and states only: no message text, tokens or environment. The message a person is asked to allow is shown on the card, never echoed back.
  6. **Installing is the user's click.** The binary ships in `Belay.app/Contents/Resources/belay`; Settings, General "Install command line tool" links it into `~/.local/bin` and never overwrites a file it did not make. Nothing is linked at launch or install.
- **Consequences:**
  - The gate is in belayd for the `cli.*` messages. A process that speaks the older `workspace.create` or `agent.send` messages straight to the socket is not gated: it already is the user's own account, and the socket is 0600 (same trust as the app). The CLI does not use those messages.
  - If the app's window is closed or nobody is at the Mac, a change waits 10 minutes and is refused. That is intended.
  - A caller that disconnects while a card waits does not cancel the card; if the person then allows it, it still runs. The card says what it will do.
  - UNVERIFIED: the dialog and the Settings button on a real launch, `~/.local/bin` on the user's PATH, a notarized bundle containing the second binary.
