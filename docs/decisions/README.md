# Architecture decision records

One file per decision that is expensive to reverse. Status is one of `accepted`, `superseded by NNNN`, or `proposed`.
New decision: copy the newest file, bump the number, and link it here.

| # | Decision | Status |
|---|---|---|
| [0001](0001-swift-shell-ts-core.md) | Swift shell + TypeScript core, talking over a versioned local protocol | accepted |
| [0002](0002-rust-core-later.md) | Rust core deferred to v0.3, behind the same protocol | accepted |
| [0003](0003-no-gpl-code.md) | No GPL code; MIT/Apache-2.0 only, vendored with provenance | accepted |
| [0004](0004-engines-not-logins.md) | Use AI subscriptions only through the user's own CLIs | accepted |
| [0005](0005-fail-open.md) | Fail open to the agent's own prompt; never auto-allow | accepted |
| [0006](0006-unix-socket-hook-transport.md) | Hooks reach the core over a Unix socket via a command-hook shim | accepted |
| [0007](0007-dynamicnotchkit-dependency.md) | DynamicNotchKit as a pinned SwiftPM dependency, not vendored | superseded by 0014 |
| [0008](0008-source-available-inspiration-only.md) | Source-available projects (e.g. dusk bot) are product inspiration only: not cloned, not read for code | accepted |
| [0009](0009-crew-hub-and-tool-surface.md) | Crew is hub-and-spoke through CrewService; one ToolHost exposed to CLI engines via a capability-scoped MCP proxy | accepted |
| [0010](0010-runtimes-and-turns.md) | Members think through pluggable runtimes, in bounded turns | accepted |
| [0011](0011-untrusted-content-cannot-grant-permission.md) | Untrusted content can't grant permission (taint tracking) | accepted |
| [0012](0012-converters-builtin-first.md) | Converters: macOS built-ins first, ship only permissive code, detect GPL-family tools | accepted |
| [0013](0013-swiftpm-app-bundle.md) | Build the Mac shell with SwiftPM + a bundle script, not XcodeGen | accepted |
| [0014](0014-own-notch-window.md) | Our own notch window instead of DynamicNotchKit (supersedes 0007) | accepted |
| [0015](0015-user-themes.md) | Every visual token comes from a user theme (fonts, colours, surface, shape, layout, motion) | accepted |
| [0016](0016-trading-non-custodial.md) | Trading agent is non-custodial; the LLM never places orders | accepted for design |
| [0017](0017-music-beat-process-tap.md) | Music bars follow the player's real audio through a Core Audio process tap | accepted |
| [0018](0018-duskbot-local-study-clone.md) | dusk bot may be cloned locally for design study, never copied (amends 0008) | accepted |
| [0019](0019-notch-widgets.md) | The open notch is user-ordered widgets, packed with no gaps (moves row order out of the theme, 0015) | accepted |
| [0020](0020-steer-is-the-users-words.md) | A steer is the user's own words, attributed and verbatim (from spike A0) | accepted |
| [0021](0021-notch-pages.md) | The open notch is pages of packed widgets; `AppSettings.pages` replaces `widgets` (extends 0019) | accepted |
| [0022](0022-jarvis-direction.md) | Buddies, routines, connectors and Mac control are one direction; crew = buddies | accepted |
| [0023](0023-widget-span-grid.md) | Widgets have a user-chosen size (small, wide, full) on a 2- or 3-column grid; the app never re-packs (supersedes 0019's packing rule) | accepted |
| [0024](0024-one-rope-positioning.md) | Belay is "one rope for every AI on your Mac"; session bus and rope are built first | accepted |
| [0025](0025-engine-sign-in.md) | Engines sign in through the vendor's own CLI; status comes from the CLI, never from credential files | accepted |
| [0026](0026-buddies-and-tasks-are-made-by-you.md) | Buddies and tasks exist only because you (or a buddy you made) asked; money is never autonomous; trading is off | accepted |
| [0027](0027-buddy-squads-and-workspaces.md) | Buddies are your named multi-agents with their own chat in Base camp (no count limit; 15 characters cycle with new names); worktree per task; free now, sign-in and paid plans later (supersedes 0026's count cap) | accepted |
| [0028](0028-belay-is-a-mac-app-the-notch-is-a-feature.md) | Belay is a regular Mac app with Base camp as its home; Settings live inside it; the notch is an optional "Smart notch"; ships as a DMG with belayd inside | accepted |
| [0030](0030-agents-are-the-users-own-clis-and-acp.md) | Agents are the user's own CLIs and ACP agents; plan, usage, models and modes are read by asking the agent itself; reach is a per-buddy tier behind the rope | accepted |
| [0031](0031-chat-runs-through-the-users-own-agent.md) | Chat runs through the user's own agent (Claude Code over stream-json, others over ACP); approvals are only the user's answer; Local workspaces; engine starts with the app | accepted |
| [0032](0032-accounts-are-config-folders.md) | Several accounts per agent are config folders (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) the agent's own CLI is pointed at, as Paradev does; Belay never reads credentials, asks the CLI for status and usage, and forgetting an account leaves its folder alone | accepted |
| [0033](0033-agents-get-belay-tools-over-mcp.md) | Agents get Belay's tools (helpers, terminal, browser, git, the Mac) over a per-session MCP server; the rope is inside each tool; helpers are real sessions with a parent; the Mac is a 10-minute lease | accepted |
| [0034](0034-automations-and-untrusted-events.md) | Automations are prompts with triggers (schedule, webhook, files, git); runs only use modes that ask; events arrive on a private 0600 socket and reach the agent as marked untrusted data | accepted |
| [0035](0035-session-bus-for-agents-outside-belay.md) | The session bus: a separate 0600 hook socket and `belayd --hook` shim, Paradev's status model, opt-in hold that never decides, an installer that previews a diff and writes only marked entries | accepted |
| [0036](0036-rooms-notes-connectors-clean-room.md) | Rooms, notes and connectors are built from dusk bot's public README ideas only, in our own design on the agent.send path, the card flow and protocol v1 | accepted |
| [0037](0037-belay-command-line-tool.md) | The `belay` command is another protocol v1 client over the 0600 socket; reads are open, create, archive and send raise a card and refuse without an Allow; `wait` reads real session state; installed only by a click | accepted |
| [0038](0038-issues-as-tasks.md) | Issues are tasks: GitHub through the user's gh, Linear through a pasted key in a 0600 file; start-workspace is decided in belayd and the issue text reaches the agent only as marked untrusted data in a mode that asks | accepted |
| [0039](0039-crew-buddy-and-crew-room-names.md) | The user-facing names are "Crew buddy" and "Crew room" (text only; code, protocol and earlier ADRs keep buddy and room) | accepted |
| [0041](0041-headless-belayd-and-paired-devices.md) | Headless belayd and paired devices: an opt-in, authenticated WebSocket listener (Ed25519 keys, short one-use pairing code, off by default); paired devices list workspaces and answer cards only | accepted |
| [0040](0040-plugins-install-skills-after-a-diff.md) | Plugins (skills in a folder or git repo): snapshot, plan and diff, confirm that exact plan, write only into the agent skills folder, remove only what Belay marked; nothing in a plugin is run | accepted |
| [0042](0042-free-and-paid-line.md) | The free and paid line: local features free and MIT forever, paid only for hosted services (DRAFT for the owner, B-029) | proposed |
| [0043](0043-cli-2-replies-terminals-and-a-launchd-service.md) | CLI 2: `replies` and `terminals read` print agent or shell text, typing and scripts ask, the launchd service is opt-in and marked | accepted |
| [0044](0044-chat-bridges-are-outbound-only-bots.md) | Chat bridges: the user's own Telegram or Discord bot, outbound only, allow-listed ids, a tap only picks an option the card offered, token in a 0600 file | accepted |
| [0045](0045-stack-and-platforms.md) | Stack and platforms: belayd (Bun/TS) stays the cross-platform brain; thin per-OS shells (Swift on Mac, Tauri later); OS-specific code only under `platform/` | accepted |
| [0050](0050-money-and-message-gate.md) | Money and message gate: paying, buying, subscribing, sending money, messaging and posting always need a tap at every approval level; no grant or rule covers it; fails closed | accepted |
| [0046](0046-windows-transport-loopback-tcp-with-token.md) | Windows transport: loopback TCP with a per-run token; Unix sockets stay on Mac and Linux | accepted |
| [0047](0047-approvals-fail-closed-levels-and-floor.md) | Approvals fail closed; three levels; a safety floor in one file (refines 0005) | accepted |
| [0048](0048-signed-event-triggers-and-slack-bridge.md) | Event triggers proven by bearer or HMAC signature, dedupe and rate limit; Slack bridge, outbound only | accepted |
| [0049](0049-workflows.md) | Workflows and orchestrate: buddies in a fixed order, levels only lower, approvals fail closed, restart-safe | accepted |
| [0051](0051-the-build-loop.md) | The build loop: dev servers Belay watches and restarts, check_my_work at desktop and phone width, the pane and Chromium as browser targets, one tool list for every driver | accepted |
| [0052](0052-project-policy-file.md) | A per-project `.belay/policy.json` that refuses (no card) at every level for every driver, and a one-click worktree with a detected install and a copy-only env profile | accepted |
| [0053](0053-connector-browser-sign-in.md) | Connectors sign in through the browser: OAuth 2.1 with PKCE, dynamic registration, loopback redirect, tokens only in the secret store; one-click provider logins that say Needs setup instead of faking | accepted |
