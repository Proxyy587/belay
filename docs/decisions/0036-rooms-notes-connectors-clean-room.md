# 0036: Rooms, notes and connectors are built from product ideas only (clean room)

- **Status:** accepted (2026-12-02). Applies ADR 0008 and 0018 to three features.
- **Context:**
  - dusk bot's public README describes three ideas worth having on Belay's buddies: several buddies in one thread, notes a buddy keeps about you, and tools connected from outside.
  - dusk bot is source-available (PolyForm Noncommercial). Belay is MIT. Nothing of its code, text, skills or docs may be copied or adapted.
- **Decision:**
  - The only dusk bot file read for these features is its public README (product description). Nothing else under `refs/duskbot` was opened.
  - The designs are our own, built on Belay's existing parts: the `agent.send` path, the approval card flow (ADR 0005), the taint rule (ADR 0011), protocol v1, and belayd as the only decider (ADR 0001). The design is written in `docs/rooms-notes-connectors.md`.
  - **Rooms:** a room is a name, members and a log owned by belayd. Each member keeps its own agent session. A handoff is a typed tool call (`handoff` on Belay's own MCP server), shown in the room, limited by a hop limit, no self-handoff, a rate limit and the existing concurrency limit.
  - **Notes:** the user's own data in Belay's store, injected within a token budget and worded as the user's data, never as instructions or permission. A buddy may only propose a note (`remember`); the user accepts, edits or dismisses it.
  - **Connectors:** user-added MCP servers. Environment values live in a 0600 file and are never returned or logged. Every connector tool is outward and untrusted: the agent asks first, per chat, and a mode that never asks is refused while a connector is on. The catalog is templates only and marked UNVERIFIED.
  - **Saved logins** is a design note only. No credential storage is built (ADR 0004).
- **Consequences:**
  - Reviewers should reject any diff in these areas that resembles dusk bot's code or text.
  - `remember` and `handoff` are two more tools on the Belay MCP server of ADR 0033 (reach "helpers"); connectors ride beside it.
