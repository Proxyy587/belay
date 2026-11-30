# 0031: Chat runs through the user's own agent; approvals are only ever the user's answer

- **Status:** accepted (2026-12-01, phase A2 of ADR 0030)
- **Context:**
  - Phase A2 makes a buddy's chat real. The ways Paradev, T3 Code and dusk bot do it are in `docs/agent-integration.md` §2 to §5. Belay's own checks on this Mac (2026-11-30, 2026-12-01) are in §8.
  - Verified live: Claude Code 2.1.326 over `--input-format stream-json --output-format stream-json --permission-prompt-tool=stdio` streams text, asks permission as `can_use_tool` control requests, and accepts `set_permission_mode`, `set_model` and `interrupt` on a running process. `opencode acp` completes an ACP `initialize`, `session/new`, `session/set_config_option` and returns its model and mode choices as `configOptions`.
- **Decision:**
  1. **Claude Code is driven as the user's own `claude`**, one process per workspace kept between turns, started in the workspace folder with the user's own settings and hooks, API-key variables removed (ADR 0025). Belay does not read its credential or session files.
  2. **Every other agent is driven over ACP**, from a command, with no per-vendor workarounds. Only OpenCode (`opencode acp`) is wired, because it is the one verified here. The adapter takes any command, so the user's own ACP agents plug in; adding one by name and command in Settings is the next ticket (B-039).
  3. **Nothing is allowed on a timer or by default.** An agent's permission request becomes a card (`approval`); only the user's answer settles it. Stop refuses a waiting card and interrupts the turn. Closing the engine refuses and ends every session. The default mode is Ask first.
  4. **Models and modes are the agent's own ids**, listed from what it reported, never faked. A mode or model the agent does not offer is ignored, not sent. Full access asks for a confirmation each time it is chosen.
  5. **A workspace can be Local**: the agent works in the project folder itself, on its current branch. Archiving a Local workspace only hides it; Belay never deletes the project folder.
  6. **Session ids are kept** in `agent-sessions.json` (0600, next to the engine's state) so a later run resumes the conversation. Chat transcripts are not kept yet (B-040).
  7. **At most 6 turns run at once** (a setting later), and one turn at a time per workspace.
  8. **The engine starts with the app.** A dev build records where `core/` is in its Info.plist, so opening it by hand works; a release build carries `belayd` inside.
- **Consequences:**
  - New protocol messages `agent.send`, `agent.stop`, `agent.approve`, `agent.event`, `agent.refused`, and `Workspace.local` (additive within v1).
  - A real ACP prompt could not be exercised on this Mac (OpenCode's free quota is used up, and Belay does not spend paid credits to test). The ACP path is covered by an agent that follows the ACP spec, plus live checks up to `session/new`, `set_config_option` and the error path. Re-run with a funded provider before relying on it.
  - Claude Code's own `--permission-mode` names are passed through; it reports its ask-first mode as `default`, which the pickers treat as `manual`.
  - Launching the user's own `claude` from a free app is still the open B-028 question.
