# Spike B-014: non-interactive flags and resume, per agent CLI

Date: 2026-12-10. Branch `feat/more-agents`. Scope: how each CLI runs one prompt without a person at the keyboard, how it streams, how
it resumes, how it asks permission, and whether it speaks ACP (the route Belay prefers, `agents/acp.ts`).

**Status legend.** VERIFIED = run on this Mac (the version is given). UNVERIFIED = read from the vendor's published docs or the ACP
registry, not run, because the CLI is not installed here. An UNVERIFIED row is a lead, not a fact: the first live run must confirm it.

Installed on the dev Mac: `claude` 2.1.326 and `opencode` 2.4.1. Not installed (`which` found nothing): `codex`, `cursor-agent`,
`gemini`, `grok`, `amp`, `copilot`, `agy`.

Belay never reads a CLI's credential or session files (ADR 0004). Every sign-in below is the CLI's own command, run by the user.

## Summary

| Agent | Binary | One prompt, streamed | Resume | ACP start command | How Belay chats with it | Status |
|---|---|---|---|---|---|---|
| Claude Code | `claude` | `-p --output-format stream-json --input-format stream-json --verbose` | `--resume <id>`, `--session-id <uuid>`, `-c` | none (Agent SDK adapter exists, not used) | its own stream-json protocol (`agents/claude.ts`) | VERIFIED |
| Codex | `codex` | `codex exec --json "<prompt>"` | `codex exec resume --last` or `resume <SESSION_ID>` | none (a `codex-acp` adapter is listed in the registry) | `codex app-server` JSON-RPC (`agents/codex.ts`) | UNVERIFIED |
| Cursor | `cursor-agent` (docs also say `agent`) | `-p` / `--print`, `--output-format` | `--resume [chatId]`, `--continue` | `agent acp` | ACP | UNVERIFIED |
| Gemini CLI | `gemini` | `-p` / `--prompt`, `-o stream-json` | `--resume` with an id, `latest` or an index (from a third-party wrapper, not the official page) | `gemini --acp` (older builds `--experimental-acp`) | ACP | UNVERIFIED |
| OpenCode | `opencode` | `opencode run [message] --format json` | `--continue`, `--session <id>`, `--fork` | `opencode acp` | ACP | VERIFIED (flags and live `session/new`) |
| Grok Build | `grok` | `-p`, `--output-format streaming-json` | `-r/--resume <id>`, `-c`, `-s/--session-id` | `grok agent stdio` | ACP | UNVERIFIED |
| Copilot CLI | `copilot` | not researched (not in the ticket's six) | not researched | `copilot --acp --stdio` (public preview) | ACP | UNVERIFIED |
| Antigravity | `agy` | `-p`, `--output-format stream-json`, `--input-format stream-json` | `-c`, `--conversation <id>` | `agy acp` | ACP | UNVERIFIED |
| Amp | `amp` | `-x` / `--execute`, `--stream-json`, `--stream-json-input` | `amp threads continue -x ...` | none | no adapter yet: its streaming format is its own | UNVERIFIED |

## Verified here

### Claude Code 2.1.326 (`claude --help`)
- `-p, --print`: print and exit. With `--print`: `--output-format <text|json|stream-json>`, `--input-format <text|stream-json>`.
- `--include-partial-messages`, `--no-session-persistence`, `--bare` (skip hooks and settings), `--setting-sources`.
- Resume: `-r, --resume [value]` by session id, `--session-id <uuid>` to pick the id, `-c/--continue`.
- Permissions: `--permission-mode <manual|acceptEdits|plan|auto|dontAsk|bypassPermissions>`, `--permission-prompt-tool`.
- Belay already uses these (B-035); the control protocol for usage and models was verified earlier (`engines/insight.ts`).

### OpenCode 2.4.1 (`opencode run --help`, `opencode acp --help`)
- `opencode run [flags] [message...]`: `--continue/-c`, `--session/-s <id>` (continue or create), `--fork`, `--model/-m provider/model#variant`,
  `--agent`, `--format default|json`, `--file/-f`, `--thinking`, `--auto` (auto-approve what is not denied: Belay never passes it).
- `opencode acp [--login]`: starts an ACP server on stdio. Live `initialize` + `session/new` was verified on 2026-11-30 and lists `model`
  and `mode` (`build`, `plan`) in `configOptions`.

## UNVERIFIED, with sources

Fetched 2026-12-10 from the vendors' own docs unless noted. Source notes: the `cursor.com/docs/cli/...` pages answered with a permanent
redirect to an unrelated `docs.grok.com` address when fetched, so the Cursor rows come from search-result summaries of the Cursor docs,
not from reading the pages themselves. Treat them as the least certain.

- **Codex**: https://developers.openai.com/codex/noninteractive (`codex exec --json`, JSONL events such as `thread.started` and
  `turn.completed`, `codex exec resume --last | <SESSION_ID>`, `--output-schema`, `-o`, needs a git repository, `CODEX_API_KEY` for CI).
  Belay does not use `exec`: it runs `codex app-server` (B-052). Its method names were read from the app-server schema generated in
  `refs/t3code/packages/effect-codex-app-server` (`account/rateLimits/read`, `model/list`, `thread/start` `config`, `developerInstructions`).
