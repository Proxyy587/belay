# How agents plug into Belay: the methods Paradev, T3 Code and dusk bot use

**Written:** 2026-11-30. **Why:** the agentic window (chat with a buddy that really works) needs an engine. This page answers three questions: how do these apps talk to an LLM, what happens when the user has a Claude or ChatGPT subscription (or neither), and what Belay should do.

**Sources and confidence**
- **T3 Code** (MIT): read from source with `gh` on 2026-11-30, `pingdotgg/t3code` @ `main` (docs `permission-modes.md`, `internals/01_architecture.md`, `internals/03_providers.md`; code `apps/server/src/provider/*`, `orchestration-v2/Adapters/{Claude,Codex}AdapterV2.ts`). Commit not pinned: pin it before vendoring anything.
- **Paradev** (MIT): `docs/paradev-analysis.md` (read at `d58c017`). `refs/paradev` is empty on this Mac; its claims are second-hand here.
- **dusk bot** (PolyForm Noncommercial, study only, ADR 0008/0018): `refs/duskbot` docs and driver headers, written below **in our own words**. No code, text or structure is copied.
- Anything not read or run is **UNVERIFIED**.

---

## 1. The short answer

**None of the three apps sends your subscription to an API. They all run the vendor's own program on your computer and let it do the talking.**

- The user installs Claude Code (or Codex) and signs in **in that program**, once, the way Anthropic or OpenAI intend.
- The app starts that program as a child process, sends it prompts, and reads back a stream of events (text, tool calls, approval requests).
- The model call, the login, the token refresh and the billing all stay inside the vendor's program. The app never needs to know a password or token.
- That is also the only route Anthropic allows for a subscription (ADR 0004).

So for your question "I don't know whether the user has an Anthropic subscription": **Belay doesn't need to guess. It asks the program.** `claude auth status --json` already answers it (built and verified in `core/packages/belayd/src/engines/catalog.ts`): signed in or not, sign-in method, and plan. No Claude subscription is fine: the user picks another engine (Codex, Cursor, Gemini, OpenCode, a local model, or an API key).

## 2. The four ways an app can reach a model

