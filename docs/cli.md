# The `belay` command

For people in a terminal and for agents Belay did not start. It talks to the running Belay app over protocol v1 (a 0600 Unix socket) and nothing else. Decision: ADR 0037. Ticket: B-053.

## Install

The DMG carries the program inside the app. Open Settings, General, Command line, and click **Install command line tool**. It adds a link at `~/.local/bin/belay` (add that folder to your PATH if it is not there). Nothing is linked until you click; Remove takes the link away; a file you made there yourself is never overwritten. Without the app, the same program builds with `apps/mac/scripts/build-core.sh` (`apps/mac/build/belay`).

Belay must be running. If it is not, every command says "Belay is not running. Open the Belay app, then try again." and exits 5. It never starts the app and never waits for it.

## Commands

| Command | Does | Asks you first |
|---|---|---|
| `belay status` | Running or not, projects, open workspaces, how many are working or waiting for a person | no |
| `belay agents list` | Agents on this Mac (installed, signed in) and the sessions in your workspaces with their state | no |
| `belay workspaces list [--archived]` | Workspaces with id, title, project, branch, state | no |
| `belay workspaces create <project> <title> [--base <branch>]` | A git worktree and branch for the task | yes, a dialog in the app |
| `belay workspaces archive <workspace> [--remove-worktree]` | Archives it | yes, a card in that workspace |
| `belay send <workspace> <text>` (`-` reads stdin; `--agent <id>`) | Gives the workspace's agent a message | yes, a card in that workspace showing the text |
| `belay wait <workspace> --until settled\|blocked [--timeout <s>]` | Holds until the agent finishes its turn or stops for a person (default 600 s) | no |
| `belay replies <workspace> [--last n]` | The agent's last `n` replies (default 1), oldest first. **The one command that prints agent text**: it is the agent's own words, shown to the person or tool that asked | no |
| `belay terminals list <workspace>` | Terminals open in the workspace (id, state, name, folder) | no |
| `belay terminals read <workspace> <terminal> [--lines n]` | What the terminal shows now, as the app's terminal pane shows it (it can include anything the shell printed) | no |
| `belay terminals send <workspace> <terminal> <text> [--no-enter]` (`-` reads stdin) | Types into the shell | yes, a card in that workspace showing the exact text; a risky line (`rm -r`, `sudo`, `git push`...) says why in the title, as the agent's own terminal tool does |
| `belay ports <workspace>` | Dev servers the workspace has running (port, program, pid, label) | no |
| `belay scripts run <workspace> setup\|run\|teardown` | Starts the project's script in the workspace's own terminal (the user's own text, or the repository's once approved) | yes, a card showing the script |
| `belay service install [--yes] [--listen host:port]` / `uninstall` / `status` | A launchd user agent that keeps `belayd --headless` running (ADR 0043) | install shows the plist and writes nothing until `--yes` |
| `belay workflow run <file>` / `list` / `status <run>` / `cancel <run>` | Runs a workflow file of buddy, approval, condition and parallel steps (ADR 0049) | run: yes, a card showing the steps; approval steps ask again |
| `belay orchestrate spawn <buddy> <prompt> [--level ask\|edits\|full]` / `wait <run...>` / `result <run>` | Starts a worker at its buddy's level (a flag can only lower it), waits for runs, prints a result | spawn: yes, a card |
| `belay doctor` | Checks agents (installed, signed in), providers you added (answering), ports and the socket, and the saved data (readable, writable, where secrets live). Each problem comes with the command that fixes it. Works when Belay is not running; exit 1 when something failed | no |
| `belay completion zsh\|bash\|fish` | Prints a completion script | no |
| `belay schema` | Every command, flag and whether it asks, as JSON | no |

A `<workspace>` is an id (`ws-abc123`) or an exact title. A `<project>` is an id, a name or a path of a project already added in the app. The agent for `send` is the one the workspace last used, else Claude Code (or OpenCode) if one is ready; `--agent` picks another.

