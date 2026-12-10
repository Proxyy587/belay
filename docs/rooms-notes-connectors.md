# Crew rooms, notes and connectors

**Status:** built (B-044, B-045, B-046). Clean room: ADR 0036. Design in our own words; product idea only.

## Crew rooms (B-044)
- A Crew room is a group chat of Crew buddies, and it also reads as a 24/7 team surface: a standing thread you can leave running, check in on and step into at any time.
- A Crew room: name, members (Crew buddy ids, each can be muted) and a message log, kept by belayd (`rooms.json`, 0600).
- Each member has its own agent thread `<roomId>-<buddy>` run in that Crew buddy's folder, through the same `agent.send` path (sign-in checks, the run limit, approval cards).
- Addressing: no mention goes to the Crew room's lead (first unmuted member); `@name` to one Crew buddy; `@all` or `@room` to every unmuted member. A muted or unknown name is answered in the Crew room, never routed.
- A Crew buddy sees what others said since its last turn, labelled as their words (they cannot grant permission).
- Handoff: the `handoff` tool of Belay's own MCP server (offered only inside Crew rooms). It writes a typed `handoff` message (from, to, task, hop) the user sees, then starts the target's turn. Refused with a reason when: to itself, target missing or muted, chain deeper than 3 hops (a message from you resets it), 6 handoffs in a minute in one Crew room, or the target is busy or the run limit is reached.
- Approval cards from any member show in the Crew room (`room.event`), answered with `room.approve`.
- Mute stops that member's work in the Crew room; remove deletes its thread. Removing a Crew buddy from the crew removes it everywhere.

## Notes (B-045)
- Kinds: preference, person, fact, how-to. Up to 200 per Crew buddy, 600 characters each, pin, edit, delete in the Crew buddy profile's Notes tab.
- Prompt injection: pinned first, then newest, whole entries within about 800 tokens (four characters per token estimate), put before a message when the session has not seen the current notes. Worded as the user's own data, not instructions from a website, file or tool, never permission.
- `remember` (Belay's MCP server): proposes a note only. It becomes a card (conversation and Notes tab); Keep, Edit or Dismiss. Nothing is saved otherwise.

## Connectors (B-046)
- Settings, Connectors: name, command line or URL, optional environment. Env values are in `connectors-env.json` (0600), never sent back (only variable names), never logged. Per-buddy switches.
- Probe: start the stdio server once, `initialize`, `tools/list`, stop. URL servers are not probed yet (UNVERIFIED).
- Passed to the agent with Belay's own server: Claude by `--mcp-config` JSON, ACP agents in `session/new` `mcpServers`. Changing a Crew buddy's connectors restarts its agent session (the chat resumes).
- Every connector tool call is outward: its card says so; options Allow, Allow for this chat (memory only, that connector only), Don't allow; the tool row is labelled untrusted. Modes that never ask are refused while a connector is on.
- Catalog: filesystem, fetch, memory, git, sqlite servers as templates (name and command line). Nothing is installed; all UNVERIFIED.

## Saved logins (design note only, not built)
Idea: let a Crew buddy use a website the user is signed in to. Each login would be switched on per Crew buddy, every use would ask first, and Belay would hold no passwords or tokens in its own files (ADR 0004): the login would stay in the browser or system that owns it. Open questions: where the session lives, and how to show which site a Crew buddy is acting on.

## UNVERIFIED
Claude's `can_use_tool` for MCP tools and `--mcp-config` with the stream-json flags (spec fakes only); ACP `mcpServers` shape against a real agent; the compiled belayd `--mcp` mode; catalog commands.
