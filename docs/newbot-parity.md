# newbot (dusk bot) feature parity: gap list and build order

**Written:** 2026-12-06. **Route:** clean-room (ADR 0008, 0018). The owner asked for "all of newbot's features in Belay". Belay is MIT, newbot is PolyForm Noncommercial, so no code is ported or translated. Each row below is a **behaviour in our own words**, taken from newbot's user docs (`refs/newbot/docs/*.md`) and component names. Every feature is rebuilt from this list, in Swift (rendering) and TypeScript on `belayd` (decisions), per ADR 0001.

**Status key:** Built = in this repo and tested. Partial = some of it. Gap = not started. Skip = needs paid hosting or is a different product; reason given. "Belay today" was checked against `core/packages/belayd/src` and `docs/STATE.md` on 2026-12-06 and is UNVERIFIED on screen.

## 1. Feature by feature

| # | newbot behaviour (our words) | Belay today | Plan |
|---|---|---|---|
| 1 | Many named bots, each with its own chat, avatar, role, instructions, archive and restore | Built (buddies, crew) | Archive/restore view: check |
| 2 | Ready-made bot templates ("presets") that fill name, role, look, instructions, skills, starter notes. Allowlisted fields only; no model, folder or approval level in a preset | Partial (share a buddy as a file, B-068) | **N-01** template gallery in New buddy |
| 3 | Approval levels per bot: Ask, Auto-accept edits, Approve for me, Full access, Custom; saved exact-command allow-list; reads of the bot's own files never ask | Partial (levels built; B-042 always-allow) | **N-02** Custom level + allow-list editor |
| 4 | Memory: a general "About me" shared by all bots, plus per-bot `MEMORY.md` and topic notes; bots save only lasting facts, never secrets; import from other assistants; editable and undoable | Partial (notes B-045, import B-061) | **N-03** About me + auto-save with undo |
| 5 | Tool selection per bot: allow list, exclude list, exclude wins; helps small local models | Gap | **N-04** |
| 6 | Tool bridge: model sees a short tool list plus `find_tool` and `use_tool`; on automatically for local models | Gap | **N-05** (local models first) |
| 7 | Routines in plain words: once, daily, interval, cron; app-event and webhook triggers; quiet checks cost nothing | Built (B-043, B-056) | Verify catch-up |
| 8 | Proactive "keep an eye on my day": one routine offered by a card (Turn it on / Not now), daily 08:00, never created without a yes | Gap | **N-06** |
| 9 | Suggestions: bot notices a goal, offers one next step with Do it / Not now (rests 3 days) / Don't suggest this | Gap | **N-07** |
| 10 | Background jobs: a bot starts a long-running program (watcher, poller) that wakes it with a notify command; start asks once at Ask level; logs show secrets as `[secret]` | Gap | **N-08** |
| 11 | Connect apps: one-click hosted MCP sign-in, paste-a-token apps with a numbered guide and a live check, sealed token store, optional aggregator account | Partial (connectors B-046, vault B-064) | **N-09** one-click and token flows, guides |
| 12 | Custom MCP servers: editor, secrets rows, per-bot grants, tool result size budget | Partial (registry, probe) | **N-10** editor polish, per-bot grants |
| 13 | Providers unified: one searchable list of all models with context, price, tools, vision, reasoning badges; connect sheet per provider; key check lists models first | Partial (Ollama, LM Studio, OpenAI-compatible, B-066) | **N-11** All models page, more providers |
| 14 | Bring your own engine: any ACP agent by command; icon from server host | Built (B-039) | Icons by host |
| 15 | Decision model: a cheap fast classifier picks routing and small choices, with a threshold and fallback | Gap | **N-12** (optional, low priority) |
| 16 | Browser per bot: own profile, watchable live, profile manager, install opt-in | Partial (agents drive a browser; no pane, B-059) | **N-13** browser pane + profiles |
| 17 | Computer use on the Mac: Accessibility and Screen Recording grants, take-control for sign-in, per-bot "This computer", never defeats bot checks | Partial (tiers designed, `computer.ts`) | **N-14** (B-026 spike first) |
| 18 | Voice: call mode, speech in, speech out with several providers (cloud key, system voices, local), interrupt, queue | Partial (Voice dir, B-041 mic, B-067 read aloud) | **N-15** call mode |
| 19 | Rooms: several bots in one thread, hand-offs with loop protection, bulletin, queue, working-folder line | Built (B-044) | Check bulletin and queue |
| 20 | Chat: find in chat, pinned banner, reactions, quote reply, mentions, export transcript, queued messages, failed-send retry, day separators, new-messages divider, attachments gallery, HTML/PDF/Mermaid preview, tables | Partial | **N-16** chat polish batch |
| 21 | Command palette, keyboard shortcuts modal, sidebar sections and drag order, bulk select | Partial (⌘K done; editor B-006) | **N-17** |
| 22 | Notifications: sounds, badge, per-bot mute, phone push | Partial (B-007 todo) | **N-18** |
| 23 | Onboarding: finds installed engines, sets first bot, first task | Gap (B-008) | **N-19** |
| 24 | Skills per bot with saved revisions; learned-skill sharing; org library | Partial (B-057) | **N-20** revisions |
| 25 | Files: reports and documents the bots make, opened from the app | Built (reports, pages) | – |
| 26 | Headless CLI and MCP server for scripts and CI | Built (B-053, B-063) | Team apply file: later |
| 27 | Diagnostics: log doctor and health scan (no model calls, reads data read-only) | Gap | **N-21** |
| 28 | Backups: encrypted export/import | Built (B-065) | – |
| 29 | Localisation of the whole UI | Gap | **N-22** (after UI settles) |
| 30 | Phone app, QR pairing, E2E relay, phone web app, push | Gap (P10, P11, B-024 spike) | **N-23** big, own phase |
| 31 | Cloud home, team cloud, organisations, billing, sandboxed bot box, VPS deploy, file sync to cloud | Skip | Needs hosted infra and accounts (ADR 0027: nothing paid yet) |
| 32 | Mascot / bot faces, avatar generator, group avatars | Partial (15 characters) | **N-24** avatar picker, group avatar |
| 33 | Desktop-to-desktop companion; Linux and Windows builds | Skip | Belay is a Mac app (ADR 0028) |

## 2. Build order (each is one branch off `feat/newbot-parity`, one commit per task)

1. **Safety and control first:** N-02 Custom level + allow-list, N-04 tool selection, N-03 About me memory.
2. **Daily use:** N-16 chat polish, N-18 notifications, N-19 onboarding, N-01 templates.
3. **Proactive:** N-06 day routine card, N-07 suggestions, N-08 background jobs.
4. **Reach:** N-09 / N-10 connect apps, N-11 All models, N-15 call mode.
5. **Heavy:** N-13 browser pane, N-14 computer use, N-23 phone and relay.
6. **Later:** N-05, N-12, N-17, N-20 to N-22, N-24.

## 3. Rules while building

- Read the behaviour here, not newbot's source. If a detail is unclear, write UNVERIFIED and decide ourselves.
- No newbot code, CSS, copy, assets or skill text. Numbers that describe a feel may be reused (ADR 0018).
- Belay's default stays **Ask**; nothing here weakens the rope (ADR 0005, 0011).
- Update `CHANGELOG.md` and `docs/STATE.md` tickets (N-xx become B-0xx) in the same commit as the feature.
