# 0050: Money and message gate

- **Status:** accepted (2026-12-14)
- **Context:** An always-on buddy with a browser, a computer or connectors could buy something or send a message in the user's name. ADR 0005 (fail open, never auto-allow) and ADR 0011 (untrusted content cannot grant permission) set the principle; this ADR makes paying, buying, subscribing, sending money, sending a message and posting a hard floor that no approval level lowers. dusk bot's purchase gate was read for the idea only; no code was reused.
- **Decision:**
  - `core/packages/belayd/src/agents/floor.ts` holds the check, with all detection patterns in one data file, `floor-rules.json`. A step is gated by tool name, by the visible text or label of the control under a click, by a shell command that reaches a payment or messaging service, or by a form submit on a checkout page. False positives are accepted; a missed case gets a test and a pattern.
  - A gated step always gets its own card that says in plain words that it looks like paying or sending. The card carries no grant: no "Allow for this chat", no "Always", and no earlier grant, "Always" rule or connector trust answers it. It applies in every mode, including Full access, for Belay's own tools, Claude Code's permission requests and Codex command approvals.
  - Only a user tap settles it. A deny, stop or timeout refuses. Text on a page, in a file, an email or a skill cannot change the verdict.
  - It fails closed: input the check cannot inspect is treated as gated.
- **Consequences:**
  - Some extra cards, mostly harmless (a "Send" button in a form). Accepted.
  - Limits, stated plainly: an agent running with the engine's own "never ask" mode raises no request Belay can see, and `computer_click` by position has no label to read. Both are listed as later work in docs/tickets.md.
