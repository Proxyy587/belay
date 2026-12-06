# Everyday assistant parity, and the cloud question

**Written:** 2026-12-07, branch `feat/everyday-toolkit`. Behaviour was read from the two reference assistants (`refs/`) and written here in our own words; no code, copy or assets were taken from the source-available one (ADR 0008, 0018).

## 1. What a personal-assistant bot does, and where Belay stands

| Capability | Belay today | This slice (B-060) | Next |
|---|---|---|---|
| Chat with a named bot, rooms, hand-offs | **Built** (buddies, rooms) | | |
| Memory you can read and edit | **Built** (notes, `remember` card) | | Import from other assistants, CLAUDE.md, AGENTS.md (B-061) |
| Schedules that run an agent | **Built** (automations: schedule, cron, webhook, files, git) | | Provider triggers (B-056) |
| **Reminders** (notify me later, repeating) | Not built | **Built in core**: `set_reminder`, list, cancel, snooze; survives restart; a sleep tells you once | Notification and Reminders page in the Mac app (B-062) |
| **Web search and reading pages** | Browser tool only | **Built in core**: `web_search`, `web_fetch`; public addresses only, redirects re-checked, size and time caps, result labelled untrusted, asks once per chat | A search key option; verify the search page live |
| **Reports and files** | Agents write into the project | **Built in core**: `write_report`, `list_reports`, `read_report` into Belay's own Reports folder (md, html, csv, txt, json), flat names, never overwritten | Reports page in Base camp: list, open, reveal, delete (B-062) |
| Approval levels, cards, rope | **Built** | | |
| Own browser and computer use | **Built** (CDP browser, Mac lease) | | In-app browser pane (B-059) |
| Connectors, MCP servers | **Built** (B-046) | | One-click apps list; `belay mcp` server (B-063) |
| Skills per bot with revisions | Not built | | B-057 |
| Vault (a login a bot uses but never sees) | Design note only | | B-064: macOS Keychain, typed in by Belay, redacted from logs |
| Encrypted backup and restore | Not built | | B-065 |
| Local models, your own API key | Engines only | | B-066 (Ollama, LM Studio, OpenAI-compatible) |
| Usage meters | Partly (Agents page) | | B-021 |
| Voice in, voice out | Voice in built | | Spoken replies (B-067) |
| Phone, remote, cloud bots | Not built | | Section 2 |

Everything in the "this slice" column is tested in `core/packages/belayd/src/toolkit.test.ts` (13 tests; the whole core suite passes, 499). Each reach has its own switch in Settings, Agents, "What agents can reach". UNVERIFIED: the search page's markup against the live site; a real agent calling the three new tool groups; the Mac switches by eye (built, 0 warnings, not looked at).

## 2. Cloud: how it would work and what to pick

**What "cloud" means here:** bots keep working with the laptop shut, and the phone can reach them. That needs (a) a place where `belayd` runs all day, (b) a way for your phone and Mac to find it without opening ports, (c) somewhere to keep backups. It is separate from the local product, which stays free and account-free (ADR 0027).

**Recommendation, in order of cost and risk:**

1. **Your own server first (free for us).** `belayd` is already a single compiled binary. Ship an installer line for Ubuntu/Debian that runs it as a service and links your Mac with a pairing code. Reach it over Tailscale or a Cloudflare Tunnel, so nothing is exposed. This is what the reference assistant offers for free, and it needs no hosting from us. A small VPS from Hetzner is the usual cheap place to run it (about a few euros a month; UNVERIFIED, check current prices).
2. **A relay on Cloudflare (small, our only server).** Workers plus Durable Objects forward end-to-end-encrypted frames between your phone and your Mac or server; it only ever sees sealed blobs. Pairing is a QR code and a key exchange (spike B-024). Cloudflare is the pick because the relay is tiny, WebSockets are cheap there, and R2 can hold encrypted backups with no egress fees. This also needs the Cloudflare account on the owner list (B-030).
3. **Hosted always-on bots, only if you want to sell them.** Run one small isolated machine per user, started on demand: **Fly.io Machines** (Firecracker VMs, billed per second, fast start and stop) is the best fit for "a box per user"; E2B or Daytona are alternatives if you want ready-made agent sandboxes. Cloud *desktops* (a browser the bot drives on a server) are the expensive part: price them per hour and gate them behind a paid plan. Do this last, after sign-in and plans exist (B-029, ADR 0029).

**What not to do:** do not host people's model logins. Engines keep running the user's own CLI with their own sign-in (ADR 0004), on their own machine or their own server. A hosted tier would need the same rule, which makes hosted Claude Code a terms question for the owner (B-028).

**Order of work:** B-024 relay spike, then pairing and the phone link (P10), then the self-host installer (P11), then the hosted tier. Nothing in the local app waits on any of it.
