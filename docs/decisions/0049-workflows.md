# 0049: Workflows and orchestrate: a few buddies in a fixed order, approvals fail closed

- **Status:** accepted (2026-12-14). Builds on 0047.
- **Context:** One buddy at a time is not enough for "write, review, then ship". Anything that runs several agents must not widen what any of them may do, and must survive a belayd restart.
- **Decision:**
  - A workflow is a JSON file or a small Markdown form (`## buddy <id> as <step>`, `## approval`, `## if <step> contains X else skip N`, `## parallel` with `###` children). Step types: buddy, approval, condition (contains, equals, ok, failed; `stop` or `skip N`) and parallel (up to 8 buddy steps). Unknown steps, duplicate ids, forward `{{ref}}`s and bad levels are refused when the file is read. `{{step}}` in a prompt is replaced by that step's output.
  - Each buddy step runs in its own thread (`wf-<run>-<step>`), in its buddy's home folder, at its buddy's level. A step's `level` can only lower it, never raise it. The safety floor (0047) applies at every level.
  - An approval step is a normal `cli.approval` card. A no, a timeout or nobody there fails the run, and the next step never starts. Starting a workflow or spawning workers also raises a card first; no answer is a no.
  - `belay orchestrate spawn|wait|result` start and read single workers; the same tools are in `belay mcp`.
  - State is saved after every change to `workflows.json` (atomic, 0600). On restart finished steps stay finished, a step that was running starts again, and a waiting approval is refused and asked again with a fresh card. Shutdown is never recorded as the user's no.
- **Consequences:** Cancelling a run does not close an open approval card; it is refused when it times out. Only fake agents were exercised (UNVERIFIED against a live `claude`).
