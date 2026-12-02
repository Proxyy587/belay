# How agents plug into Belay: the methods Paradev, T3 Code and dusk bot use

**Written:** 2026-11-30, revised the same day after Phase 1 was built. **Why:** the agentic window (chat with a buddy that really works) needs an engine. This page answers: how do Paradev, T3 Code and dusk bot talk to an LLM, what happens when the user has a Claude or ChatGPT subscription (or neither), and what Belay does, in phases. §1 to §6 are the research; §7 on is the plan, and §8 is what was verified on a real Mac.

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

### 7.1 Principles (decided 2026-11-30, ADR 0030)

1. **The user's own agents, in the user's own way.** Belay drives the CLIs and ACP agents the user already has, signed in by them. It never asks for a login, never reads a credential file, and never routes a subscription anywhere (ADR 0004, 0025).
2. **ACP first.** Any agent that speaks the Agent Client Protocol over stdio is an engine, including ones Belay has never heard of: the user adds it by its command, the way T3 Code and dusk bot let you. Claude and Codex also get their own adapters because they offer more than ACP does (§8 and §9).
3. **Detect everything, show everything, invent nothing.** Every agent on this Mac, its sign-in, plan, usage, models and modes come from asking that agent's own CLI. If an agent cannot say, the page says "not reported" and why. No demo numbers.
4. **Modes and models are the agent's own.** Belay lists what the agent offers (plan, ask first, auto-accept edits, auto review, full access; every model and effort level) and passes the choice through. It never fakes a mode an agent lacks (T3 Code's rule).
5. **Everything an agent does goes through the rope.** Terminal, browser and computer access (§11) are tiers the user grants per buddy; approvals default to Ask; Full access is a per-thread choice with a warning, never a default (T3 Code and dusk bot default to Full access; Belay does not).
6. **One window, many agents.** Paradev's shape: projects, a workspace per task (own worktree), several sessions at once, sub-agents spawned by agents, all in one list with status (§9, Phase A3).

### 7.2 The user's situation, handled

| User has | Belay shows | Chat runs on |
|---|---|---|
| Claude subscription | "Claude Code · Pro" and the 5-hour and weekly windows (from the CLI) | The user's `claude`, billed to the plan |
| Claude with an API key in the environment | "metered" and no plan windows, with the reason | The same, billed per token. Belay removes the key by default so the plan is used |
| Codex / ChatGPT | "Codex · signed in" (Phase A5) | `codex app-server` |
| OpenCode | Its models by provider, the providers it is signed in to | `opencode acp` |
| Any ACP agent | Listed by the name the user gave it | Its own command |
| Nothing installed | The install command to copy, never run for them (ADR 0025 §3) | None until chosen |

### 7.3 Approval levels to engine modes (default **Ask**)

| Belay level | Claude (`--permission-mode`, **verified**) | Codex (policy + sandbox, UNVERIFIED) |
|---|---|---|
| Ask first | `manual` | `untrusted` + read-only |
| Auto-accept edits | `acceptEdits` | `on-request` + workspace-write |
| Plan | `plan` (reads and plans, changes nothing) | plan mode (UNVERIFIED) |
| Auto review | `auto` | `on-request` + automatic reviewer |
| Don't ask | `dontAsk` (refuses what is not already allowed) | none |
| Full access | `bypassPermissions` (needs a warning card) | approvals off + full access |

An agent's own modes are listed on its Agents page with a flag showing how each is selected, and "Unconfirmed" until checked on a real install. Cursor (`agent`, `plan`, `ask`) and OpenCode (`build`, `plan`) are listed the same way (UNVERIFIED).

## 8. How Belay reads each agent (verified 2026-11-30)

Everything below was run on this Mac (Claude Code 2.1.326, OpenCode 2.4.1). Codex, Cursor and Antigravity are not installed here, so their rows are UNVERIFIED.

| Agent | Sign-in and plan | Usage | Models | Modes | ACP |
|---|---|---|---|---|---|
| **Claude Code** | `claude auth status --json` (already built) | Control request `get_usage` over the CLI's stream-json protocol: 5-hour and weekly percent used with reset times, per-model windows when the plan has them. **Verified**, about 1 s | Control request `initialize` returns every model with its effort levels. **Verified** (14 models) | `--permission-mode` choices from `claude --help`. **Verified** | Not offered by the CLI itself |
| **OpenCode** | `opencode auth list` names the providers it is signed in to (names only) | Not reported by the CLI. The page says so | `opencode models` (46 lines, `provider/model`). **Verified** | `build` and `plan` agents, and `--auto` (flag verified, agent names UNVERIFIED) | `opencode acp`: `initialize` answered, protocol 1, with `loadSession`, `resume`, `fork`, `list`, `close` and an `opencode-login` auth method. **Verified** |
| **Codex** | `codex login status` (UNVERIFIED) | T3 Code reads rate limits from `codex app-server` (method name UNVERIFIED) | `codex app-server` model list (UNVERIFIED) | From T3's mapping (UNVERIFIED) | Not checked |
| **Cursor** | `cursor-agent` status (UNVERIFIED) | Not known | Not known | `agent`, `plan`, `ask` (UNVERIFIED) | `cursor-agent acp` per dusk bot's docs (UNVERIFIED) |
| **Antigravity** | `agy` (UNVERIFIED) | Not known | Not known | Not known | Not known |

