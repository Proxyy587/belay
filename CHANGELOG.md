# Changelog

All notable changes to Belay are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) once code ships. Update `[Unreleased]` in the same commit as the change.

## [Unreleased]

### Fixed
- Base camp layout pass from a full UI audit against dusk bot: the Sessions header no longer wraps (name, "2 working", Stop all on one line); a session is not listed again under its project; diff stats show only on hover or selection so titles keep their room; the footer is one quiet pill instead of a bordered bar plus a count line; the chat card lost its outline (tone alone separates it); the side panel's Terminal and Browser tabs are icon-only so all six tabs fit; bubbles now follow the Chat text size setting (default 14, was fixed at 15); the side panel opens at 372 pt for new installs.
- Run costs are now per run. The agent's CLI reports a running total for the whole session; a run shows the rise since the last total Belay saw (`$0.0003 (estimated)`), or the CLI's own line labelled "(whole session)" when there is no earlier total. The cost line can arrive just after a turn ends; it now still lands on that run. Checked with real Claude Haiku turns.
- Stop in a chat takes effect on screen at once, even when the agent is slow to confirm; green working eyes are gone (faces show moods instead); the rail uses outline icons including an outlined beepo; the composer lost its model and mode pills (Agent and model is in the plus menu).
- Buddy and workspace chat no longer overflows its card: the side panel hides until the chat keeps 560 pt, and the composer's left controls scroll instead of widening the chat.

### Changed
- New buddy is now a small centred dialog after dusk bot's: a live face, a centred name, an optional one-line job, the fifteen characters in rows of five, then Cancel and Create. It opens from a single plus beside the list's search box (shown on the Buddies list) instead of a full-width row.
- Message tools are rebuilt after dusk bot's design (read for study, written fresh): a small row beside the bubble on its inner side with Reply, Copy and a "…" menu (Read aloud, Pin, Try again, React). It fades in while the pointer is anywhere on the message's row, so it can always be reached, and it never overlaps the next bubble.
- Chat: a buddy's words are in rounded bubbles that join in a group, with the last one's corner tightened; emoji-only replies are large with no bubble; message tools float under the pointer instead of taking room. The composer is a plus, the field, a filled mic (a tick, a cross and moving level bars while it listens) and one round button (wave to call when empty, send when typed). The context ring and Stop left the box: Stop is beside "Thinking" (⌘.). Study notes from dusk bot's composer and bubbles, written in our own words: design study only (AGENTS.md rule 9), no code copied.
- Settings is now a sheet over the window (sections in three groups: You, Your buddies, This app; close button; Esc or a click outside closes). Every rail icon and settings section icon is solid. A new chat opens with a greeting and a lettered "What should we start with?" card.
- Base camp polish toward dusk bot's feel (own code, from screenshots): the Buddies rail icon is a solid beepo; Settings rows carry a soft coloured icon, roomier rows, bigger cards and larger titles, and the Settings list has sentence-case group names; the composer is one rounded pill (plus for attach, Ask or Task and sessions; then the field, agent, mic and send).