Every command takes `--json` (one JSON object on stdout: `{"ok":true,...}` or `{"ok":false,"error":{"kind","message"}}`) and `--socket <path>` (else `BELAY_SOCKET`, else `~/Library/Application Support/Belay/belayd.sock`).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done, or `wait` saw the agent settle |
| 1 | Error (also: the agent is busy, so `send` was refused) |
| 2 | Bad use, or no such workspace or project |
| 3 | `wait`: the agent is blocked, waiting for a person's answer |
| 4 | `wait` timed out (or Belay did not answer) |
| 5 | Belay is not running |
| 6 | Not allowed: you said no, or nobody answered within 10 minutes |

## Approval

Anything that changes something is a card, never automatic (ADR 0005). `send` and `archive` raise the same card an agent's tool does, in that workspace; `create` has no workspace yet, so the app shows a dialog with "Don't allow" as the default button. Unanswered is a no. `belay wait` never answers a card, including the agent's own questions: a blocked agent stays blocked until you answer it in Belay.

The agent you message still asks for its own tool permissions as usual, and works in its own mode; the CLI cannot raise it.

## What it prints

Ids, titles, branches, folders, and states. Not the text you sent, not environment variables, tokens or login details. Two commands print more because that is their job: `replies` (the agent's words) and `terminals read` (what a shell showed). Nothing else prints either.

## Example: an agent starts work and waits

```sh
ws=$(belay workspaces create myproject "Fix the flaky test" --json | jq -r .workspace.id)
belay send "$ws" "Find and fix the flaky test in tests/queue.test.ts. Run the suite when done."
belay wait "$ws" --until settled --timeout 1800; echo "exit $?"   # 0 settled, 3 blocked, 4 timeout
```

## Not built

No `agents wait` for sessions started outside Belay (the session bus has them; a command for it is later), no browser commands (those stay MCP-only, ADR 0033), no hosts or plugin commands.

## Checked

`bun test` runs the program as a real process against a real belayd on a temp socket, with a fake agent and a simulated person (`core/packages/belayd/src/cli/cli.test.ts`), and the compiled binary was run against a compiled belayd. B-099: `cli2.test.ts` runs the new commands as real processes against a real belayd with real shells, runs `zsh -n` and `bash -n` on the completions, loads the zsh one in a real `compinit`, and drives the service against a temp LaunchAgents dir with a fake `launchctl`. UNVERIFIED: a real `launchctl bootstrap` on this Mac, pressing Tab in an interactive zsh, the compiled binary's `service install` finding `belayd` next to itself.

UNVERIFIED on a real launch: the dialog, the Settings button, the DMG's second binary after signing and notarization.

## Completion, schema and the service (B-099)
Source the completion once: `source <(belay completion zsh)` in `~/.zshrc` (bash: `source <(belay completion bash)`; fish: `belay completion fish > ~/.config/fish/completions/belay.fish`). `belay schema` prints the same command table the completion is built from.

`belay service install` prints the launchd plist it would write to `~/Library/LaunchAgents/app.belay.belayd.plist` and stops. Run it again with `--yes` to write and load it. It runs `belayd --headless` (state in `~/.belay/headless`, log `belayd.log` there) at login and restarts it if it dies; nothing is reachable over the network unless you pass `--listen`. `uninstall` deletes only a plist that carries Belay's own marker; one you made under the same name is left alone. When the app is not running but the service is, the other commands talk to the service's socket (`BELAY_SOCKET` or `--socket` still win). `service` is not offered over MCP.

## `belay mcp` (B-063)
`belay mcp` serves the same commands to another agent as an MCP server on stdio. Add it to an agent's MCP config as the command `belay` with the argument `mcp`.

Tools: `belay_status`, `belay_agents`, `belay_workspaces`, `belay_create_workspace`, `belay_send`, `belay_wait`, `belay_replies`, `belay_ports`, `belay_terminals` (list and read only), `belay_archive_workspace`. Typing into a terminal and running scripts are not offered over MCP. Each runs the matching command with `--json` and returns its output, so the two cannot disagree. The rules are the same: protocol v1 over the 0600 socket, no secrets or message text in replies, and create, send and archive ask the person in the Belay app first (no answer is a no). `belay_wait` never answers a card. Text arguments are passed after `--`, so a message that looks like an option stays a message. UNVERIFIED against a real outside agent; tested with a scripted client.