| # | Method | Who uses it | Subscription works? | Belay stance |
|---|---|---|---|---|
| A | **Terminal mode**: run the real CLI in a PTY, watch it with hooks, type keys into it | Paradev (terminal mode) | Yes, it is the user's own CLI | **Yes.** Already planned (`belay-ptyd`, B-016, B-020) |
| B | **Drive the CLI headless**: spawn it as a child, talk a structured protocol over stdin/stdout | T3 Code and dusk bot (Claude via stream-json or the SDK; Codex via `app-server` JSON-RPC); Paradev chat mode | Yes, the CLI is signed in | **Yes. This is the agentic window** |
| C | **ACP** (Agent Client Protocol): any CLI that speaks it over stdio | T3 Code (generic registry), dusk bot (custom engines), Paradev | Whatever the CLI is signed in to | **Yes, as the catch-all** for Cursor, OpenCode, Gemini, etc. |
| D | **Call the model API yourself** with a key, or a vendor-approved plan login | dusk bot (own tool loop for key providers and "Sign in with ChatGPT"); T3 Code (optional managed Codex over OpenAI's token sharing) | Only where the vendor approves it | **Later**, API key and local model first |

**Not a method, a trap:** reading `~/.claude` or the Keychain, reusing a vendor's client ID, or imitating the vendor's client headers to use a subscription outside its CLI. dusk bot's own research notes that tools doing this need disguises and that providers detect and ban it. Belay never does this (ADR 0004, grep-enforced).

---

## 3. T3 Code (MIT, read from source)

**Shape.** A server process owns everything that touches the machine: provider processes, terminals, git, checkpoints, state. Web, desktop and phone are thin clients over typed RPC (`01_architecture.md`). This is the same split as Belay's `belayd` and Swift app.

**Claude.**
- Uses the **Claude Agent SDK** (`@anthropic-ai/claude-agent-sdk`) and points it at the user's own `claude` binary with `pathToClaudeCodeExecutable` (`ClaudeProvider.ts`, `Drivers/ClaudeExecutable.ts`). So the SDK is a typed wrapper around the real CLI.
- Sign-in state comes from the SDK/CLI account info (`subscriptionType`, `apiKeySource`, auth method), shown as a label like "Max plan" or "API key". T3 does not read credential files.
- Each thread has a session id; a later turn passes `resume: <session id>`. A turn can be interrupted (`query.interrupt()`).
- Approvals: T3 installs a `canUseTool` callback in every mode, so it sees every tool request, then maps its four modes onto Claude's own `permissionMode`: Supervised → `default`, Auto-accept edits → `acceptEdits`, Auto → `auto`, Full access → `bypassPermissions` (`ClaudeAdapterV2.ts`, near lines 3869 to 3944). If Claude refuses a mode (for example bypass as root or disabled by settings), T3 falls back to a safer one.

**Codex.**
- Spawns `codex app-server` and speaks **JSON-RPC** to it through a generated client (`effect-codex-app-server`): `thread/start`, `thread/resume`, `turn/start`, steer, interrupt (`CodexProvider.ts`, `CodexAdapterV2.ts`).
- Modes become Codex policies, per turn (`codexRuntimeModeTurnDefaults`): Supervised = `untrusted` + read-only sandbox; Auto-accept = `on-request` + workspace-write; Auto = `on-request` with an automatic reviewer; Full access = approvals off + `dangerFullAccess`.
- Sign-in state comes from running Codex itself; the error text tells the user to run `codex login`.
- T3 also offers an **optional managed Codex** that uses OpenAI's "Sign in with ChatGPT" token sharing (scope `chatgpt.tokens.use.direct`, loopback OAuth, tokens in T3's own secret store). That is OpenAI's sanctioned route for open-source local apps, not a workaround.

**Everything else.** A generic **ACP** adapter for any compliant agent, with the rule "strict spec, no per-vendor hacks; if the agent deviates, ask the vendor to fix it". Cursor, OpenCode, Grok, Antigravity and others go through it or small dedicated drivers.

**Rules worth stealing** (`03_providers.md`, design only):
1. UI and orchestration read **declared capabilities**, never provider names.
2. **Never fake a permission mode.** Offer only modes the provider enforces; an unsupported stored mode falls back to Supervised.
3. **Health checks are passive.** A status probe must never start MCP servers, run hooks or open a login.
4. **Honest capabilities:** turn off fork, rollback, steering or subagents where the provider lacks them.
5. **Checkpoints use hidden git refs**, so snapshots add no commits to the user's branch; reject a revert if the provider cannot roll back its conversation.
6. Quota and rate-limit errors are their own class (`usage_limit`, with reset time).
7. A run is "completed" when the provider turn ends; checkpointing and PR sync settle afterwards as separate steps, so the UI does not look busy.
8. Strip ambient credentials an instance did not configure; route state by provider **instance**, not driver type.

**Defaults.** T3's default permission is **Full access**. Belay's will be **Ask** (rope, ADR 0005).

---

## 4. Paradev (MIT, from `paradev-analysis.md`)

- **Never proxies model calls.** It is a workspace around CLI agents.
- **Terminal mode:** the real CLI runs in a PTY owned by a separate daemon that survives app restarts; hooks report state (working, needs permission, failed, review).
- **Chat mode:** a `HarnessAdapter` per agent (Claude Agent SDK, Codex RPC, generic ACP) streams typed events (messages, tool calls, plans, approval requests, subagents as nested tool calls), journaled so a session can be replayed. The event schema uses loose objects plus an `unknown` fallback so old clients never break.
- **Weak spot for us:** agents launch with approvals **off** (`--dangerously-skip-permissions` and friends).
- The agents also drive the app back through its CLI and MCP (`agents wait`), which is what Belay's `belay.delegate` copies in idea.

