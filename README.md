# Belay

A tiny climber who lives in your Mac's notch and holds the rope for your coding agents. When Claude Code or Codex needs you, the rope drops. When an agent tries something dangerous, Belay catches the fall, out loud. Answer by voice and the agent keeps climbing.

Free, open source (MIT), local-only. **Status: v0.1 for Mac, release candidate.** Nothing about you leaves your Mac except what your own agents send to their own providers.

**Something not working?** Run `belay doctor`. It checks your agents, providers, ports and saved data, and prints the exact command that fixes each problem. Secrets go in the system keychain when there is one (macOS Keychain), otherwise in a file only you can read (0600); never in logs, the chat history or the repo.

## Install (Mac, v0.1)

You need macOS 14 or later and Claude Code installed and signed in (`claude` in a terminal).

1. Download `Belay-0.1.0.dmg` from the GitHub release page, open it and drag Belay to Applications.
2. The v0.1 build is signed ad hoc, not with an Apple Developer ID, so macOS will refuse a plain double-click ("cannot be opened"). Right-click Belay, choose Open, then Open again. Or: `xattr -dr com.apple.quarantine /Applications/Belay.app`.
3. Belay lives in the notch. The first time, macOS asks for the permissions each feature needs (microphone for voice, Automation for Music, Accessibility and Screen Recording only if you use computer use). Say no to any you do not want.
4. Optional: Settings, General, install the `belay` command-line tool (it links to the copy inside the app). `belay doctor` then checks your setup.

To remove it: quit Belay, delete Belay.app, and delete `~/Library/Application Support/Belay` if you also want your chats and settings gone. Belay installs no background service unless you run `belay service install --yes`; `belay service uninstall` removes it.

Build from source: Bun and Swift (Command Line Tools are enough). `scripts/package-mac.sh` builds the app with belayd inside and a DMG (see [docs/release.md](docs/release.md)); `apps/mac/scripts/run.sh` builds and runs a development copy.

## What works with Claude Code today

Checked against the real `claude` CLI on a Mac by the live scripts in `e2e/` (run on 2026-12-15, all passing):

- Chat and coding sessions started from Belay run your own `claude`: streaming text, tool steps, Stop, a follow-up queued while it works, chats that survive a restart, resume.
- Approvals: the agent's permission questions arrive as cards; Allow, Deny with a message, and Always (a rule you make) all continue the agent as told. If Belay is down or a card times out, the agent falls back to its own prompt. Belay never answers Allow on its own.
- Project policy file (`.belay/policy.json`) refuses `.env` reads, `git push` and similar at every access level, with no card.
- Parallel workspaces on git worktrees, diff and PR helpers, a dev server and "check my work" browser look (needs Chrome, Brave, Chromium or Edge), routines and schedules, workflows, the `belay` CLI, and failover to a backup provider when Claude is signed out.
- Webhook triggers, connectors (MCP), skills (SKILL.md folders), notes, reports and the vault.

## What is not verified

- **Codex and other ACP agents have never been run live** (Codex is not installed on the build machine). They are built and unit-tested, not proven.
- **Developer ID signing, notarization and in-place updates are not done** (owner steps in [docs/release.md](docs/release.md)). Belay only tells you a newer version exists.
- **Whether a free app that launches your own `claude` fits Anthropic's terms** is an open question for the owner (B-028).
- Windows and Linux: belayd is written to run there, but CI has never run and the Tauri shell is a spike. v0.1 is Mac only.
- Most Mac UI (cursor shapes, branch and Commit menus, the computer-use bar and pointer, the notch Allow/Deny bar, a Retina or second display) has been unit-tested but not hand-checked by the owner. A notch dialog may sit in the wrong place.
- Real Claude usage-limit wording, `gh` and Linear output shapes, and `lsof` on other macOS versions are guessed from one machine.
- Webhook header formats for GitHub, Linear and Sentry follow their docs but were not tested against the real services.
- Policy can be slipped by computed file names (`python -c`), and reads outside the project folder are not covered.
- Voice, haptics and the Music widget need hardware and permissions that automated tests cannot exercise.

## Start here

- **Contributors and coding agents:** [AGENTS.md](AGENTS.md) (rules, repo map, working agreement) and [CONTRIBUTING.md](CONTRIBUTING.md)
- **Current state and next work:** [docs/STATE.md](docs/STATE.md) and [docs/tickets.md](docs/tickets.md)
- **What's changed:** [CHANGELOG.md](CHANGELOG.md)
- **Decisions:** [docs/decisions/](docs/decisions/README.md)
- **Borrowed code:** [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `third_party/*/SOURCE.md`

## Docs

| Doc | What's in it |
|---|---|
| [docs/release.md](docs/release.md) | Packaging, signing, notarization and updates: what is done and what the owner must do |
| [docs/agent-integration.md](docs/agent-integration.md) | How agents plug in, subscriptions, approval modes |
| [docs/architecture.md](docs/architecture.md) | Processes, modules, protocol, flows, storage, security, testing |
| [docs/tech-stack.md](docs/tech-stack.md) | Stack decisions |
| [docs/design.md](docs/design.md) | Design rules: tokens, type, motion, anti-slop list |
| [docs/crew.md](docs/crew.md) | Buddies (sub-agents) |
| [docs/cli.md](docs/cli.md) | The `belay` command-line tool |
| [docs/product-vision.md](docs/product-vision.md) | What we are selling and why |
| [docs/oss-reuse.md](docs/oss-reuse.md) | Borrowed code and its rules |
| [docs/launch.md](docs/launch.md) | Launch plan |
| [docs/prerequisites.md](docs/prerequisites.md) | What only the human can do |

## Layout

```
apps/mac  Swift shell · apps/web  site · core/  Bun workspace (belayd, protocol, rules, cards)
rules/    community rule packs · e2e/  live agent tests · third_party/  vendored upstream code
docs/     research, product, architecture, ADRs · scripts/  fetch-refs.sh, vendor.sh
```

## License

MIT. Third-party code is credited in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and keeps its own licence.
