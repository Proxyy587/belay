# 0030: Agents are the user's own CLIs and ACP agents; Belay reads their plan and usage by asking them

- **Status:** accepted (2026-11-30, owner asked for the Paradev workflow with every agent, usage and model visible). Number 0029 is reserved for accounts and plans (B-029).
- **Context:**
  - The agentic window needs engines, and the owner wants one app that shows every installed agent with its plan, usage, models and modes, and drives several at once.
  - Paradev, T3 Code (MIT, read from source) and dusk bot (study only) all run the vendor's own signed-in program and none routes a subscription. T3 Code and dusk bot also accept any ACP agent by command. See `docs/agent-integration.md`.
  - On this Mac, `claude` answers `get_usage` and `initialize` control requests in about 1 s with no model call, `opencode models` and `opencode auth list` answer, and `opencode acp` answers an ACP `initialize` (all verified 2026-11-30).
- **Decision:**
  1. **Engines are the user's own agents**: a CLI Belay knows (Claude, Codex, Cursor, Antigravity, OpenCode) or **any ACP agent the user adds by name and command**. Belay stores the name and command only and installs nothing.
  2. **Plan, usage, models and modes come from asking the agent's own CLI** (`engines.insight`, protocol v1, additive). Never from credential or session files (ADR 0004). An agent that cannot say reports `not-reported` with a reason; nothing is invented.
  3. **The probe is passive**: no model call, no hooks, no MCP servers, no session left behind, API-key variables removed, run in an empty folder, cached 30 s. Account details (email, organisation) are dropped in `belayd`.
  4. **Modes and models are the agent's own** and passed through. A mode an agent lacks is not emulated. Modes not checked on a real install are marked unconfirmed.
  5. **Default approval is Ask.** Full access is a per-thread choice with a warning.
  6. **Reach (terminal, browser, the Mac, sub-agents) is a per-buddy tier, every action through the rope** (ADR 0005, 0011, 0026).
  7. **Phases** A1 to A7 in `docs/agent-integration.md` §9. Each ends with something visible; the next starts after the user checks it. Phase A1 (the Agents page) is built.
- **Consequences:**
  - New protocol messages `engines.insight` and `engines.insight.result`; new `belayd/src/engines/insight.ts`; a new Agents page in Base camp.
  - The Claude probe depends on an experimental control request (`get_usage`). The parser keeps only what it recognises and reports `failed` otherwise; a Claude Code update can change it.
  - Launching the user's own `claude` from a free app is still the open B-028 question. It gates shipping chat mode, not this read-only page.