- **Cursor**: Cursor docs via search summaries: `agent acp` runs an ACP server (JSON-RPC 2.0 on stdio) and advertises `cursor_login` as its
  auth method; `-p/--print` is non-interactive (team admins can block it); `--resume [chatId]`, `--continue`; `--mode` plan/ask. A forum
  thread shows `agent acp` missing on old builds (`agent update` fixes it). Whether `cursor-agent` and `agent` are the same binary is assumed.
- **Gemini CLI**: https://geminicli.com/docs/cli/headless/ (`-p/--prompt`, `-o/--output-format text|json|stream-json`; events `init`,
  `message`, `tool_use`, `tool_result`, `error`, `result`). ACP: `gemini --acp` per https://agentclientprotocol.com/overview/agents. Resume
  flags are from a third-party wrapper's notes and a community guide, not the official page.
- **Grok Build**: https://docs.x.ai/build/cli/headless-scripting (now served from `docs.grok.com`): `-p/--single`, `--cwd`, `--output-format
  plain|json|streaming-json`, `-s/--session-id`, `-r/--resume`, `-c/--continue`, `--always-approve` (Belay never passes it), `--no-auto-update`.
  `grok agent stdio` is an ACP agent; the handshake is `initialize`, `authenticate` (`xai.api_key` or `cached_token`), `session/new`,
  `session/prompt`; sign in with `grok login` (or `XAI_API_KEY`, which Belay removes in subscription mode).
- **Antigravity**: https://antigravity.google/docs/cli/headless and `/docs/cli/acp`: binary `agy`; `-p/--print/--prompt`, `--output-format
  text|json|stream-json`, `--input-format stream-json` (one conversation across turns), `-c`, `--conversation <id>`, `--mode`,
  `--dangerously-skip-permissions` (never passed), headless approvals that cannot be asked are soft-denied with exit 0. `agy acp` starts an
  ACP server and reuses the cached sign-in (`agy acp --login` to sign in).
- **Copilot CLI**: ACP registry entry `copilot --acp --stdio`, marked public preview. Headless flags not researched.
- **Amp**: https://ampcode.com/docs/cli/execute-mode and `/streaming-json`: `-x/--execute`, `--stream-json`, `--stream-json-input`,
  `--stream-json-thinking`, `amp threads continue -x`, the result line carries the thread id. Not in the ACP registry.

## What Belay does with this (B-077)

- ACP agents run through the one generic adapter. Nothing vendor-specific except the start arguments in `engines/catalog.ts` and a
  generic `authenticate` retry (the login the user already made; an API-key method is never chosen).
- Amp is detected and shown, and says plainly that it cannot chat yet.
- Nothing in the new rows is marked verified. Each flips to verified only after a live run of status, `initialize`, `session/new` and one
  prompt on a real install (see the checks list in `docs/STATE.md`).

## Live checks to run when each CLI is installed

1. `<bin> --version`, then the start command above: does `initialize` answer, and with which `authMethods` and `agentCapabilities`?
2. Does `session/new` list `configOptions` with `model` and `mode` categories? Which mode ids?
3. Does a permission request arrive as `session/request_permission` before a write?
4. Codex: `thread/start` accepts `config.mcp_servers` and `developerInstructions`; `account/rateLimits/read` returns `rateLimits.primary`
   with a seconds-based `resetsAt`; `model/list` shape.
5. Cursor: is `cursor-agent acp` the same as `agent acp`?
