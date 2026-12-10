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
| 31 | Cloud and team products | Gap, see §1b | Later phase P13; needs hosted infra and accounts (ADR 0027) |
| 32 | Mascot / bot faces, avatar generator, group avatars | Partial (15 characters) | **N-24** avatar picker, group avatar |
| 33 | Desktop-to-desktop companion; Linux and Windows builds | Skip | Belay is a Mac app (ADR 0028) |


## 1b. Cloud and team products (behaviour, our words)

Nothing here is built, and none of it can be without servers and accounts the owner must open (B-029, B-030). Listed so the gap is written down.

| # | Behaviour | Belay plan |
|---|---|---|
| C-01 | **Personal cloud home:** one always-on machine per person (volume, TLS), reached from desktop, phone and web; local use stays free; the person brings their own AI sign-in, the cloud adds no AI usage; may sleep when idle and wake on demand | P13. Own relay/host first (N-23), hosted plans later |
| C-02 | **Cloud plans** with machine size, disk and allowances, trial, cancel, usage meter, buy and upsell screens | Needs billing (ADR 0027) |
| C-03 | **Cloud bots can use your Mac** while the app is open: terminal, files, downloads, open apps and links, optionally screen; a job poll over a signed session, no open port; calls show in chat; Allow/Deny/Always cards; switch to turn off | After N-23 and N-14 |
| C-04 | **Sandboxed bot box** on the cloud: engine, shell and tools in an unprivileged sandbox, private data folder, loopback-only network with an egress gate, env allow-list | Only if a hosted runner ships |
| C-05 | **Bring your own VPS:** a Linux server you own becomes a bot's computer over SSH; a managed desktop container per bot; live screen; take-control over a local tunnel; never stores the SSH key | P11 remote hosts |
| C-06 | **Move to cloud:** move local bots to the cloud and back, with an offer and a progress scene | After C-01 |
| C-07 | **Files sync:** share chosen folders read-only to the cloud (never home, drive roots or the app's own data), stop sharing keeps a 30-day trash; bots' work comes down to a Documents folder | After C-01 |
| C-08 | **Team cloud:** one machine, several people; invite by signed link; roles Owner, Admin, Member; a bot's main chat is shared, "new conversation" is private to its author (even Admins cannot read it); per-bot sharing; one inbox per person; Members cannot connect apps or make webhooks | P13 |
| C-09 | **Organisations:** sign in to an organisation, its logo in the sidebar, shared bot icons, branding refresh on heartbeat | P13 |
| C-10 | **Organisation library:** admin publishes bot packages and skills; members add them in one click under "From organisation"; skills arrive switched on because the admin was the review | P13 |
| C-11 | **Share a department** (a group of bots) as one file: names, roles, instructions, look, skills text only (never scripts), size limits; import under Templates | Extend B-068 to groups (N-01) |
| C-12 | **Admin dashboard and API:** members, packages, branding, usage, audit; admin API v2 and per-bot API keys | P13 |
| C-13 | **Account and sign-in:** account gate, device sign-in, account menu, move account | ADR 0029 first |
| C-14 | **Self-hosting:** run the server on your own VPS with a pairing code; deploy guide; operations runbook; capacity limits | After N-23 |

## 2. Build order (each is one branch off `feat/newbot-parity`, one commit per task)

1. **Safety and control first:** N-02 Custom level + allow-list, N-04 tool selection, N-03 About me memory.
2. **Daily use:** N-16 chat polish, N-18 notifications, N-19 onboarding, N-01 templates.
3. **Proactive:** N-06 day routine card, N-07 suggestions, N-08 background jobs.
4. **Reach:** N-09 / N-10 connect apps, N-11 All models, N-15 call mode.
5. **Heavy:** N-13 browser pane, N-14 computer use, N-23 phone and relay.
6. **Later:** N-05, N-12, N-17, N-20 to N-22, N-24.

## 2b. Progress (2026-12-06, branch `feat/newbot-parity`)

| Id | State |
|---|---|
| N-01 starting roles | Built (6 roles, Settings → Data) |
| N-02 Custom allow-list | Built (exact commands, per workspace) |
| N-03 About me | Built |
| N-04 tool selection | Built |
| N-06 daily-brief card | Built (one card, one routine, only on a yes) |
| N-07 suggestions | Built (the agent detects the goal and calls `suggest_next_step`; rules and rest live in `belayd/src/notes/suggestions.ts`) |
| N-08 background jobs | Built as `terminal_watch` (wake on match or exit); no Telegram-style templates |
| N-09 / N-10 connected apps | **Partial.** Connect apps sheet (sidebar button): token apps (GitHub, Slack, Notion, Figma) with numbered guides and a hidden-token field, Linear by address; Google, Microsoft, Zoom, Dropbox and Jira are listed as "Soon" because they need a hosted sign-in. Command lines UNVERIFIED (never run). Per-buddy grants stay in Settings → Connectors |
| N-11 All models | Built (search + use; no price/context badges: agents do not report them) |
| N-13 browser pane | Built as a live picture of the agent's own browser window (refreshed, not streamed) with back/forward/reload/address. No separate profiles manager yet; not tried against a live Chromium in this session |
| N-14 computer use | **Partial** (lease and tools exist; spike B-026 open) |
| N-15 call mode | **Built** (wave button in the box: listen, send on a pause, read the reply aloud, listen again; press the face to cut in). Logic self-tested; the live microphone loop is UNVERIFIED on screen because it needs the mic and speech permissions |
| N-16 chat polish | Built: find, export, quote reply, pinned banner, reactions, day headings, New messages divider (this run only), Retry on failure. Day headings skip history restored from disk (it carries no time); reactions and pins are tied to the chat plus a fingerprint of the text |
| N-18 notifications | Built |
| N-19 onboarding | Built |
| N-21 diagnostics | Built as Settings → Data → Health check (engine, agents, connected apps, disk, three permissions; read only). No log doctor yet |
| N-24 faces | Built: twelve moods (thinking, searching, working, listening, happy, excited, love, surprised, confused, annoyed, sad, asleep) as eye shapes, brows and hearts on our own art, with small slow motion; state picks the face |
| Settings pages | Voice (voice, speed, read replies aloud, call pause), Artifacts (report count, open Library), General look (message colour, buddy order) |
| N-25 run inspector (from the Grok-bot notes) | **Built**: Library → Runs. Core `runs.json`; steps, timing, reported cost, rerun with changes, compare two runs. Rewind to an earlier state is not possible with the agents' CLIs. Tried on screen with fixture runs; a live agent turn is UNVERIFIED |
| N-26 model routing by task (from the Grok-bot notes) | **Built**: Settings → Models → Model routing; core `router.json`. Rules are plain keywords and length, not a model; a chat that began keeps its agent. Not tried with a live second agent (UNVERIFIED) |
| N-23 phone and relay | **Not built** (needs B-024 spike and owner accounts B-030) |

## 3. Rules while building

- Read the behaviour here, not newbot's source. If a detail is unclear, write UNVERIFIED and decide ourselves.
- No newbot code, CSS, copy, assets or skill text. Numbers that describe a feel may be reused (ADR 0018).
- Belay's default stays **Ask**; nothing here weakens the rope (ADR 0005, 0011).
- Update `CHANGELOG.md` and `docs/STATE.md` tickets (N-xx become B-0xx) in the same commit as the feature.