### Added
- Queued messages (N-16): type while a buddy is still working and the message waits as a chip above the box (up to five, "Next" then "Then", each with a remove cross), and goes when the turn ends normally. After Stop or a failed turn nothing is sent behind your back: the chips stay and the first offers "Send now". The send button and Enter now work mid-turn. Self-test: `apps/mac/scripts/queue-selftest.sh`. The chips were not seen on screen (they need a live working buddy).
- Runs tab shows where the week went: runs, how many had a problem, total agent time and the tool that took the longest (from the run record; cost stays whatever the agent reported).
- Emergency stop (N-29): "Stop all" in the sidebar's Sessions header (shown while anything is working) and "Stop everything" in the command palette. Every working chat stops at once on screen; the core cancels every running turn, refuses every question Belay itself raised (never allows one) and ends computer leases. Chats keep their sessions and can carry on. Core: `agent.stopAll`.
- Runs tab in a workspace's side panel (N-25): the chat's own runs, a short list that opens a run in place (steps, Run again, Copy). The Library's Runs tab keeps search, Problems and Compare across chats. The empty state was checked on screen; the populated list was not (the demo has no engine), though it shares the detail view that was.
- Work memory (N-28): when a chat begins a brand-new agent session (after Belay restarts without a saved session, a new login, or another agent), the first message carries a few lines of Belay's own notes on the chat's earlier runs of the last two weeks: what was asked, how it ended, which steps failed. At most five runs and 1,200 characters, marked as notes and not instructions, sent once per session, built only from the run record. A resumed session already remembers, so it gets none. No setting yet.
- Automation recipes (N-27): "From a recipe" on the Automations page, and a list on its empty state. Nine starting points (a GitHub issue or pull request opens, a deploy fails, a new Sentry error, a customer email, a commit lands on main, weekday morning catch-up, Friday write-up, a folder changes) that fill the editor; nothing exists until you save, each run still asks first, and each event prompt says the event text is data, not orders. Self-test checks each recipe's trigger against the events the core really sends: `apps/mac/scripts/recipes-selftest.sh`.
- Model routing, engine half (N-26): a policy that names an agent and model for each kind of task (code, research, quick, hard thinking, private). The kind comes from listed plain rules, no model call. It applies only when switched on, only to a message sent with `auto` and no model picked by hand, only to an agent that is installed and signed in, and a chat that already has a conversation never moves to another agent (it would not remember it). The inspector shows what was picked. `router.get`, `router.set`, `router.preview`; kept in `router.json` (0600).
- Model routing, screen (N-26): Settings → Models starts with a "Pick the model by task" switch. Switched on, each kind of task gets a menu (the chat's own choice, any usable agent, or one of its models) and a "Try a message" box shows which kind a message is, why, and where it would go, without sending it. A send with no model chosen under the box asks for routing; the Runs tab shows "picked by routing". Self-test: `apps/mac/scripts/router-selftest.sh`.
- Run inspector, engine half (N-25): every agent turn is recorded as a run (what you asked, each step with when it began and how long it took, how it ended, the cost line the agent's own CLI reported, nothing estimated). `runs.list`, `runs.delete`, `runs.clear`; kept in `runs.json` (0600, newest 300); a run left open by a restart is marked as not finished. 
- Runs tab in the Library (N-25), a run inspector: each agent turn as a timeline (steps on a shared time axis, how long each took, failures in red, the agent's reported cost), search, a Problems filter, Copy as text, Run again, Change and run again (opens the two runs side by side) and Compare with another run (time, steps, failures, reply length, slowest step, one plain sentence). Self-test: `apps/mac/scripts/runs-selftest.sh`. Not built: rewinding a chat to an earlier state.
- New buddy sheet (plus beside the list's first row): start from a role or pick a character, name it and say what it is for; Create opens its chat. A new chat's starters now fit the buddy (a gym buddy no longer offers code prompts) and pressing one sends it. Self-test: `apps/mac/scripts/starter-selftest.sh`.
- Connect apps (N-09): a sheet from the sidebar with search, category chips and a Connect button per app. GitHub, Slack, Notion and Figma take a token (numbered guide, hidden field, stored in the connector's private file); Linear connects by address; apps that need a hosted sign-in show "Soon". Self-test: `apps/mac/scripts/connectapps-selftest.sh`.
- Call mode (N-15): the round wave button in a chat starts a hands-free call (listen, send when you pause, read the reply aloud, listen again). Self-test: `apps/mac/scripts/call-selftest.sh`.
- Twelve buddy faces with subtle motion (thinking, searching, working, listening, happy, excited, love, surprised, confused, annoyed, sad, asleep), chosen by what the buddy is doing. `--moods` shows them all.
- Settings: Voice and Artifacts pages, message colour, buddy order, and a Health check under Data (N-21). Self-test: `apps/mac/scripts/health-selftest.sh`.
- Browser pane (N-13): a Browser tab in the workspace side panel shows the page an agent opened, refreshed every 1.5 s while the tab is open, with Back, Forward, Reload, an address box and Open in your own browser. Core: `browser.nav`.
- Suggestions (N-07): an agent that hears a goal can offer one next step with `suggest_next_step`; you get a card with Do it, Not now (rests that goal 3 days) and Don't suggest this (mutes it). One open per buddy, one new per buddy per day. The chat now follows new content to the bottom.
- Chat polish (N-16): day headings (Today, Yesterday, weekday), a pinned message banner you can jump to, emoji reactions, a New messages divider, Retry on a failed reply, message times on hover, and a redone message bubble. Self-test: `apps/mac/scripts/chatpolish-selftest.sh`. `apps/mac/scripts/shot.sh` screenshots the running app.
- Topic buddies: ask beepo for something ongoing (a gym routine) and its agent can make a buddy named after the topic (`gym`), seeded with the context from the chat, after you say yes (`create_buddy`). beepo is no longer capped at three made buddies.
- Custom approval allow-list (N-02): type one exact command in a thread's Activity tab and only that exact line skips the question. Kept per workspace, revocable.
- Tool selection per buddy (N-04): Settings → Connectors → Tool selection. Allow list, exclude list (wins), `prefix*` selectors; only removes tools, stored 0600.
- About me (N-03): Settings → About me, one shared notes list every buddy reads (400-token budget, own data, never permission). The name `about-me` is reserved.
- Chat find (⌘-less bar in the header), export a chat as Markdown, and quote-reply under a message (N-16 part).
- Notifications (N-18): macOS notice and a sound when a buddy finishes or needs you while Belay is in the background; Settings → General → Notifications.
- First-run welcome (N-19): lists the agents found on this Mac and their sign-in state, explains the rope (default Ask), offers a first task; shows once, skippable, can be shown again from General.
- Starting roles (N-01): Settings → Data → Starting roles adds a ready-made buddy (Reviewer, Fixer, Scribe, Scout, Tidy, Shipper) in one click, through the same careful path as importing a buddy file.
- Daily-brief offer (N-06): one card on the New workspace screen. "Turn it on" makes an ordinary 08:00 routine that only reads reminders and calendar; "Not now" is remembered. Never created without a yes.
- Background jobs (N-08): `terminal_watch` lets an agent leave a terminal running and be woken when its output matches or it exits (3 per chat, once each, at most 6 wakes an hour, the chat's own permission mode, output marked as untrusted data).
- Models page (N-11): Settings → Models searches every model of every usable agent and provider; "Use" sets the next new workspace's model.
- `docs/newbot-parity.md`: behaviour-level gap list against newbot, including cloud and team products (clean-room, ADR 0008/0018).

### Fixed (dropdown height)
- **No dropdown fills the window any more.** Every menu (value pickers in Settings, the pills under a prompt, the voice list) is at most 320 pt tall, about ten rows, and scrolls inside that; a panel such as the model picker is at most 440 pt. Before, a long list (many models or voices) was only limited by the window. Seen with a 60-item test list (`--demo-long-menu`, debug only); the model picker panel was not looked at.

### Fixed (found by running the app and real agents)
- **Skills and Data were not in the Settings sidebar**, so they could only be reached by a debug flag. Both are listed now (and searchable).
- **Skills templates, saved logins and reports were not loaded when the app started**: the page asked before the engine connection was ready. They are requested on connect.
- Tested for real, outside the unit tests: live web search and page read; a real browser filling a real login form through the vault (and refusing on a look-alike host); real Claude Code calling `set_reminder`, `write_report`, `web_fetch` (with its card) and `use_skill`; a model-by-address server driven through the real agent path; a reminder firing by itself after a restart; `belay mcp` against a running `belayd`.

### Added (B-068, B-058, B-056: buddy files, page preview, review requests)
- **Share a buddy as a file** (Settings, Data): export a buddy's name, character, job, notes and the skills switched on for it as a `.belaybuddy` file (plain JSON); import one to add a buddy. Never tools, connectors, keys, logins, routines or reach. An imported buddy starts as careful as any new buddy (observe only, ask first), its notes wait as suggestions, its skills come in switched off, a clashing name becomes "Nova 2", and only the known fields are read from the file.
- **HTML reports show as a page** in the Library (Page or Source): scripts off, nothing stored, no link or form can navigate. Preview only.
- **GitHub review requests** are a named automation event (`pull_request.review_requested`); Slack, Linear, Sentry and email sources were already there. Payload shapes are from memory of each provider's docs and UNVERIFIED live.
- Vault: a site must now be a real host name (`!!!` was accepted before; found by the socket test).
- Tests: `data-server.test.ts` runs every new message over the real socket (7), plus the pack and review tests; core suite passes. Seen on screen: the Library page in the running app. `belayd` now imports no schema library of its own: the pack schema lives in the protocol package.

### Added (B-066: models by address)
- **Ollama, LM Studio and any OpenAI-compatible endpoint** as agents (Settings, Agents, "Models by address"). Belay checks the address once (`GET /models`), lists its models, and chats with them like any other agent (engine id `p-<name>`): streamed words, tool rows, approval cards, Stop. A key is kept in a private 0600 file, never sent back, and only goes over https or to this Mac.
- **The loop is Belay's own** (`agents/openai.ts`): the model gets `read_file`, `list_dir` and `write_file` confined to the workspace folder (symlinks out, `..` and `.git` refused; a write asks first, "Auto-accept edits" skips the card, "Read only" refuses) plus every Belay tool (helpers, terminals, browser, git, web, reports, reminders, vault, skills) with their own rules. A model that does not take tools still talks. Long conversations drop the oldest exchange, never half a tool call; a run stops after 20 steps and says so.
- Tests: `providers.test.ts` (14), including a real local HTTP server with real streaming; core suite 541 pass. UNVERIFIED: a real Ollama or LM Studio (neither is installed on the dev Mac), the Settings group and model picker by eye, and how well small local models use tools. A restarted Belay starts the model's conversation fresh (the words stay on screen, the model does not remember them).

### Added (B-063: belay mcp)
- **`belay mcp`**: the `belay` command's abilities as an MCP server on stdio, for another agent to drive Belay (status, agents, workspaces, create, send, wait, archive). Same rules as the command: nothing changes without a card in the app, no message text or secrets in replies, no answer is a no. Message text goes after `--` so it can never become an option (found and fixed while testing). `docs/cli.md`. UNVERIFIED with a real outside agent.

### Added (B-057, B-067: skills, read aloud)
- **Skills** (Settings, Skills): write how-to instructions once ("weekly report", "research brief") and switch each on for the buddies that may use it. A buddy is told only the name and one-line description of its skills; `use_skill` reads the full text when the task fits. A skill is your own text and never grants permission. Editing keeps the last 10 versions (History, Restore). Four starter templates, in our own words, only fill the form. Plugin and marketplace installs are not part of this.
- **Read a reply aloud** (speaker button under each reply, voice choice in Settings, General): uses the Mac's own voices; code blocks, links and markup are not read, long replies are read in part. Nothing is sent anywhere. `apps/mac/scripts/speech-selftest.sh` checks the text cleaning.
- Tests: `skills.test.ts` (8); core suite passes. UNVERIFIED: the audio itself, and the Skills page by eye.

### Added (B-061, B-064, B-065: vault, backups, memory import)
- **Vault** (Settings, Data): save a login once (name, website, user name, password). It is encrypted with AES-256-GCM, the key is a separate 0600 file, and no message ever carries the value back. Agents get `vault_list` (names only) and `vault_fill`, which types the value into the open page through the browser: refused unless the page is the saved site (subdomains yes, look-alikes like `github.com.evil.io` no), asks every time, and the value is never in a tool result. Every tool result is also scrubbed of any stored value. Replaces the old "Saved logins" design note.
- **Encrypted backup and restore** (Settings, Data): one file (`.belaybackup`) with buddies, notes, rooms, routines, reminders, reports, connectors and the vault; scrypt plus AES-256-GCM; password of 12 or more characters. Agent sign-ins, sockets, the browser profile and attachments are never included. A restore checks every path stays inside Belay's folder, keeps what it replaces in `restore-undo/`, sets files to 0600, and asks you to restart.
- **Bring memories in** (Settings, Data): paste another assistant's memory export or a CLAUDE.md/AGENTS.md; each line becomes a suggestion in the buddy's Notes tab (duplicates skipped, 20 per paste). Nothing is kept until you accept it and nothing in the text is obeyed.
- Tests: `data.test.ts` (15); core suite 514 pass. Found and fixed while testing: a restore over an existing file kept its old, looser permissions; a path with a doubled slash passed the path check. UNVERIFIED: a real login through a real browser, the Mac pages by eye.

### Added (B-062: Library page)
- **Library in Base camp** (rail item "Library", also in the command palette): **Reports** lists what your buddies saved, reads one as plain text (never rendered or run), copies it, shows it in Finder, deletes it after a second click. **Reminders** adds one in plain words ("in 20 minutes", "tomorrow at 9", "weekdays at 8:30"), shows what is waiting and what already fired, snoozes 10 minutes, deletes.
- **A reminder shows one macOS notification** when it is due. The permission is asked the first time one fires, never at launch; if it is off the Dock icon bounces instead.
- Built with 0 warnings. UNVERIFIED: not looked at on screen, and the notification was not seen firing.

### Added (B-060: everyday assistant tools)
- **Web research, reports and reminders for agents** (`belayd`, `docs/assistant-parity.md`). Three new reaches on Belay's tool server, each with its own switch in Settings, Agents, "What agents can reach":
  - **Web:** `web_search` and `web_fetch` read public pages as text. Only http(s) to public addresses (loopback, private, link-local and `.local` names are refused, and every redirect is checked again), 2 MB and 15 s caps, results wrapped as untrusted, and the user is asked once per chat.
  - **Reports:** `write_report`, `list_reports`, `read_report` save md, html, csv, txt or json into Belay's own Reports folder. Names are flat and never overwritten; nothing leaves that folder.
  - **Reminders:** `set_reminder` ("in 20 minutes", "tomorrow at 9", "weekdays at 8:30"), `list_reminders`, `cancel_reminder`. A reminder only notifies; it survives a restart, and a sleep tells you once.
- Protocol (additive): `reminders.*` and `reports.*` messages; `web`, `reports`, `reminders` join the tool reaches.
- Tests: `toolkit.test.ts` (13); core suite 499 pass. UNVERIFIED: the search page against the live site, a real agent using the tools, the Mac switches by eye. Not built yet: the Reports and Reminders pages and the notification in the Mac app (B-062).

### Added (B-052: Codex chat)
- **Codex in chat mode.** belayd drives the user's own `codex app-server` (JSON-RPC over stdio) behind the same `agent.send/stop/approve` surface as Claude Code: streamed words and thoughts, command/edit/tool rows with diffs, the plan, a context meter, resume by thread id, Stop (refuses a waiting card, then interrupts), and every command or file-change request as an approval card that only your answer settles. Modes are Ask first, Auto-accept edits and Read only; "never ask" and full access are not offered and no bypass flag is used. Models and their effort levels are read from Codex's own `model/list`. Protocol: new `plan` agent event. Mac: Codex joins the agents that can chat (Settings, Agents), and a plan shows as one updating row. UNVERIFIED live: tested against a fake process using frames Paradev recorded (MIT, read-only reference); Codex is not installed on the dev Mac.

### Added (belay command line tool, B-053, ADR 0037)
- **`belay` command** (`docs/cli.md`): `status`, `agents list`, `workspaces list|create|archive`, `send`, `wait --until settled|blocked`, `--json` everywhere, distinct exit codes (settled 0, blocked 3, timeout 4, not running 5, not allowed 6). It speaks protocol v1 over the 0600 socket (new additive `cli.*` messages), prints no secrets or message text, and fails with a clear message when Belay is not running. Create, archive and send always ask first (a card in the workspace, or a dialog for create); no answer is a no. `wait` reads the real session state and never answers a card.
- Built by `build-core.sh` and shipped in the app bundle; Settings, General, Command line links it into `~/.local/bin` only when you click.

### Added (B-050: project page and scripts)
- **Project page in Base camp.** Press a project's header in the sidebar (every project now has one, even with nothing live in it): mark (emoji or letters, never an image), base branch, default agent, branch prefix, four script slots (install, setup, run, teardown), and the project's workspaces. Save and Revert appear only when something changed. New workspace uses the project's base branch and default agent.
- **`.belay/config.toml` in a repository** (`install`, `setup`, `run`, `teardown` or `archive`, `ports`; strings or lists; also under `[scripts]`) is read and shown, never run on its own. The page shows an approval card with the exact commands; "Allow these scripts" approves that text for that project, and any change to the file asks again. A script you wrote on the page replaces the repository's for that step. Symlinks leaving the repo and files over 64 KB are ignored.
- **Scripts run in a terminal you can watch.** A new worktree workspace opens a "setup" terminal that runs install then setup; archiving runs teardown first (up to a minute; a failure does not block archiving). Run starts only when asked (`workspace.script.run`). Local workspaces (your own folder) never run scripts. Automation-made workspaces run setup too; race and helper-made ones do not yet.
- Protocol (additive): `ProjectSettings`, `RepoConfig` on `Project`; `workspace.project.settings`, `workspace.project.trust`, `workspace.script.run`. Branch names now follow the project's prefix. Tests: `projectpage.test.ts` (fake repo, real socket, real terminals). The Swift mirror of the schema is still hand-written (no codegen exists yet).

### Added (issues as tasks, B-055, ADR 0038)
- **belayd issue sources**: GitHub issues through your own `gh` (no token read by Belay) and Linear through a personal API key kept in a private 0600 file and never returned. List and filter by assigned to me, status, project; read one issue with its comments. Protocol `issues.*` messages. Tests use a fake `gh` and a fake Linear. UNVERIFIED against live GitHub and Linear.
- **Issues page in Base camp** (rail item "Issues"; Tasks already means buddy tasks): sources and projects in the sidebar, issue list with source, status, assignee and labels, a calm detail with comments, Start workspace, and a "started from" row in the workspace panel. Empty, error, offline and not-signed-in states are one line and one action. Built with 0 warnings; not run against live services.
- **Start workspace from an issue**: a worktree named from the issue, linked back to it; the first prompt carries the issue as marked untrusted data and only an asking mode (ADR 0011).

### Added (command palette)
- **Command palette** (B-005): ⌘K opens a centred, quiet palette in Home. Fuzzy search over workspaces, buddies, rooms, races, automations, settings pages, agents and models, and actions (new workspace, start a race, show or hide the list, close the tab, open in your editor, show in Finder, open in Terminal, review changes and commit). Recent items first; arrow keys move, Return acts, Esc closes; VoiceOver reads each row and the result count. Pages join it through `PaletteRegistry.register(source:)` without touching the palette. Matching and ranking are pure and tested by `apps/mac/scripts/palette-selftest.sh`. ⌘K no longer jumps to the sidebar search field.

### Added (terminal splits and tabs, B-051)
- **A Terminal tab in the workspace panel** with tabs and split panes. New terminal ⌘T, split to the right ⌘D, split below ⇧⌘D, close the pane ⌘W, step tabs ⇧⌘[ and ⇧⌘], step panes ⌥⌘← and ⌥⌘→ (they work while a terminal has the keyboard, so nothing is taken from the rest of the app). Drag the line between panes to resize. The focused pane is bright, the others a little dimmer; no pane titles. Up to six shells per workspace (the existing limit).
- **Remembered.** belayd keeps each workspace's arrangement (`terminal.layout.get/set`; the shell app draws it and belayd stores it as an opaque string, so no layout logic moved into the core) and the shells stay in the PTY daemon, so quitting Belay and opening it again brings back the same tabs, splits and output. Shells an agent opens get a tab of their own; shells that ended or were closed leave the arrangement.
- **Activity tab** lists the workspace's shells as rows that open the Terminal tab (a shell has one view, not two). The panel widens to 520 pt when you open the Terminal tab.
- Protocol: `terminal.layout.get/set`, `terminal.layout.result`, and `terminal.opened` (the answer to `terminal.open`, with the new shell's id). Tests: `layouts.test.ts`, a socket round trip, and layout rules in `apps/mac/scripts/terminal-selftest.sh`.
- Fixed: a terminal inside a split drew over, or under, its neighbours (the dirty rectangle was the whole container's); it now draws only inside itself.
- No timers and no animation at rest: the view draws when bytes arrive; while the tab is open it asks belayd for the list of shells every 3 s, and an unchanged list redraws nothing.

### Added (pull requests page)
- **Pull requests page** (B-054): "Pull requests" in the Base camp rail lists your open PRs and the ones waiting on your review across every project on GitHub, through your own `gh`. One quiet row each: title, project, number, age, and two chips (checks, review state); click a row for its checks. **Review** opens the PR into the same Changes tab and review comments as your own work (so "Send to agent" works): Belay fetches the PR head (inbound only, nothing is sent), makes a review workspace whose diff is the whole PR, and next time reuses it. PRs made by a workspace link back to it. Empty, offline, signed-out, no-`gh` and no-GitHub-project states each say one line with one action. Lists: Mine, To review, From workspaces.

### Added (parity plan)
- **Paradev parity and launch checklist** (`docs/paradev-parity.md`): section-by-section gap list against Paradev, where Belay is ahead, what makes the harness better than the terminal, and what remains before launch in every stream. New tickets B-050 to B-059 in `docs/STATE.md`.

### Added (rooms, buddy notes, connectors)
- **Rooms** (B-044, ADR 0036, `docs/rooms-notes-connectors.md`): several buddies in one thread. Messages route to the addressed buddy's own agent session (`@name`, `@all`, else the lead); typed handoffs between buddies are shown in the room with a hop limit, no self-handoff, a rate limit and the run limit; approval cards appear in the room; mute or remove a member. Rooms in the rail and sidebar.
- **Notes** (B-045): each buddy keeps small notes you can add, edit, pin and delete in a Notes tab. They go into its prompt within a token budget as your own data, never as permission. A buddy can only suggest a note (`remember`); you keep, edit or dismiss the card.
- **Connectors** (B-046): Settings, Connectors. Add MCP servers by command or URL, env stored in a private file and never shown, per-buddy switches, a probe that lists tools, templates only (UNVERIFIED). Passed to Claude (`--mcp-config`) and ACP agents with Belay's own MCP server; every connector tool asks first and is marked untrusted. "Saved logins" is a design note only.
### Added (session bus, B-016 and B-017; ADR 0035)
- **Vendored four Paradev files (MIT)** for the session bus: status model, hook event mapping, marker-based hook merge, and the hook script (read for its rules).
- **Sessions from agents you start yourself.** `belayd --hook <agent> <event>` is the `belay-hook` shim: it forwards a hook's JSON over a 0600 Unix socket (`agent-hooks.sock`) and always exits 0, silently, when Belay is not running. It finds the socket at call time and ignores events from another harness. A session store with Paradev's status model (idle, review, working, failed, permission; review is cleared once seen) is fed by Claude Code and Codex hooks.
- **Answer from Belay (off by default).** When on, a Claude Code permission question is held on the socket so you can allow or deny it from Belay. Timeout, a closed hook, the agent moving on or Belay stopping gives no decision; only your answer can allow, and a deny carries only your words.
- **Hook installer with a diff.** Preview the exact change to `~/.claude/settings.json` or `~/.codex/hooks.json`, install only if the file is unchanged since you looked, and uninstall cleanly. Your own hooks are never touched; the file is left alone if it is not plain JSON.
- Protocol: `sessions.list/seen/dismiss/answer/hold`, pushed `session.updated/removed`, `hooks.status/preview/install/uninstall`. 72 new `belayd` tests (241), including the shim as a real process against a real socket.
- **Mac app:** Base camp's sidebar shows "On your Mac" (real sessions, status dot, what it asks, click to bring its terminal forward); the notch's Agents page gets an "On your Mac" widget; the Dock badge counts asking, finished and failed sessions; Settings → Agents has the hook controls (Install, Repair, Remove, each showing the exact diff first) and the "Answer from Belay" switch. Allow and Deny appear only while a question is held. 10 more widgets self-test checks.
### Added (B-022: race agents on one prompt)
- **Race in Base camp.** New workspace, pill "One agent / Race": pick 2 to 5 contenders (agent and model each), one prompt box, optional check command. The race page has live columns (state, clock, files, +/-, check result, Open chat, Pick winner, Stop all) and a Compare tab with every touched file, overlap flags and side-by-side diffs against the base; tick files to take them into the winner. Races list in the sidebar. 12 new self-test checks.

### Added (B-022: engine side)
- **Races in `belayd`** (`race.create/list/status/compare/diff/pick/stop`, protocol v1 additive, `core/packages/protocol/src/races.ts`). One prompt, 2 to 5 contenders; each is its own worktree on the same base commit with its own branch `belay/<title>-<n>` and its own agent session (any installed agent, model and account; the same agent twice is valid). Contenders start together under the existing agent limit: extras queue, are started one at a time as slots free (also when other chats hold the slots), and never exceed `agent.limit` (the manager now re-checks the limit after its engine check).
- **Per-contender state** from the agent's own events: queued, working, needs you (its approval shows in its own chat as today; nothing is ever answered for you), done, failed (with the agent's words), stopped; elapsed time, files changed, +/- lines against the base commit (committed and uncommitted work together). Cost and context are in the schema but null: no agent event carries them yet (UNVERIFIED).
- **Verify command** (optional, typed by you on the race form): run with `sh -c` in each contender's own worktree after it finishes, with a time limit (default 120 s, up to 900), API-key-like variables removed, output tail kept.
- **Compare view model:** files per contender, which contenders touched each file, overlap, and whether overlapping files ended identical; any contender's diff against the base.
- **Pick:** keeps the chosen contender; optionally copies chosen files from other contenders into it by `git checkout <their branch> -- <file>` (the winner's own work is first saved as a snapshot commit, so nothing is overwritten for good); every other contender is stopped, saved as a commit on its own branch and archived with the existing guards (inside the managed root, no `--force`); one that cannot be removed safely is kept and reported. Branches are always kept. Never pushes. **Stop all** cancels queued and working contenders.
- Race records persist in `races.json` (0600); after a restart a contender that was still going comes back `stopped`, never silently restarted. 16 new `belayd` tests (185).


### Added (automations, B-043)
- **Automations** (ADR 0034), after Paradev's: a prompt for your own agent plus a trigger. Base camp rail item "Automations": list, create/edit sheet (prompt, where it works, agent and model, trigger, limits), on/off switch, Run now, run history with the agent's last message, files changed and "Open workspace", and the webhook address with secret reveal and copy. Schedules take plain language ("weekdays at 8:30", "every 2 hours", "mon, wed, fri at 5pm") or a cron line, with a catch-up choice for a Mac that slept.
- **Triggers:** schedule, webhook, file changes (debounced, `.git` and `node_modules` ignored), git (new commit on a branch or new tag, polled every 30 s), and Run now. Provider events (GitHub, Slack, Linear, Sentry, email) are matched by event type and filters from the same webhook; nothing goes through a cloud service.
- **Safe by construction:** a run never gets a mode that skips questions; a question shows as needs-you; the webhook is a 0600 Unix socket (`agent-hooks.sock`) with a per-automation bearer secret and a 256 KB cap; everything a trigger carries reaches the agent as a marked, untrusted block that cannot grant permission. One run at a time per automation, a daily cap, overlap skip or queue.
- Engine: `automation.*` protocol messages, `belay-trigger` CLI (`core/packages/belayd/src/trigger-cli.ts`), 76 more `belayd` tests.
### Added (B-023: stage, commit, push, pull request, merge and review)
- **Changes tab, after Paradev's.** A checkbox per file stages or unstages it (the index only, your files are never touched); the commit box commits just the ticked files and refuses when none are ticked. Under it a **Push / Create PR / Merge** row and a **pull request chip** ("#12 open, checks passing, approved") that opens to the list of checks.
- **Every outward step is a card.** Push, create a pull request, merge and close each show a card with the exact command and what it does, and run only when you press its button. The agent's `git_push` and `git_pr` tools make the same card (marked "the agent asked") and can never answer it. The core refuses the answer if the branch moved after the card was shown, if the card expired (10 minutes) or was answered once already (ADR 0005, 0011).
- **`gh` is optional.** With `gh` installed and signed in, Belay creates (title, description, draft), views, merges (merge, squash or rebase) and closes the pull request, always as argument arrays. Without it, "Create PR" becomes "open GitHub's compare page" (a card too); merging says it needs `gh`. The pull request is polled every 30 s only while the Changes tab is on screen, and only changes are pushed.
- **Review.** Click a line's numbers in a diff to leave a comment; comments are kept by Belay (`reviews.json`, 0600), not on GitHub, with resolve, reopen and delete, a count per file, and a list. **Send to agent** turns the open comments into one message to the workspace's agent through the normal chat path.
- Protocol (additive, v1): `workspace.stage`, `workspace.action.propose/answer` with `.pending/.done`, `workspace.pr.status/watch`, `workspace.review.*`, `onlyStaged` on `workspace.commit`, `staged`/`unstaged` on each changed file. Tests: `belayd` now 186 (the git flow ones use temp repos, a local bare origin and a fake `gh`), 8 more in the Swift self-test. Real GitHub is UNVERIFIED (tests use a local bare origin and a fake `gh`).

### Added (a real terminal view, B-013 part 2; no third-party package)
- **The Activity tab's terminal is a real terminal now.** Colours (16, 256, truecolor), cursor movement, scrolling regions, the alternate screen (vim, less, htop and an agent's own TUI draw and restore properly), wide characters, 2000 lines of scrollback (scroll wheel, Shift-PgUp/PgDn), selection with copy, paste (bracketed when the program asks), arrow, Home/End, PgUp/PgDn, function and Ctrl keys, Option as Meta, application cursor keys, and basic mouse reporting (Shift bypasses it to select). The size follows the card and the shell is told (`terminal.resize`). An ended shell prints its exit code on its own screen.
- Built from scratch in `apps/mac/Sources/Belay/BaseCamp/Terminal/`: a pure emulator model (`TerminalEmulator.swift`), key, paste and mouse encoding (`TerminalInput.swift`), and the AppKit view (`TerminalView.swift`: CoreText runs, only changed rows redrawn, no timers, no cursor blink). The Activity tab no longer polls terminal text.
- Test: `apps/mac/scripts/terminal-selftest.sh` (pure logic, no Xcode): SGR, cursor, erase, scroll region, alt screen, wide characters, sequences cut at every byte, a recorded vim-like redraw, keys, paste, mouse.
- Not yet checked on screen: looks, typing feel, idle CPU (see `docs/STATE.md`).

### Added (engine for a real terminal view, B-013 part 1)
- **Raw terminal stream.** `terminal.attach` sends what a shell has shown so far (escape codes kept, so an emulator can redraw it), then every byte as it arrives, until `terminal.detach` or the connection closes; `terminal.resize` tells the shell the view's size, so full-screen programs (vim, htop, an agent's own TUI) can lay themselves out. Works for shells owned by the PTY daemon too. The Mac view that draws it is not built yet (it needs a terminal-emulator package).
- 1 more `belayd` test (211).

### Added (always allow, B-042)
- **"Always allow" on approval cards.** A tool card gets a third answer, "Always allow: running git status" or "editing files in this workspace", and the next matching use goes through without a card. It is narrow on purpose: file edits inside the workspace folder, and plain commands (no pipes, redirects, substitutions, chaining or paths outside the folder) from a short list of read-only and build commands (`ls`, `grep`, `git status/diff/log/add/commit`, `bun/npm test/build`, `swift build/test`, ...). Pushes, deletes, other programs, the web, other tools and plans are always asked, and a made-up "always" answer is refused.
- **Take it back.** Activity tab → "Always allowed here" lists each rule with an × to ask again. Rules are per workspace, kept in Belay's own 0600 file, never in an agent's settings.
- Fixed: several questions at once were showing only the last; they queue now, and a helper's question shows in its parent's chat.
- Engine: `agent.rules`, `agent.rule.remove`, `rules` event; 9 more `belayd` tests (210).

### Added (a replacement for the terminal: commands, files, pictures, context, sessions, voice, shells that stay)
- **Slash menu.** Type `/` in the box: the commands and skills Claude Code has in that folder (asked of the CLI itself, no model call), plus Belay's own `/clear` (fresh session), `/resume` (pick an earlier one) and `/stop`. Anything else, such as `/compact` or `/context`, goes to the agent as typed (verified: it answers locally).
- **`@` files.** Type `@` for a fuzzy list of the folder's files and folders (git's own list); a pick becomes an attachment.
- **Attachments.** The paperclip, drag and drop, and paste. Pictures go to the agent as pictures, every file is also named so the agent can open it; pasted bytes are saved under Belay's own folder (0600).
- **Context meter.** A ring and a percent beside the model, from the CLI's own `get_context_usage` and `get_session_cost` after every turn; click it to compact.
- **Sessions.** Each conversation keeps its sessions (Belay's own record, never `~/.claude`) with their words; the Sessions button switches, "New session" starts fresh.
- **Open a tool row** to see the command and its output, an edit as a diff, or a write.
- **Plans and questions.** An `ExitPlanMode` card shows the whole plan with "Approve and start" or "Keep planning"; the agent's `AskUserQuestion` becomes a card per question with its options (verified live).
- **Shells that stay.** Terminals now live in a separate PTY-owner process (`belayd --ptyd`, 0600 socket, 200 KB replay each) that outlives the app; the next launch adopts them with their output and variables (tested: a shell started by one `belayd` was adopted by the next). You can open and type in your own terminal from the Activity tab, with ^C.
- **Voice.** A microphone button (⌘⇧D) turns speech into text with Apple's on-device model; if that model is missing it says so instead of using a server. The first press shows macOS's permission prompts.
- **Your Mac.** Settings shows whether Accessibility and Screen Recording are on (reading only), a banner appears in Base camp while an agent holds a lease, and **Esc takes the Mac back** from anywhere.
- Engine: `agent.commands`, `agent.files`, `agent.context`, `agent.sessions`, `agent.session.use`, `terminal.open/write`, attachments on `agent.send`, `detail` on tool events; Bun sockets now send whole replies (`drain`). 201 `belayd` tests (was 189).
- **Not verified live:** attachments with a real picture, voice (needs the permissions), the Mac tools and Esc (need the permissions), paste of a picture with ⌘V (SwiftUI's paste hook), and the Activity tab on screen.

### Added (agent tools: helpers, terminal, browser, git, the Mac)
- **Belay's tools for agents**, after Paradev's CLI and MCP (`docs/agent-integration.md` §11). Every agent Belay starts is handed a small MCP server (`belayd --mcp`, stdio, one token per session, over a 0600 socket) with these reaches, each switchable: **helpers** (`spawn_agent`, `wait_agent`, `read_agent`, `message_agent`, `stop_agent`, `list_agents`: a helper gets its own worktree and branch, inherits the parent's mode and never a mode that skips questions, five at once, two levels deep, and `wait_agent` reads real session state: idle, working, or blocked on your answer); **terminal** (real PTY shells owned by `belayd`: open, send, read, wait, run; credentials are not inherited; risky commands always get a card); **browser** (your Brave/Chrome/Chromium/Edge with its own profile, driven over CDP: open, read, click, type, screenshot, console, eval; new sites and scripts ask; page text is marked untrusted); **git** (status, diff, local commit free; push and pull request always ask); **computer** (screenshot, click, type, key, scroll, open app, only under a 10-minute lease you start, off by default; UNVERIFIED live until the Mac's permissions are granted).
- **The rope is inside each tool.** A card says exactly what will happen; "Allow for this chat" is yours to give and is forgotten on restart; Stop refuses every waiting card and ends a lease; nothing is ever allowed on a timer.
- Protocol: `tools.config.get/set`, `terminal.list/read/close`, `browser.view`, `computer.revoke`, `tools.activity`; `Workspace.parent` for lineage.
- Spike answer (B-012): Bun hosts PTYs itself (`Bun.spawn` with `terminal`), so no separate PTY daemon is needed for agent terminals.
- **In Base camp:** a new **Activity** tab in the workspace side panel shows the helpers an agent started (working, needs you, done; click to open), its terminals with live text, the browser tab it is driving as a picture, a **Take back** button while it holds a Mac lease, and a feed of what its tools did. Helpers carry a small arrow in the sidebar. Settings → Agents → **What agents can reach** switches each reach on or off (the Mac is off until you turn it on).
- Verified live with real Claude Code: it ran `terminal_run` after a card, and started a helper that wrote a file, then joined it with `wait_agent`, each with its own card. Found and fixed on the way: Bun's `socket.write` can send only part of a large reply, which hid every tool from the agent (now resumed on `drain`, also on the main `belayd` socket).
- Tests: 189 in `belayd` (was 182), including a real PTY, a real headless Chromium against a local page, and the MCP shim as a real process.

### Added (several accounts per agent, Paradev's composer)
- **Accounts** (ADR 0032, `docs/agent-integration.md` §14). Run Claude Code (or Codex) under several logins, as Paradev does: an account is a folder (`~/.claude-work`) the agent's own CLI is pointed at (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). Settings → Agents → Claude Code shows a card per account with its own 5-hour and weekly meters, "Default for new chats", a menu (refresh, sign in again, rename, forget), "Add an account" (opens the agent's own sign-in in Terminal and notices when it succeeds) and "Found on this Mac" (folders named like profiles; only the names are read). A chat can use any account (the model panel lists them when there are several); a different account is a new session. Belay never reads a credential: it asks each account's own CLI. Forgetting an account keeps its folder. Checked: an empty `CLAUDE_CONFIG_DIR` reports signed out while the default reports Pro.
- **The model panel, after Paradev's composer.** One pill (model, effort in grey) opens a panel with a search field, favourites (stars), the five best models, "Show all N models", and the **effort slider card**: the level in words, a stepped track with a dot per level and a white thumb you drag; the agent is told when you let go. This replaces the bars meter.
- Engine: `accounts.*` and `account` on `agent.send`; 9 more `belayd` tests (169).

### Added (agent layer, phase A2b: finish chat)
- **Talk to a buddy directly.** A buddy's own chat used to answer "No agent is picked": chat only ran inside workspaces. It now runs through your agent in the buddy's own folder (`Application Support/Belay/buddies/<id>`, never inside one of your projects), with the same approval cards and Stop.
- **Chats survive a restart.** `belayd` keeps what you and each agent said (`chats.json`, 0600, 300 lines per thread) and replays it when a conversation opens (`agent.history`).
- **One model dropdown, one effort meter.** The box lists only the active agent's models: its five best (your recent ones first), then "Show all N models", then "Change agent in Settings…". Which agent answers new chats is chosen once in Settings → Agents (the old agent pill is gone, so the box has room). **Effort** is a row of rising bars (like a signal meter) beside the model, shown only for models that list levels; Claude Code starts with `--effort` and a change restarts the process on the same session (UNVERIFIED live).
- **Settings → Agents:** "Agent for new chats", "Agents working at once" (1 to 16), and **Your own agents** (name and command, Refresh, Remove).
- **Your own ACP agents** in the engine: `agents.custom.add/refresh/remove/list`. Belay runs the command once, checks it speaks ACP, reads its models and modes from `session/new`, and stores only name and command. Shell syntax is refused; the agent keeps your environment (its own keys).
- **Run limit** (`agent.limit`, 1 to 16, default 6) changeable at runtime.
- Tests: 160 in `belayd` (was 148).

### Changed (look)
- **Sidebar: Sessions and Projects.** Alive work (needs you, working) is listed first under SESSIONS with "N working of 6"; every project follows under PROJECTS with a folder-plus button.
- **Settings: grouped and searchable** (Personal, Notch, Agents and workflow, System) with a search that also matches words like "model" or "quota".
- **Send button** is readable disabled (grey disc, grey arrow) and ready (white disc, dark arrow); one component for the box and the conversation.
- **Window is less rounded.** The empty toolbar was what made macOS round the window by 26 pt. Without it the window is rounded by about 16 pt, the buttons are placed level with the tabs, and the cards use 16 − 6 = 10 pt, still concentric.

### Fixed (window corners, tooltips)
- **Concentric corners.** The window's own corner measures about 26 pt on macOS 26, and the cards inside it sat 6 pt in with 10 pt corners, which left a wedge of frame at each window corner. The cards are now concentric with the window, so the band between card and window is an even width all the way round (`BC.windowRadius`, `BC.inset`).
- **Tooltips can no longer leave the window.** A hover label used to be centred under its control, so the long ones next to the window buttons ran off the left edge and were cut. Labels are now drawn by the window's top layer and placed by `TipGeometry`: beside or under the control, flipped to the other side or above when there is no room, slid along the edge as a last resort. Six self-test checks pin it.
- Under the hood: `ModelRanking` (which few models a picker shows first) and its seven self-test checks.

### Added (agent layer, phase A2: talk to an agent)
- **A buddy's chat is real.** Under the prompt in the new-workspace box and in every conversation: **agent, model and mode** pills filled from what each agent reported (Claude Code: its models and six modes, Plan included; OpenCode: its models, Build and Plan), and send. The reply streams in, tool calls show as rows (a live dot while running), and a tool request is an **approval card**: nothing runs until you answer Allow or Don't allow. **Stop** ends the turn and refuses a waiting card. The conversation resumes later. Full access asks for confirmation each time you pick it.
- **Worktree or Local.** Local works in the project folder itself on its current branch, with no new worktree; archiving a Local workspace never deletes your folder.
- **Under the hood** (ADR 0031): `agent.send`, `agent.stop`, `agent.approve`, `agent.event` and `agent.refused` in protocol v1; an agent manager in `belayd` (one session per workspace, at most 6 turns at once, API keys removed, session ids kept); Claude Code driven as your own `claude` over stream-json with `--permission-prompt-tool=stdio`; any ACP agent driven over stdio (OpenCode wired; your own ACP agents plug into the same adapter, adding one in Settings is B-039). Menus scroll when a list is long (46 models).
- **Checked live on this Mac:** real `belayd` and real Claude (Haiku) in a scratch repo: the card appeared before the file existed, Allow wrote it, Plan mode applied on the next turn, Stop ended as cancelled and the session kept working; in the real window the tool row and the card rendered as designed. ACP verified up to session setup, `set_config_option` and the error path; a real ACP prompt could not be run (OpenCode's free quota is used up), so that path is covered by an agent that follows the ACP spec. 31 new tests (148 total).

### Fixed (core not running, tooltips)
- **"Belay's engine isn't running" when you open the app by hand.** Only `run.sh` started belayd (by passing `--core-dir`); opening `Belay.app` from Finder or the Dock passed nothing, so a dev build had no engine and Agents, projects and workspaces did nothing. A dev build now records where `core/` is (`BelayCoreDir` in its Info.plist) and starts belayd itself. When the engine can't start, the page says why and has Retry.
- **Tooltips** on the rail and every icon button: a label beside the control after 0.4 s (the system one waited 1.5 s).

### Changed (agents move into Settings)
- **Agents live in Settings → Agents, not the sidebar.** Installed agents are normal rows with plan, version and how full the 5-hour window is; agents that are not installed are dimmed with only their install actions. Pick one for its detail under a breadcrumb (Settings / Agents / Claude Code): plan and usage, models (folded after 5), modes, sub-agents.

### Added (agent layer, phase A1: see your agents)
- **Agents page** (first built as a Home rail item, now Settings → Agents): every coding agent on the Mac with its sign-in, plan, **real plan usage** (Claude Code: the 5-hour and weekly windows with reset times, bars that turn warning at 80% and danger at 95%), every **model** with its effort levels (grouped by provider, long lists fold), every **mode** (ask first, auto-accept edits, plan, auto review, don't ask, full access) with the flag that selects it, sub-agent names and signed-in providers. Not-installed agents show the install command and their modes. Refresh asks the agent again.
- **How it reads them:** `engines.insight` (protocol v1, additive) makes `belayd` ask each agent's own CLI. For Claude Code that is two control requests over its stream protocol, with no model call, no hooks, no MCP servers, no session left behind, API keys removed and an empty folder; the email and organisation it returns are dropped. OpenCode answers `auth list` and `models`. Nothing is read from credential files (ADR 0004, 0030). Agents that cannot say show "not reported" and why.
- 21 new `belayd` tests (117 total) and 10 new Swift self-test checks. Checked live on this Mac: Claude Code 2.1.326 (Pro, 14 models, usage windows) and OpenCode 2.4.1 (46 models); `opencode acp` answered an ACP `initialize`.

### Docs
- `docs/agent-integration.md` (revised): phases A1 to A7, your own ACP agents, how usage is read and what was verified, buddy reuse and naming, terminal/browser/Mac reach behind the rope; ADR 0030. First version: how Paradev, T3 Code (read from source, MIT) and dusk bot (study only, own words) reach an LLM: all drive the vendor's own signed-in CLI (Claude Agent SDK on the user's `claude`, `codex app-server` JSON-RPC, ACP), none proxy a subscription. Covers the user's-subscription question, approval-mode mapping per engine, and Belay's order of work (B-014, B-015, B-019, B-028).
- `docs/feature-matrix.md` (Paradev, T3 Code, dusk bot, Claude desktop vs Belay, why switch, what not to copy), `docs/roadmap.md` (phases P1 to P14 including the computer-lease permission model and accessibility for normal users), `docs/STATE.md` (ticket board and handoff). `docs/status.md` refreshed for the standalone app; `AGENTS.md` links the three new docs.

### Fixed (resize, menus, widgets page, names)
- **Resize:** the sidebar and the side panel have draggable edges with a minimum and maximum (double-click resets, sizes persist and are in Settings → Home). Dragging anywhere but the title bar no longer moves the window.
- **Menus:** they now open beside the control you pressed (the old measuring left them at the top-left); they open upward when there is no room below.
- **Notch widgets settings** rebuilt: page chips, a small grid of the page's widgets with size badges, and one inspector for the picked widget, instead of the same row repeated for every widget.
- "Base camp" is now just **Belay** (open actions, window menu) and **Home** (Settings section).

### Changed (frontend pass: menus, Settings, title bar)
- **Our own menus:** a floating list drawn by the window root (never clipped), used for the Ask/Task switch, the new-workspace pickers, Open in… and every dropdown in Settings. No more system pop-up menus.
- **New Settings page:** a list of sections down the side (General, Base camp, Notch, Notch widgets, Notch appearance, Agents, Privacy, Keyboard, About), grouped cards with Belay's own switch, slider, segmented control and dropdown. Every old option moved over. New Base camp options: roomy lists, sidebar width, chat text size, +N −N in the list, preferred editor, open Base camp at launch.
- **Title bar:** the list toggle now sits level with the window's buttons and the tabs (taller title bar, content no longer pushed down by the safe area).

### Added (a standalone app, ADR 0028)
- **Belay is a normal Mac app:** Dock icon, a real menu bar (so copy and paste work everywhere), Base camp opens at launch and from the Dock. **Settings are a page inside Base camp** (rail gear, ⌘,), and there is a **Smart notch** switch at the top of General: off hides the notch and stops its hover polling and audio tap.
- **DMG:** `apps/mac/scripts/make-dmg.sh` builds `Belay-<version>.dmg` with `belayd` compiled into the app, so nothing else needs installing. Ad-hoc signed until the Apple Developer Program exists (`docs/prerequisites.md`).
- **Chat parts after chatcn:** code blocks with Copy and a fold, Copy under messages, suggestion chips, a 720 pt column, 15 pt prose.
- **Fixed:** the list toggle overlapped the first tab; a wide tab bar or side panel pushed content past the window (the window is now sized by you, tabs scroll, and the side panel tucks away when the window is narrow); tabs for removed buddies or workspaces are dropped; the "Working" shimmer cost 22% CPU (now a still dot); the notch's live preview covered the Settings page (off by default).

### Added (workspaces, belayd)
- belayd runs real git workspaces like Paradev's: add a project (repo), make a workspace (a worktree on its own `belay/<title>` branch under `~/.belay/worktrees`), read its status and diff, commit locally, archive. Never pushes. Persisted to `workspaces.json`; 12 new tests. API in `core/WORKSPACES.md`.

### Added (Base camp, rebuilt as Paradev's workspace with the buddy cast)
- **Base camp** (menu bar item, ⌘B, or the new button in the open notch's band): a title bar with tabs, a rail (Workspaces, Buddies, Tasks, Routines), a project-grouped workspace list (Needs you, Working, per project, Settled), and the conversation with a side panel.
- **Real workspaces:** the new-workspace screen makes a git worktree on its own branch through belayd and sends your prompt to the buddy you chose. The side panel opens the worktree in Finder, Terminal or your editor, starts your own `claude` or `codex` in a Terminal there, commits locally, and shows the changes with real diffs. The conversation shows the buddies this one made (lineage).
- **Buddy page:** two-line buddy list like dusk bot, profile with Details, Tasks and Routines (switches pause a routine). Approvals are a lettered A / B card in the thread.
- A window per workspace or buddy; debug flags `--basecamp`, `--open-workspace <id>`, `--buddy <id>`, `--workspace-window <id>`, `--buddy-window <id>`, `--new-workspace`, `--changes` (with `--buddies-demo`).

### Changed (buddies are unlimited, ADR 0027)
- The notch keys buddies by name, not by character: the new-buddy form offers all 15 faces, suggests the next free name from that character's pool (sprout, then bramble, clover...), and the crew can be any size.
- belayd no longer caps the crew at 8 or allows one buddy per character: make as many as you like; a character may repeat under a new name.

### Added (plan)
- `docs/paradev-analysis.md`: what Paradev does, what to take, where it is weak. `paradev` added to `refs.lock` (MIT).
- `docs/workspace-plan.md`: combined plan for notch, buddy workspaces, mobile, USPs and build order. ADR 0027 accepted: buddies are unlimited named multi-agents with their own chat; free now, sign-in and paid plans later.
### Changed (skills)
- Project skills trimmed to `belay`, `belay-design`, `dusk-feel`, `swiftui-macos`, `frontend-design`; removed `agent-browser`, `codebase-design`, `improve-codebase-architecture`, `dxe-apple-native-ui`, `verification-before-completion`.
- Installed `ship-loop`, `work-habits`, `grill-me` from skills-kit (symlinks).

### Fixed (review pass)
- belayd no longer dies on an unhandled error in one request or a due routine: the request gets an error reply instead.
- Blank goals are refused for tasks and routines; finished tasks are dropped oldest first past 200 so the core can't grow without bound.

### Changed (expanded is a workspace, not a bigger panel)
- **Expanded now shows more, not bigger** (`docs/notch-research.md`, from reading Perch, Avo and DynamicNotchKit): a page rail
  with every page named (and a badge where something waits on you), four grid columns instead of two so two wide widgets share a
  row, and a "needs you" bar on every page. Compact keeps the glance with dots at the bottom.
- **Agents, expanded:** crew, conversation, and a right column with two tabs: **Tasks** and **Schedule**. Schedule runs a goal
  daily, on weekdays or hourly; each time it comes round the core makes a task for the buddy, which waits for your OK to its
  plan. Routines live in `belayd` (`crew/routines.ts`, tested): missed runs collapse into one and nothing runs by itself.
- **Full is a whole row** at any column count (it was fixed at three columns).
- **The menu bar icon is monochrome** (a template image, like other menu bar icons), with beepo's eyes cut out.


### Added (buddies you make, tasks, your own pages, beepo)
- **Buddies are made by you** (ADR 0026). The crew starts as beepo alone. Press + to make one: pick a face, name it, say what
  it does, and choose how far it may reach (Look, Errands, Hands). A buddy you made can make up to three more, never with more
  reach or freedom than it has, and the notch says "made by …". Buddies message each other and share a notebook, in the open.
  The rules are in `belayd` (`crew/registry.ts`, `talk.ts`) with tests.
- **Tasks.** The composer's Task chip sends a goal. Nothing runs until you approve its plan. Spending or sending asks every
  time; paying is yours (Belay never types card or bank details); every task has step, time and money limits; a money goal
  with no limit is refused; **trading is off**. A Tasks widget on the Agents page shows each task and what waits on you.
  The engine runtime that plans and runs steps isn't built yet, so a real task stops at "planning" and says so.
- **Your own pages.** Edit widgets now has a page name you can change, a remove button (its widgets move to a neighbour) and
  a + to add a page, up to eight.
- **beepo is the logo** in the menu bar and the app icon (`scripts/make-icon.sh`), as it already was in the notch.

### Changed
- **Pagination is at the bottom:** small dots, the current page a longer pill; the page's name sits beside the logo.
- **Notes moved onto Day** (weather and calendar side by side, notes beneath), so no page is a single thin row. Existing
  layouts are reset once to the new defaults.
- Hidden-widget chips in the editor scroll sideways and show their full names.


### Changed (layout and paging pass)
- **Pages slide.** Pages now sit side by side and move as one strip: the page follows your fingers one to one, then
  springs to rest, committing past a fifth of the page or on a flick. Tabs and ⌘[ ⌘] slide the same way. Before, a swipe
  nudged the page 40 pt and then swapped it with a fade. Ends rubber-band; reduced motion cross-fades.
- **Page tabs replace the dots:** each page's own symbol, the current one in a pill, with the shortcut on hover.
- **Rows fill the panel.** A row that doesn't use every column stretches its widgets across it, so no hole sits beside a
  wide widget (the order and sizes you chose are unchanged).
- **Agents page:** the chosen buddy is named in its chip, the composer is a visible field with its send button in place,
  and Routines has a header with the next run.
- **System widget:** values no longer clip ("7.6 GB fr…"); the disk row reads FREE and every value column lines up.


_Docs: widget-hub, ui-inventory, status and open-questions updated for ADR 0023 and the hover rules._

### Fixed
- **Page swipe no longer gets stuck:** the page change was a blur-replace over the whole scrolling page on both the leaving and arriving view, with a `matchedGeometryEffect` whose ids exist twice while the old and new page overlap, and the panel height changed outside the page's animation. It is now a plain fade and 24 pt slide, no matched geometry, and the panel height springs in the same transaction. If the end of a swipe never reaches the panel (the pointer drifted onto another window), the page settles after 0.35 s of silence instead of staying displaced and faded. Checked with synthetic phased scroll events and frame bursts of the panel window; a real trackpad is UNVERIFIED.
- **The notch no longer closes while you use it:** it used to close the instant the pointer was 6 pt outside the panel (Close after leaving defaults to 0), so a swipe, typing in Notes or dragging a card could close it as the panel changed height. Now the area around the panel has 20 pt at the sides and 28 pt below, the tallest recent height keeps counting for 1.2 s, scrolling or a key press holds it open for 1.5 s, a held mouse button (drag) or unsaved typing in Notes holds it open, and a genuine leave waits at least 0.3 s whatever Close after leaving says. Pure rules with self-tests. Debug: `--trace-input`.

### Added
- **Buddies on the notch (Phase 2, demo data):** a new Agents page (last, shown only once buddies exist) with two widgets. **Buddies:** small shows one buddy and what it is doing; wide is the compact form (roster strip with state dots, the last reply, a one-line composer); full in the expanded panel puts the roster beside the thread, with tool steps as status rows and a speaker label on hand-offs. **Routines:** goal, schedule in words, time to the next run, pause and resume. Working turns a buddy's eyes live green; nothing loops at rest. Measured: 0.3% CPU and 37 MB with the page open, 0.0% and 19 MB closed. Until belayd is connected the data is sample data, loaded in memory only by `--buddies-demo` and marked "DEMO". Self-tested ordering, wording, roster strip, thread tails and routine countdowns.
- **belayd crew core (Bun):** protocol v1 crew messages (zod), the routine scheduler (daily, every, once, event; next run and missed runs with an injected clock, short lowercase descriptions) and a deterministic name router ("willo, find...", "@sprout @pip ..."). 14 `bun test` tests. No socket, runtime or tsc run yet.
- **Engines: use your own subscription through the vendor's CLI (ADR 0025, modelled on how dusk bot does it, none of its code):** Settings → Agents now lists Claude Code, Codex, Cursor, Antigravity and OpenCode as belayd found them, with version and state ("Signed in · claude.ai · pro"). Status is read from the CLI's own status command (`claude auth status --json`, verified on 2.1.311: 112 ms), never from credential files, with a timeout; an engine with no verified status says "can't tell". **Sign in** opens the vendor's own login in a visible Terminal window (Belay never sees the code, password or token) while belayd re-reads status every 2 s for up to 5 minutes (Cancel stops it) and the row turns signed in by itself. A missing CLI shows its install command with Copy; Belay runs no installer. API-key variables are removed from every engine's environment so a stray key can't bill instead of your plan. "Signed out" with a stripped session environment reports "can't tell" (found: Claude Code says signed out without `USER`).
- **belayd socket and link (protocol v1):** newline-delimited envelopes over a 0600 Unix socket in a 0700 folder (never deletes a file that isn't a socket); `ping`, `engines.list`, `engines.signin`, `engines.cancel`, pushed `engines.updated`. The app starts belayd with `--core-dir <core/>` (run.sh adds it unless `BELAY_NO_CORE=1`), and belayd exits when the app does (no orphan, checked). Debug: `--core-probe` prints what the shell decoded and quits. 38 bun tests.
- **Decisions:** ADR 0024 (positioning "one rope for every AI on your Mac", build order) and 0025 (engine sign-in); ADR 0022 accepted.
- **Product vision:** `docs/product-vision.md` (positioning "one rope for every AI on your Mac", five USPs, adapter tiers, Belay as an MCP server so any agent can ask the notch or delegate to a buddy, how subscriptions work through the user's own CLIs, flows, risks, build order with the session bus and rope first). A recommendation, not yet an ADR.
- **Docs:** `docs/buddies.md` (design spec: cast, compact vs expanded, chat, reach tiers, routines, build order) and `docs/buddy-pointers.md` (pointer anatomy, human-like motion, overlay engineering, safety, tests; written for Phase 6, nothing built).

- **Widget cards fill their row:** a card beside a taller neighbour now stretches to its height instead of sitting short. `--enable-widget` can be repeated.
- **Layout freedom (ADR 0023, supersedes ADR 0019's packing rule):** each widget has a size you choose: **small** (one column, its tile form), **wide** (two) or **full** (three, a whole row when expanded). The notch lays widgets out in your order and leaves them as arranged: no pairing, no promoting a lone tile, no always-wide widgets, so any layout is possible (including rows that aren't full). Defaults and your existing layout look as before (migrated once). Set the size with a tap on a card in edit mode, right-click → Size, or Settings → Widgets → Size. Every widget has a small and a wide form (Now playing and Calendar gain compact forms; Notes shows 2, 3 or 5 notes by size). Cells have a minimum height so a card never collapses.
- **Expand adds room, not size:** expanded is now a third column of the same width, so more widgets fit on a page; widgets keep their size (artwork no longer grows). Debug: `--expanded` and `--span <kind>=<1|2|3>` (this run only, nothing saved).
- **Roll widget (Now page, off by default):** flip a coin or roll a D6 or D20 with one click; a chip cycles the mode, the wide card lists the previous results. System random numbers, in memory, no network, nothing ticks. The logic is self-tested with a seeded generator (range, coverage, a fair coin).
- **Moon widget (Now page, off by default):** a small disc showing tonight's phase, its name, how much is lit, and when the next full or new moon is (wide). Pure date math from the mean synodic month (about half a day accurate): no network, no location, no permission, one redraw an hour while visible. Drawn as seen from the northern hemisphere. Self-tested on real new, quarter and full moon dates.
- **Keep awake widget (Now page, off by default):** one click keeps the Mac and its display from idle-sleeping (the public IOKit power assertion behind `caffeinate -d`, no permission), for 30m, 1h, 2h, 4h or no limit (one chip cycles them), and stops by itself at the end. Shows "Until 15:40" so nothing ticks; never starts without a click; released when you stop it or quit Belay. Pure logic has self-tests.
- **System widget (Now page, off by default):** CPU (overall and a tiny bar per core), memory used with pressure, disk free, network down/up, battery (level, charging, time to empty or full) and a one-time "Apple M4 · 10 cores · 16 GB" line. Public APIs only (Mach host statistics, `sysctl`, `getifaddrs`, IOKit power sources, URL resource values), no permission, no network. Samples every 2 s (disk and battery every 10 s) only while the card is on screen, so a closed notch or another page does no work. Pure logic (wrap-safe deltas, byte and rate text) has self-tests.
- **Calendar widget (Day page) and "meeting soon":** the next 3 timed events in the next 24 h with the calendar's colour, time range, a countdown on the first (live green within 5 min) and a Join button when a Zoom, Meet, Teams, Webex, Whereby or Around link is found (event URL, location or notes). EventKit, read-only; the system prompt appears once, only when you click **Show events** (never at launch or hover); write-only and denied show an Open Settings card; a free day hides the widget. The closed notch shows a video or calendar glyph and "5m" … "now" from 5 min before to 1 min after the start, ranked above music, from one scheduled wake-up (Settings → General → Live activities → Upcoming events). Debug: `--calendar-demo` (sample events, in memory).
- **Weather widget (Day page):** temperature now, today's high and low, and when rain starts ("Rain from 15:00" / "Dry until 02:00") for a city you search in Settings → Widgets → Weather (Open-Meteo, CC BY 4.0, no key, no Location permission; units automatic, °C or °F). One request, only while the Day page is visible and the forecast is older than 30 minutes; a kept forecast shows `OFFLINE`, one older than 3 h on a dead network takes no space; "Open-Meteo" link on the card. Debug: `--weather-city <name>` (live, never saved).
- **Notes widget (Notes page) and capture shortcut:** one field captures and searches (Return saves, typing filters case- and accent-insensitively, Esc clears then closes); newest first, 3 notes (5 expanded) with age, hover for Copy and Delete, Undo for 4 s, `NOT SAVED` if the write fails. Plain JSON at `~/Library/Application Support/Belay/notes.json`, written atomically, read the first time the page shows, capped at 5,000; a damaged file is moved aside, never overwritten. **⌃⌥N** opens the notch on Notes with the field focused (Carbon hotkey, no permission; closes after saving; toggle and "taken by another app" message in Settings → Widgets → Notes). Debug: `--notes-file`, `--notes-capture`.
- **Stopwatch widget (Now page, off by default):** ready, running and paused states; lap and pause, or reset and resume; elapsed ticks once a second only while visible, paused and laps show hundredths; wide form lists the last three laps. The closed notch shows the stopwatch glyph and elapsed minutes while it runs and nothing higher (music, timer) is live; toggle in Settings → General → Live activities → Stopwatch. In memory only. Debug: `--start-stopwatch`, `--demo-stopwatch`, `--enable-widget <kind>` (this run only).
- **Jarvis roadmap:** `docs/jarvis-roadmap.md` (phases 1–7: polish pages and widgets, buddy core, chat and Agents page, routines, connectors, Mac control, voice layer; state, rules and Phase 1 handoff for agents without chat context) and ADR 0022 (proposed). Phase 1 found that Clock, Stopwatch, Notes, Weather and Calendar are specified but not built; status and docs map updated to say so.
- **Pages in the open notch:** the open notch shows one page at a time (Now, Notes, Day; empty pages are skipped, a single page shows no dots). Two-finger swipe follows the fingers with resistance (at most 40 pt), commits past 60 pt, springs back, and gives a little at either end (no wrap); momentum and vertical scrolls never turn a page. Dots in the band, ⌘[ ⌘] ⌘1–4 and Esc while the panel is key, VoiceOver adjustable dots. Reduced motion: no follow, cross-fade only. Pages that are taller than the room scroll vertically (no scrollbar, edges fade) instead of clipping widgets, and the panel stays within 60% of the screen. Debug: `--page-limit <pt>`, `--cycle-pages`. The swipe and the fit are pure logic with self-tests.
- **Widget hub spec:** `docs/widget-hub.md` and ADR 0021. The open notch becomes pages (Now, Notes, Day; Agents at A1) you swipe between, each packed like before; clock with time zones, smart timer, stopwatch, notes, weather (Open-Meteo, city only, no Location) and calendar (EventKit, asked once) are specified with every state, permission and CPU budget. The UI inventory records the clock and weather as owner overrides.
- **Buddies in the Mac app:** `BuddyView` draws any buddy in either style at any size (16–256 pt checked), from art generated out of `brand/buddies/buddies.json`: smooth as vector paths, pixel as cells with anti-aliasing off (nearest neighbour, whole-cell motion). Moods: idle, blink, look left/right, hover, sleep, happy (^ ^ and one hop), all ≤ 280 ms, nothing at rest, reduced motion honoured. Debug: `--buddies [mood]`, `--buddies-cycle`.
- **Logo (temporary):** beepo replaces the mark in the notch's brand slot (its own purple; eyes turn live green from A1) and in Settings → About, where hover lifts it, a click blinks and a double-click hops. App icon and menu bar icon unchanged for now.
- **Buddies:** 15 buddies in two styles, traced from the owner's reference sheets (`brand/buddies/`). Smooth: vector SVGs with silhouette IoU 0.993–0.997 against the sheet. Pixel: each sprite's grid recovered and sampled cell by cell, faces redrawn on the grid, SVG + lossless PNG (IoU 0.953–0.993; the sheet's own grid drifts). Eyes are separate parts for blink, look, sleep and a happy ^ ^ with a hop. `comparison.png` shows reference beside ours for all 30; `preview/index.html` plays every animation; `tools/run.sh` rebuilds it all.
- **Research:** competitive landscape, evidence of pain, technical feasibility, verdict, market growth (`docs/`).
- **Product:** concept and hero moment, full ecosystem spec, locked v0.1/v0.2/v0.3 feature list, 2-week build plan, launch plan.
- **Engineering:** tech stack, architecture, open-source reuse and AI-subscription rules.
- **Decisions:** ADRs 0001–0007 (`docs/decisions/`).
- **Reference repos:** pinned in `refs.lock`; `scripts/fetch-refs.sh` recreates `refs/`.
- **Vendoring:** `scripts/vendor.sh`, with a licence gate, pinned-commit check and SHA-256 provenance.
- **Vendored (verbatim, in `third_party/`):**
  - Perch (MIT): hook server and installer, terminals, notch geometry, live status, notch state machine.
  - Clicky (MIT): push-to-talk monitor, on-device speech provider, overlay window.
  - Avo (MIT): Spotify control, dictation waveform.
  - OpenMausBot (Apache-2.0): secret redaction.
- **Licensing:** `THIRD_PARTY_NOTICES.md`, MIT `LICENSE`.
- **Agent context:** `AGENTS.md`, `CLAUDE.md`; `CONTRIBUTING.md`.
- **Skeleton:** monorepo folders (`apps/mac`, `apps/web`, `core/packages/*`, `rules/`, `e2e/`), each with a README mapping it to features and vendored sources; root Bun workspace manifest.

- **Decisions:** ADR 0008 (source-available projects such as dusk bot are inspiration only) and ADRs 0009–0011 (Crew hub and tool surface, runtimes and turns, taint tracking).
- **Crew spec:** `docs/crew.md`, the engineering design for Belay's sub-agents (Belay, Lead, Porter, Tempo, Scout, Sketch). Folded into `features.md` (section K), `features-final.md` (v0.2/v0.3), `architecture.md` (CrewService) and `AGENTS.md` (rules 8–9).
- **Vendored:** OpenMausBot `server/group-exec.ts` (Apache-2.0), process-group stop for crew members.

- **Claude Code skill:** `.claude/skills/belay/`, a project skill with rules, live repo state, playbooks (commit, feature work, vendoring, decisions, crew), references (docs map, glossary, open questions) and `scripts/verify-repo.sh` (licence, provenance, ADR-index, changelog and credential-path checks).

- **Convert spec:** folded into `features.md` (section L), `features-final.md` (v0.2: L1–L5; v0.3: L6–L9), `architecture.md` (ConvertService), `crew.md` (Porter's `convert` tools) and the skill's references.
- **Convert spec:** `docs/conversions.md`, local file conversion (drop-on-notch wheel, Finder right-click, voice, Porter) across images, documents, PDF, audio, video and archives, grounded in a smoke test of the macOS built-in converters.

- **Decision:** ADR 0012 (converters: built-ins first, permissive bundles only, GPL-family tools detected, never shipped).

- **Decisions:** ADR 0013 (SwiftPM + bundle script instead of XcodeGen) and ADR 0014 (own notch window; supersedes 0007).

- **Mac app v0.0 prototype** (`apps/mac`): our own notch panel and spring-animated notch shape with hover open/close and haptics; compact wings (climber, battery or equalizer); open panel with clock, Music/Spotify now playing and controls, Wi-Fi, battery, volume and a Convert drop-zone placeholder. Builds with SwiftPM and the Command Line Tools; idle CPU measured at 0.0%.

- **Vendored:** OpenMausBot `DESIGN.md` (Apache-2.0), the upstream design rules behind the dusk bot look; basis for Belay's own design rules.

- **Design rules:** `docs/design.md` (adapted from OpenMausBot's Apache-2.0 design rules; feel references from Aria's and dusk bot's public sites) and the `belay-design` Claude skill with an anti-slop review gate.

- **Features:** M (launcher and clipboard, competing with Raycast), N (screenshot auto-copy and peek), O (settings and appearance), added to `features.md` and `features-final.md`.

- **Mac app:** notch redesigned to `docs/design.md` (tokens, Aria-style rows, no plates or gradients); **screenshot auto-copy** (N1); **Settings window** (O1: general, appearance, screenshots, AI-account detection, about).

- **Themes (ADR 0015):** every visual token comes from a user theme. Fonts (any installed), text size, status style, colours, solid or glass surface, roundness, width, density, row order and visibility, and motion speed, blur and bounce. Four presets; save, export and import as JSON; live preview while Settings is open. Subtle blur reveals and blur swaps.

- **Open and close delays:** Settings → General has two sliders, 0–1 s, both instant by default. Replaces the fixed 0.35 s close delay and the open-delay presets.

- **Exact-fit closed notch (default):** the closed shape is exactly the hardware notch (measured: 208 × 37 pt, x 856–1064 on a MacBook Air display), with no side wings or top flares. A live activity (screenshot copied) briefly widens it, then it snaps back. "With info beside" in Settings → Layout restores the climber, battery, time and equalizer wings. The canvas is larger so wide or tall themes and their shadow never clip.

- **Live activities (Dynamic Island style):** while music plays, the closed notch widens with album art and live bars (keep, brief or off). Short alerts for screenshot copied, charging, low battery and Wi-Fi online/offline. A jelly spring and blur swap on each new activity or track.
- **Open panel:** the header moves into the band beside the camera; Now playing becomes a hero card with real album art (Music via AppleScript, Spotify artwork URL), a seekable progress bar with elapsed/remaining time, and centred controls.

- **Prerequisites:** `docs/prerequisites.md`, a checklist of what only the human can do (installs, permissions, Apple Developer Program, naming, legal questions, broker accounts, launch accounts).

- **Trading agent design:** `docs/trading.md` and ADR 0016. Non-custodial, the model only proposes, deterministic risk engine, rope-card approvals, paper first, kill switch. Blocked on legal review.

- **Features P and Q:** live activities and system HUD (inspired by DynamicNotch, Boring Notch and NotchNook: ideas only, no GPL code) and the trading agent, added to `features.md`; `features-final.md` gains a "Built so far" table and P/Q phasing. `mediaremote-adapter` (BSD-3) pinned in `refs.lock` for any-app now playing.

- **Product-designer agent:** `.claude/agents/product-designer.md`, a reusable subagent that owns UI/UX polish and Claude Code skills setup.

- **Fixed:** opening the notch could launch Spotify (or Music). `tell application` starts an app that isn't running, and the position, artwork, seek and controls calls used the last-known player without checking. All player AppleScript now goes through one guard (checked in Swift and inside the script), and a player is forgotten the moment it quits.

### Changed
- **Spike A0: GO.** A minimal `belayd` and `belay-hook` on Bun held a Claude Code permission request for 20 s, then denied it and steered Claude. Steering works only when it is the user's own words, quoted and attributed (ADR 0020). Bun pinned at 1.4.5.
- **`docs/status.md`:** the product report: what is built, how, quality numbers, what is unverified, how we work, and the corrected next steps (A0 spike → A1–A6, then Crew). AGENTS.md now points new sessions there first.
- **Open with Hover or Click** (General → Notch): click mode catches clicks only on the notch itself. **Open Belay at login** (General → Startup) via macOS Login Items. The open haptic now fires only on hover.
- **Expand / compact:** a band button widens the open notch by 180 pt (up to 640), gives every widget its full layout and grows the album art; remembered between launches. Room for agents and Crew later.
- **Battery** is read when macOS reports a power change, not every 30 s; Macs without a battery never wake for it. Removed dead code (`NotchSwitch`, the old advanced-settings flag).
- **`docs/performance.md`:** budgets for every state, the measured numbers, the debug flags and the eight rules that keep Belay fast. Launch time is logged (`app.belay.mac:perf`): ~60 ms of our own setup.
- **Open/close:** the hosting view no longer recomputes its size every frame, and the panel moves as one unit while the shape springs. About 3 ms of CPU per frame during a transition (120 Hz budget: 8.3 ms), 0.0% at rest. Debug `--cycle-open` measures it.
- **Screenshot copied** is two wings again, no line under the notch: a copy icon on the left, a green check that draws in on the right.
- **Settings → General → Performance:** Automatic (saves energy in Low Power Mode), Save energy (30 fps, no blur) or Smoothest (display rate, 120 Hz on ProMotion), with a live readout of Belay's own CPU and memory.
- **Music bars, ~8× cheaper:** drawn by Core Animation layers on a display link instead of 30 SwiftUI updates a second. Levels pass from the audio queue through a lock, not `@Published`; the link parks itself when the bars settle. The stereo mixdown uses Accelerate. Measured with synthetic levels (`--beat-demo`): 11–20% → ~1.9% CPU.
- **Docs:** `docs/notch-comparison.md` compares Belay with the Dynamic Island (Apple HIG) and Boring Notch (README); UI inventory updated for widgets.
- **Settings revamp:** five tabs in a pill bar (General · Widgets · Appearance · Agents · About, ⌘1–⌘5) instead of an 11-item sidebar. General gathers hover, live activities, screenshots and feel. Appearance pins a live preview, shows themes as swatches drawn in their own colours, and switches between Layout · Type · Colour · Surface · Motion. "Show advanced settings" is gone.
- **Edit widgets** is now direct manipulation: drag a card to the exact slot you want (it lifts and the others make room), − hides it, + chips bring hidden widgets back. The ↑/↓ list is gone.
- **Screenshot copied** is now a proper moment: the notch springs wider and drops a line ("Screenshot copied · ⌘V to paste") with the thumbnail and a green check that draws in.
- **Timer:** now a side option, off by default (turn it on in Edit widgets or Settings → Widgets). Pick any length with − / + or by dragging the number, instead of fixed 5/15/25/50 chips. The countdown no longer rolls its digits, which cut the open panel from ~10% to <1% CPU while a timer runs.
- **Haptics:** only the hover-open tick remains. Buttons, chips, switches, screenshot copies and timer endings no longer buzz; with the trackpad's own click they felt like a double tap.
- **Settings → Widgets:** a native list to drag widgets into order and switch them on or off (replaces the Rows section in Layout). Live activities gain a Timer switch. The preview shows the new panel.
- **Notch redesign:** the open panel is now widgets on tonal cards: Now playing (title, artist, progress and controls in one compact card), a new **Timer** (presets 5/15/25/50 min, ring + countdown, pause/stop, "Done" flash in the closed notch) and Last screenshot. The band beside the camera holds the brand slot (left) and Edit widgets + Settings (right). Edit widgets in the notch: reorder with ↑/↓, switch widgets on or off, right-click a card to move or hide it. "Not playing" and empty placeholder lines are gone; a widget with nothing to show takes no space.
- **Logo:** the Belay mark is a soft pebble pet — one body, two tall eyes (`brand/`). Same dusk/Grok/Dots pet formula (inspiration only), Belay's own climbing-hold silhouette. Live fills the eyes green. Menu bar, `BelayMark`, About and `AppIcon.icns` updated.
- **ADR 0019 + `docs/notch-widgets.md`:** the open notch becomes user-ordered widgets (Now playing, Timer, Last screenshot) packed with no gaps; widget order moves out of the theme.
- **Workflow:** every major update gets its own `<type>/<topic>` branch, merged into `main` with `--no-ff` (AGENTS.md).
- **Skills:** `dusk-feel` (ours) captures the dusk bot look the owner wants: surfaces, pills, radii, motion with SwiftUI curves, copy, and its audit method. Written from our study, with no dusk text or code (ADR 0018).
- **Skills:** `dxe-apple-native-ui` (kemiljk, MIT) for native macOS behaviour and accessibility reviews.
- **Skills:** Hallmark removed at the owner's request; `frontend-design` (Anthropic, Apache-2.0) is back, unchanged at e4bb5d9.
- **Design skills:** `belay-design` records what unfair.so, dusk bot and Aria share, in our own words. `swiftui-macos` gains Liquid Glass rules: macOS 26 APIs gated, the notch stays black, Reduce Transparency honoured.
- **Skills:** `agent-browser` (Vercel Labs, Apache-2.0) so agents can screenshot and inspect reference sites and, later, our website.
- **Skills:** `improve-codebase-architecture` and `codebase-design` (Matt Pocock, MIT) for on-demand architecture reviews. Our three edits are listed in their `SOURCE.md`.
- **Skills:** the Hallmark design plugin (MIT) replaces `frontend-design`, installed at project scope in `.claude/settings.json`. It covers web pages only; the notch follows `docs/design.md`.
- **ADR 0018** (amends 0008): dusk bot may be cloned to the git-ignored `refs/duskbot` for design study only. Never in `refs.lock`, never vendored or adapted, and what we learn is written in our own words. AGENTS.md rule 9 is updated to match.
- Hook transport moved from localhost HTTP hooks with tokens to command hooks plus a 0600 Unix socket (ADR 0006, learned from Perch).
- **Notch header:** no brand text. The open notch's header is just the time (left of the camera) and the Settings gear (right); the climber and the "Belay" title are gone.
- **Calm defaults:** a new theme shows now playing (the hero when a track is known, otherwise one line: "Not playing", with Play when a player is paused) and the last-screenshot row, which appears only after a copy. Wi-Fi, battery and volume are off by default and one toggle away in Settings → Layout; saved themes keep their rows, and applying a preset no longer replaces your rows.
- **Music bars:** the looping green equalizer is gone. While music plays, the closed notch's bars follow the player's real audio (4 bands, a small lift on each beat), in ink. Belay listens only to Music or Spotify, only while the bars are on screen, in memory only (ADR 0017). Without permission, or under reduced motion, a still glyph shows instead.
- **Purpose audit, applied:** removed the volume row and slider (Belay no longer reads or sets system volume), the Wi-Fi and battery rows, the clock in the open header, the "With info beside" closed style with its Mark/Battery/Time wings, and the charging alert: each duplicated the menu bar or had no job (`docs/ui-inventory.md` §5). Kept: now playing, last screenshot, and the music, screenshot, low-battery and "Internet lost or back" live activities. Saved themes that list retired rows still load; the rows are dropped. Belay no longer polls Wi-Fi (CoreWLAN unlinked) and reads the battery every 30 s instead of every second while open.
- **UI inventory:** `docs/ui-inventory.md`, the source of truth for every UI element (purpose, when it appears, default, interactions, states, accessibility, status), the information hierarchy, interaction and motion rules, a purpose test, and what was cut and why. Linked from AGENTS.md, design.md, README and the belay-design skill.
- **Claude Code skills:** `swiftui-macos` (ours: building and verifying `apps/mac`), `frontend-design` (Anthropic, Apache-2.0) and `verification-before-completion` (obra/superpowers, MIT) added under `.claude/skills/`, each third-party one verbatim with its licence and a `SOURCE.md`. `docs/claude-skills.md` lists them and what was skipped and why.
- **Detail pass:** tertiary text (status lines, track times) raised from 40% to 48% ink, clearing 4.5:1 on black (was 3.4:1); edge icon buttons pull out by their inset so the gear's glyph lines up with right-aligned values; the progress bar starts on the track title's column; the now-playing hero's space above and below is balanced.
- **Logo:** the Belay mark (the notch and the one point that needs you, `brand/`) replaces the climber glyph: a vector template image in the menu bar, a `BelayMark` shape for the "Mark" wing option (was "Climber"; saved choices carry over) and the About pane, and `AppIcon.icns` bundled as the app icon. The point stays still; it's reserved for "needs you" moments.
- **Settings, consistent controls:** every number is a slider with a right-aligned value and units in one 300 pt column (open and close delays read as a pair); segmented controls and menus trail-align with them; toggles are switches. Each section has a header and a Reset that appears only when it differs from its theme or default. Appearance panes start with a live notch preview (Motion adds Replay). Font menus show each family in its own face, with a live sample line under each picker.
- **Settings:** essentials first (General, Layout, Screenshots, AI accounts, About). Theme, typography, colours, surface and motion appear with "Show advanced settings" in General (remembered). "Keep the notch open while Settings is open" moved to General.

### Open (Day 1 checks)
- Bun HTTP/WebSocket on a Unix socket inside a compiled binary.
- Codex `PermissionRequest` hold time (Perch uses 5 s).
- Whether `PermissionRequest` fires in headless `claude -p`.
- Bun binary size and idle memory.
- Anthropic Commercial Terms for launching the user's own Claude Code (v0.2 Hands).