**The Claude probe, exactly.** Belay starts the user's own `claude` with `-p --input-format stream-json --output-format stream-json --verbose --strict-mcp-config --settings {"disableAllHooks":true} --no-session-persistence`, in an empty folder, with API-key variables removed, sends the two control requests, reads the two answers and stops it. It calls no model, runs none of the user's hooks, starts no MCP server and leaves no session behind. Only the plan name, percentages, reset times, model names and sub-agent names are kept; the email and organisation the CLI also returns are dropped before anything leaves `belayd`. The answer is cached 30 s; Refresh asks again.

**Caveats.**
- `get_usage` is marked experimental in the SDK's own types ("the shape may change"). The parser keeps only what it recognises and reports `failed` rather than guessing.
- The CLI gets the plan numbers from Anthropic's service with its own sign-in. Belay never sees that token.
- Belay launches the user's own unmodified binary, the same class of use as T3 Code and dusk bot. Whether a free app doing so needs Anthropic's Commercial Terms is still open (B-028).
- Not shown yet: per-session spend, Codex, Cursor and Antigravity usage.

### 8.1 Your own ACP agents

ACP is a small JSON-RPC protocol over stdio, so Belay can drive an agent it has never met:

1. The user adds an agent by **name and command** (for example `opencode acp`, or `npx -y some-agent acp`). Belay stores the name and command only. It never installs anything.
2. Belay runs the command and sends `initialize`. The answer lists the agent's capabilities (resume, fork, list sessions, images) and how it signs in. This was verified against OpenCode and starts no session.
3. When the user opens a session, Belay sends `session/new`. The agent then advertises its own models and modes, which fill the pickers. Probing models needs a session, so it happens only on an explicit refresh, never in the background.
4. The agent's permission requests become rope cards. Belay answers only what the user chose.
5. Strict ACP: no per-vendor workarounds. If an agent deviates, degrade through its declared capabilities and tell the user (T3 Code's rule).

## 9. Phases

Each phase ends with something the user can see and use. Nothing starts until the one before is checked.

| Phase | What the user gets | Status |
|---|---|---|
| **A1. See your agents** | Settings → Agents: every agent on the Mac, installed ones with plan, version and real usage; not-installed ones dimmed; a detail with plan windows, models, modes, sub-agents | **done** (B-034) |
| **A2. Talk to an agent** | The new-workspace box and every conversation: project, **Worktree or Local**, base branch, and under the prompt the **agent, model and mode** pills (Claude Code's six modes including Plan; OpenCode's Build and Plan) and send. The reply streams in, tool calls are rows, a tool request is an approval card (nothing runs until you answer), Stop works, the conversation resumes. Claude Code over its stream protocol, OpenCode over ACP. Hover labels on the rail and icon buttons. The engine starts with the app | **done** (B-035, B-036; ADR 0031) |
| **A2b. Finish chat** | Add **your own ACP agent** by name and command in Settings → Agents (B-039). Chat history that survives a restart (B-040). An effort picker for models that list effort levels, and "always allow" for a tool (B-042) | todo |
| **A3. Many agents at once, Paradev-style** (built as agent tools, ADR 0033) | A Sessions list and a Projects section. Several sessions running per project at once, a workspace per task, a cap you can change. A buddy can **spawn sub-agents** (other buddies, reused first) and wait for them; lineage shows who made whom | **mostly done** (B-037): helpers over MCP; run limit; usage meters (B-021) todo |
| **A4. Terminal mode** | Each workspace has a real terminal (the CLI in a PTY) that keeps running when the app quits, plus a terminal the agent can use in its own worktree under the rope | todo (B-012, B-013, B-016, B-020) |
| **A5. The other agents, and your voice** | Codex, Cursor and Antigravity with usage, models and modes as far as each CLI can say, then chat through ACP where each is verified. **Voice input** in the box: push-to-talk, on-device, from Clicky's MIT code (B-041) | todo (B-038, B-041) |
| **A6. Browser and the Mac** | A per-buddy in-app browser, dev-server detection, and a computer lease, all behind the rope | todo (B-025, B-026) |
| **A7. Compare, meters and personalities** | Race the same prompt across agents and compare diffs; limit meters that queue work when a window is nearly full; buddy personalities | todo (B-022, B-021) |

**Not shown on purpose until it works:** a microphone button (A5) and a "Terminal" tab (A4). The box only offers what is real (`docs/design.md` §2).

## 10. Buddies: names now, personalities later

A buddy is a name the user gives an agent, with its own thread, notes and an optional window (ADR 0027). For spawned work:

- **Reuse first.** A new sub-task goes to an idle buddy that has the right engine and no work in flight, so its notes carry over. If none is free, Belay makes a new one with the next free name from the pool (no "2" suffixes). This is deterministic, not random: a random pick would hand work to a buddy with the wrong memory.
- **The user can always choose.** "Pick for me" is the default; naming a buddy overrides it.
- **Personalities come later (Phase A7).** Today a buddy has a character (art), a job line and reach tiers. A personality (tone, habits) is a prompt on top of that, so it can be added without changing the model. Keep `job` as the hook.

## 11. Terminal, browser and the Mac: giving agents reach

"Give them access" means tiers, each one granted per buddy, each action through the rope, each one revocable. Nothing is on by default.

| Reach | What the agent can do | Phase | Rope rule |
|---|---|---|---|
| Files and shell in its own worktree | Read, edit, run commands in the workspace it was given | A2 (through the agent's own tools) and A4 (a terminal it can use) | Ask first by default; the agent's own mode applies |
| Git | Commit locally; push and open PRs | Local commit is built; PRs are P5 | Local commit free; every push is a card |
| Browser | Open pages in a per-buddy browser the user can watch, read them, fill forms | A6 | New site is a card. It never signs in for the user and never defeats bot checks. Pages are data, never instructions (ADR 0011) |
| The Mac | Click and type in apps | A6 | A lease: the user starts it, Esc takes it back in under 100 ms, it names the app. No lease, no control |
| Other agents | Spawn and wait for sub-agents | A3 | Sub-agents inherit the parent's level but never exceed it, with a depth limit (ADR 0026) |

What the three apps do for comparison: Paradev gives agents the whole app through its CLI and MCP; T3 Code injects its own MCP server into each thread; dusk bot gives every bot its own browser and a computer driver. Belay takes the same reach and puts the rope on every step.

## 12. Open questions (owner)

- **B-028:** does launching the user's own `claude` from a free app need Anthropic's Commercial Terms? It blocks shipping chat mode to others, not building it. Until answered, "Run your agent here" in Terminal stays the safe default and chat mode sits behind a setting.
- Whether the Agent SDK counts as the "unmodified binary" route. dusk bot's notes quote the SDK page as saying third parties may not offer claude.ai login or its rate limits without approval. Re-read it before the A2 spike.
- Whether to apply for OpenAI's plan-usage flow for Belay itself (open source and local, so it appears to qualify: UNVERIFIED).

## 13. Do and don't

- **Do:** drive the user's own CLI; read sign-in, plan and usage from its own commands; keep tokens out of Belay; strip foreign API keys; label subscription vs metered; show "not reported" instead of a guess; show real errors.
- **Don't:** read `~/.claude` or `~/.codex`; reuse a vendor's client ID; send `User-Agent` or system-prompt disguises; run downloaded installers; send billed test messages; use `--dangerously-*` as a default; fake a mode an engine lacks; start a session, MCP server or hook just to check status.

## 14. Several accounts per agent (ADR 0032)

How Paradev does it (read in `refs/paradev`, MIT): an account is a **profile folder** (`~/.claude-<name>`, `~/.codex-<name>`); the agent is started with `CLAUDE_CONFIG_DIR` or `CODEX_HOME` pointing at it; one account is the **default for new agents**; Usage shows a card per account with its own quota meters; "Add account" opens the agent's own login in a terminal and notices when it succeeds; skills, plugins and settings are shared, logins are not.

What Belay takes, and changes:

| | Paradev | Belay |
|---|---|---|
| Account | profile folder | same |
| Quota per account | reads the credential file or Keychain item and calls the provider | **asks that account's own CLI** (`get_usage` with the folder set). No credential is read (ADR 0004) |
| Finding old profiles | reads each folder's `.claude.json` for the email | lists folder **names** only; you press Use |
| Remove | deletes the profile and its credentials | **forgets it**; the folder stays |
| Emails | shown, with "Hide emails" | not shown; a name you chose and the plan |
| Choosing | default for new launches | default **and** a per-chat choice in the model panel (shown only when an agent has more than one account) |

Where it shows: Settings → Agents → Claude Code (or Codex): a card per account with plan, 5-hour and weekly meters, "Default for new chats", a menu (refresh, sign in again, rename, forget), "Add an account" and "Found on this Mac". In the box: the model panel lists the accounts of the active agent when there are several. A chat under another account starts a new session.

## 15. The model panel (Paradev's composer, in Belay's style)

Paradev's composer has one pill (model, effort in grey, chevron) that opens a 296 pt panel: a search field, agent tabs with Favorites, the model list with stars and ⌘1 to ⌘9, then under a line the **effort slider card**: the level in words, a 24 pt track, a 28 pt white thumb that snaps between levels, a dot per level, and the fill up to the thumb. The agent is told once, on release. Belay's panel is the same shape with two differences: no agent tabs (the agent is chosen in Settings), and the list shows the five best models first (your stars, then your recent ones, then a ranking) with "Show all N models". Until you pick an effort the card says "Default", because the agents do not say what their default is.