---

## 5. dusk bot (study only, our words)

**Two layers.** An *engine* is either a vendor CLI the app drives, or the app's own tool loop calling an API.

**Claude.** Runs the unmodified `claude` CLI in headless streaming mode (JSON events both ways, prompt on stdin), **one retained process per conversation**, resumed by session id after idle. It passes the CLI's own permission mode for the turn. The sign-in check is `claude auth status --json`, and only an explicit "not logged in" counts as signed out: a timeout or odd output means "unknown", never a guess.

**Billing awareness.** Its own notes record that a stray `ANTHROPIC_API_KEY` in the environment makes the CLI bill per token ahead of the subscription. So it labels each account **subscription** or **metered**, and strips other vendors' keys from every child's environment. Belay already does the same (ADR 0025 §4).

**Sign-in.** The app runs the CLI's own `auth login`, shows the link or device code with a copy button, watches status until it succeeds, and has no OAuth client code of its own. Same pattern as ADR 0025.

**Codex.** Spawns `codex app-server` (JSON-RPC over stdio), reuses a pool of warm processes, passes approval policy and sandbox per thread and turn, and checks sign-in with `codex login status`. Offers `codex login --device-auth` for remote hosts.

**Approval levels.** Five: Ask, Auto-accept edits, Approve for me (the provider's automatic review), Full access, and Codex-only Custom. It passes each engine's **own** mode through, and when an engine has none, answers the request itself. The level can change mid-turn: engines with their own modes pick it up next turn; engines whose requests it answers pick it up next request.

**ACP / custom engines.** Any ACP CLI becomes an engine from a one-line config (command to run). The user signs in once in a terminal; the app spawns it with that login intact, strips foreign provider keys, and turns the agent's permission requests into normal approval cards.

**Own loop, for API keys.** For providers that allow it (API keys, ChatGPT plan via OpenAI's approved flow, GitHub Copilot via its SDK), it runs its own tool loop with built-in file, shell and search tools under an OS sandbox. This is the expensive path: Belay should defer it.

**Terms research** (dusk bot's `providers-unified.md`, dated 2026-11-14; **re-verify before relying**):
- Anthropic: no third-party Claude.ai login or routing through subscription credentials; a user signing in to the **unmodified** Claude Code binary is allowed; shipping or running Claude Code inside a product is under the Commercial Terms.
- OpenAI: "Sign in with ChatGPT" plan usage is allowed for open-source and locally hosted apps; paid or hosted apps fill in an interest form.
- Google: consumer Gemini and Antigravity logins may not be used by third-party software; use an API key.
- GitHub Copilot: allowed via the official SDK and your own OAuth app.

---

## 6. Side by side

| Question | Paradev | T3 Code | dusk bot | **Belay (recommended)** |
|---|---|---|---|---|
| Claude path | PTY CLI, or Agent SDK in chat mode | Agent SDK on the user's `claude` | Headless `claude` stream-json, one process per thread | Terminal mode first, then SDK or stream-json (spike B-014) |
| Codex path | PTY CLI, or RPC | `codex app-server` JSON-RPC | `codex app-server` JSON-RPC, warm pool | `codex app-server` |
| Others | ACP, PTY | Generic ACP plus small drivers | ACP custom engines, own API loop | ACP |
| Subscription | CLI's own login | CLI's own login; optional OpenAI token sharing | CLI's own login; OpenAI plan flow | CLI's own login only (ADR 0004/0025) |
| Sign-in status | n/a | From SDK/CLI | `claude auth status --json`, `codex login status` | Same, already built |
| Default approvals | Off (`--dangerously-*`) | Full access | Full access | **Ask** |
| Mode mapping | Passthrough | Maps to native mode per provider | Passes native mode | Same as T3, never fake a mode |
| Resume | Session id | Session id / `thread/resume` | Session id | Session id per buddy thread |
| Own API loop | No | No (optional managed Codex) | Yes | Later, if ever |

---

## 7. What Belay does

### 7.1 Layers (matches `workspace-plan.md` §3)

```
Base camp chat (Swift)  ──protocol v1──  belayd (TS on Bun)
                                          ├─ EngineAdapter: claude   (spawns user's `claude`)
                                          ├─ EngineAdapter: codex    (spawns `codex app-server`)
                                          ├─ EngineAdapter: acp      (any ACP CLI)
                                          ├─ ApprovalBroker  <── every adapter's approval request (the rope)
                                          └─ journal (SQLite): one normalised event stream per thread
```

One adapter interface, one normalised event type: `message.delta`, `message.done`, `tool.call`, `tool.result`, `approval.request`, `plan`, `subagent`, `usage`, `error{usage_limit|auth|crash}`, `turn.done`. The UI reads **capabilities** (resume, steer, interrupt, subagents, modes offered), never engine names.

### 7.2 The user's situation, handled

| User has | Belay shows | Chat runs on |
|---|---|---|
| Claude subscription | "Claude Code · Max" (from `auth status`) | The user's `claude`, billed to the plan |
| Claude with an API key in the environment | "Claude Code · metered" and a warning | The same, billed per token. Belay strips the key by default so the plan is used |
| Codex / ChatGPT | "Codex · signed in" | `codex app-server` |
| Nothing installed | Install command to copy (never auto-run) | None until chosen (ADR 0025 §3) |
| Another CLI (Cursor, Gemini, OpenCode) | Listed via the engine catalog | ACP if it speaks it, else terminal mode only |
| No subscription, a key, or local model | "Add a key" or "Use a local model" | Later (B-021 area). Not v1 |

### 7.3 Approval levels to engine modes (default **Ask**)

| Belay level | Claude (`permissionMode`) | Codex (policy + sandbox) |
|---|---|---|
| Ask | `default` | `untrusted` + read-only |
| Auto-accept edits | `acceptEdits` | `on-request` + workspace-write |
| Auto-review | `auto` | `on-request` + automatic reviewer |
| Full access | `bypassPermissions` | approvals off + full access (needs a warning card) |

Rules: every adapter routes its approval request to **`ApprovalBroker`** (one path, no second one: B-015). A level an engine cannot enforce falls back to Ask and the UI says so. Mappings come from T3's source and are **UNVERIFIED on our machine** until B-014 runs them.

### 7.4 Order of work (already on the board)

1. **B-014 spike** (engine flags and resume) and **B-015 spike** (rope on chat mode): decide SDK vs raw stream-json for Claude. Lean: the SDK path, because its `canUseTool` callback maps one-to-one onto the broker. **UNVERIFIED** that the SDK runs under Bun; if not, spawn the CLI directly.
2. **B-019** engine runtime v1 (Claude and Codex): replies, steer, stop, resume.
3. ACP adapter, then more engines from the catalog.
4. API-key and local-model engines last.

### 7.5 Open questions (owner)
- **B-028:** does launching the user's own `claude` from a free app need Anthropic's Commercial Terms? This blocks shipping chat mode to others, not building it. Until answered, keep "Run your agent here" in Terminal as the safe default and gate chat mode behind a setting.
- Whether the Agent SDK counts as the "unmodified binary" route. dusk bot's notes quote the SDK page as saying third parties may not offer claude.ai login or its rate limits without approval. Re-read it before the spike.
- Whether to apply for OpenAI's plan-usage flow for Belay itself (open source and local, so it appears to qualify: **UNVERIFIED**).

### 7.6 Do and don't
- **Do:** drive the user's own CLI; read sign-in from its status command; keep tokens out of Belay; strip foreign API keys; label subscription vs metered; show real errors.
- **Don't:** read `~/.claude` or `~/.codex`; reuse a vendor's client ID; send `User-Agent` or system-prompt disguises; run downloaded installers; send billed test messages; use `--dangerously-*` as a default; fake a mode an engine lacks.
