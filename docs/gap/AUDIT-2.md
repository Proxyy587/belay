# Gap audit 2: Belay on main vs Paradev and T3 Code

**Written:** 2026-12-10, from `main` at 6d43781. **Replaces as the working list:** the tables in `paradev.md`, `t3code.md` and `MASTER.md` (those stay as research). **Rule:** every competitor claim has a source tag; "carried" means it comes from the older `docs/gap/` reports (static reads of `refs/` and docs, not re-checked today). Guesses are marked UNVERIFIED.

Source tags:
- **[P-rel]** https://github.com/paradevai/paradev/releases (read 2026-12-10)
- **[P-site]** https://paradev.com/ (paradev.ai redirects here; read 2026-12-10)
- **[P-repo]** https://github.com/paradevai/paradev (README, 2026-12-10)
- **[T-rel]** https://github.com/pingdotgg/t3code/releases (nightlies of 2026-12-08 to 12-10; the page text was cut at 100k characters, so older entries were not read)
- **[T-site]** https://t3.codes (2026-12-10)
- **[T-repo]** https://github.com/pingdotgg/t3code (README, 2026-12-10)
- **[carried]** older `docs/gap/paradev.md`, `t3code.md`, `duskbot.md`, `grok-claude-market.md`

## 1. What is new since `docs/gap/` was written

- Paradev v2.0.15 (12-06): stacked merge, merge queue and restack; cloud environments from chat with machine sizes; sign-in modal for signed-out chat agents; workspace moves carry Claude terminal sessions. v2.0.16 (12-08): cloud usage overage, cloud workspaces restart and unarchive [P-rel].
- Paradev site: Free (local, desktop, CLI), Pro (remote hosts, automations, mobile apps, Linear and Slack), Team and Ultra (cloud workspaces), Enterprise (SSO, SCIM, audit). iPhone Live Activity and Android app are recent; push is "coming" [P-site]. Agent list now includes Amp, Devin, Kimi Code, Mistral Vibe, Muse Code [P-site, P-repo]. 17.3k stars [P-repo].
- T3 Code nightlies 12-08 to 12-10: persistent Subagents side panel, subagent question answers, pop-out threads (beta), faster SSH reconnect, GitHub Enterprise Server PRs, file attachments up to 2 GiB locally or over Tailscale, non-blocking worktree deletion and shared-worktree protection, OpenCode context usage, subagent cards for local agents [T-rel]. 95.4k stars; Homebrew cask, winget, scoop, AUR, Nix, deb, curl installer, `npx t3@latest` [T-repo]. Providers: Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, any ACP agent [T-repo].
- Net: both competitors moved on cloud and mobile (not doable without owner accounts). The new local-doable items are stacked PRs and merge queue, subagent panel, SSH polish, GHES.

## 2. Belay today (checked by grep in `core/packages/belayd/src`, `core/packages/protocol/src`, `apps/mac/Sources`, not from STATE.md)

Built in code with tests, never seen on screen unless STATE says so: review loop (`workspaces/turndiffs.ts`, `review.ts`, `checkpoints.ts`, `ci.ts`, `prwatch.ts`; `TurnChangesViews.swift`, `RewindViews.swift`), steer (`agents/steer.ts`, `agent.steer`), fork and auto-resume (`agents/fork.ts`, `agent.fork`), usage page (`agents/usage.ts`, `UsageScreen.swift`), Paradev import (`workspaces/paradevimport.ts`), notification policy (`notify/policy.ts`), files, search and editor with conflict check (`files/`, `FilesPanel.swift`), dev ports (`workspaces/ports.ts`, `files/ports.ts`), WKWebView pane (`BrowserPanel.swift`), headless belayd and paired devices (`remote/`), plugin install with diff (`plugins/service.ts`), ACP agents (`agents/acp.ts`, `engines/catalog.ts`), onboarding, light theme, shortcut editor, Vault, runs inspector, rooms, races, voice.

Checked and found **not** there (zero hits): GitLab, Bitbucket, Forgejo/Gitea, Azure DevOps hosts; Jira (only a "coming" tile in `ConnectApps.swift`); stacked PRs or merge queue; Mermaid; localisation files; Telegram or Discord; take-control or secret-request cards; plain-language narration; share card; attachments gallery; log doctor; bulk actions or board; multi-repo; file create/rename/delete (protocol has list, find, search, read, write only); split diff; settings export; SSH hosts; shell completion (the `belay` CLI has 7 commands, `docs/cli.md`); side chats; Zen mode.

Partial: Amp is detected but marked no-chat (`more-agents.test.ts`); the agent browser tools drive the user's Chromium over CDP, not the in-app pane; plugin install takes a typed source only (no catalog or updates); `belayd --headless` exists but no launchd service installer; pairing is cleartext until a Noise transport (ADR 0041).

Board hygiene found in `STATE.md` (not fixed here): B-041, B-042 and B-025 appear twice; B-056 and B-058 appear as both done and todo; B-029 names "ADR 0029" but that number is taken (the draft is 0042).

## 3. Gap table

Columns: feature; who has it; Belay status (Built, Partial, Gap); user value 1 to 5; effort S, M, L; doable locally without owner accounts (yes, no, or part); ticket. "none" means not ticketed (low value, or blocked); the reason is in the last column of that row.

### 3.1 Versus Paradev

| Feature | Who | Belay | Value | Effort | Local, no owner accounts | Ticket |
|---|---|---|---|---|---|---|
| Stacked PRs, merge queue, restack | Paradev [P-rel] | Gap | 3 | M | yes (needs `gh`, user's own login) | B-084 |
| Design Mode (element picker to agent) | Paradev [P-site] | Gap | 4 | L | yes | B-096 |
| Agent-drivable browser pane with take control | Paradev [P-repo, skill list]; T3 [carried] | Partial (CDP on user's Chromium) | 5 | M | yes | B-094 |
| Browser tabs, history, viewport; preview URL chip | Paradev [P-repo] | Partial (one WKWebView) | 3 | M | yes | B-097 |
| Sign-in request for signed-out agents | Paradev [P-rel] | Gap | 4 | M | yes | B-095 |
| Fix-checks and address-comments buttons, resolve threads | Paradev [carried] | Partial | 4 | S | yes | B-088 |
| Auto-name workspace and branch from prompt | Paradev [carried] | Gap | 3 | M | yes | B-087 |
| CLI breadth (terminals, ports, scripts), `schema`, `completion` | Paradev [P-repo, carried counts] | Partial (7 commands) | 4 | M | yes | B-099 |
| Plugin marketplace with versions | Paradev [carried] | Partial | 3 | M | yes | B-100 |
| More agents (Amp, Droid, Kimi, Mistral Vibe, Devin, Kiro, Pi, Muse, fx) | Paradev [P-site, P-repo] | Partial (8 over ACP unverified live; custom ACP by command works) | 2 | M | part (each needs its CLI) | B-089 |
| Hosts added by SSH; run remotely | Paradev [carried]; T3 [T-rel] | Gap | 4 | L | part (needs a second box or Remote Login) | B-103 |
| Multi-repo workspaces | Paradev (cloud only) [carried] | Gap | 3 | L | yes | B-110 |
| Board and list views, pin, groups, bulk delete with preview | Paradev [carried] | Partial | 4 | L | yes | B-109 |
| Restore a deleted or merged workspace | Paradev [carried] | Partial | 3 | S | yes | B-112 |
| File explorer git marks, create/rename/move, image and Markdown viewer | Paradev [carried] | Partial | 3 | M | yes | B-111 |
| Settings get/set, many settings pages | Paradev [P-repo] | Partial | 2 | S | yes | B-102 |
| `doctor` flow | Paradev [P-repo, skills] | Gap | 3 | S | yes | B-093 |
| Sessions with no project (scratch folder) | Paradev [carried] | Gap | 2 | S | yes | none (small; fold into B-087 if time) |
| Port labels, copy gitignored files into worktrees, wait-for-setup toggle | Paradev [carried] | Gap | 2 | S | yes | none (low value; setup scripts cover the second) |
| Import external Claude/Codex sessions | Paradev [carried] | Gap | 2 | M | yes in principle | none: ADR 0004 forbids reading session files; owner would have to relax it |
| Teleport a workspace between hosts | Paradev [P-rel: workspace moves] | Gap | 2 | L | no (needs SSH hosts first) | none until B-103 ships |
| TypeScript SDK | Paradev [P-site] | Gap | 2 | M | yes | none: `belay` CLI and MCP cover agents; revisit after B-099 |
| Pages with hosted share links and pinned comments | Paradev [P-site] | Partial (local pages) | 3 | M | no (hosted) | none; belongs to the paid line (ADR 0042 draft) |
| Cloud workspaces, environments | Paradev Team/Ultra [P-site] | Gap | 3 | L | no (hosting, billing) | B-081 (owner) |
| Mobile apps, Live Activity, push | Paradev Pro [P-site] | Gap (headless + pairing exist, ADR 0041) | 5 | L | no (Apple, Expo, APNs accounts) | B-074, B-030 (owner) |
| Slack bot (hosted) | Paradev [carried] | Gap | 2 | L | no | none; B-101 is the no-hosting version |
| Auto-update, signed install, Homebrew | Paradev (dmg, brew tap) [P-repo] | Gap | 5 | M | no (Apple Developer ID) | B-027 (owner) |
| Linux desktop (experimental) | Paradev [P-repo] | Gap, by design | 2 | L | yes but out of scope | none (master plan D4) |
| Codex end to end on a real install | all | Built, never run live | 5 | M | part (needs Codex login) | B-071 (existing) |

### 3.2 Versus T3 Code

| Feature | Who | Belay | Value | Effort | Local, no owner accounts | Ticket |
|---|---|---|---|---|---|---|
| Subagents side panel, subagent questions | T3 [T-rel] | Partial (names on Agents page) | 4 | M | yes | B-092 |
| Switch provider mid-thread with bounded summary | T3 [T-site, T-repo] | Gap | 4 | M | yes | B-092 |
| Side chats (`/side`, `/btw`), `/goal`, chore model | T3 [carried] | Gap | 3 | M | yes | B-091 |
| Git hosts: GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps | T3 [carried] | Gap | 4 | L | yes (user tokens) | B-085 |
| GitHub Enterprise Server PRs; Jira Cloud issues | T3 [T-rel; carried] | Gap | 3 | M | yes | B-086 |
| Clone and publish a repo from the app | T3 [carried] | Gap | 3 | M | yes | B-087 |
| Storage cleanup rules, auto-settle, safe worktree deletion, copy-on-write checkout | T3 [T-rel; carried] | Partial | 3 | M | yes | B-112 |
| Split/unified diff, find in diff, commits list, colourblind palette | T3 [carried] | Partial | 3 | M | yes | B-107 |
| Large paste to attachment, big attachments, attachment gallery | T3 [T-rel; carried] | Partial | 3 | M | yes | B-104 |
| Send-and-go-next, stash, recall, `@` threads, `#` PRs, cite reply | T3 [T-rel; carried] | Partial | 3 | M | yes | B-105 |
| Zen mode; message search in palette | T3 [carried] | Gap | 2 | S | yes | B-108 |
| Prompt and thread links, copy reference | T3 [carried] | Gap | 3 | M | yes | B-106 |
| SnapShots (global capture of window plus text) | T3 [T-rel] | Gap | 4 | M | yes (user grants Screen Recording) | B-098 |
| Element picker and annotations | T3 [carried] | Gap | 4 | L | yes | B-096 |
| Secret card, 1Password references | T3 [carried] | Partial (Vault, no card) | 4 | M | yes (`op` is the user's) | B-095 |
| Doctor, diagnostics, trace export | T3 [carried] | Partial (run inspector) | 3 | S | yes | B-093 |
| Accessibility: announcements, focus map | T3 [carried] | Partial | 3 | M | yes | B-113 |
| i18n with 11 locales | T3 [carried] | Gap | 3 | L | yes | B-080 (existing, after UI settles) |
| Pinned, Active, Settled, Snoozed sections; groups | T3 [carried] | Partial | 3 | M | yes | B-109 |
| Multi-repo projects | T3 [carried] | Gap | 3 | L | yes | B-110 |
| File browser/editor with viewers | T3 [carried] | Partial | 3 | M | yes | B-111 |
| Headless background service (launchd), restart continuation | T3 [carried] | Partial | 3 | M | yes | B-099 |
| SSH hosts, fast reconnect | T3 [T-rel] | Gap | 4 | L | part | B-103 |
| Agent browser access with Take control | T3 [carried] | Partial | 5 | M | yes | B-094 |
| Pop-out threads (beta) | T3 [T-rel] | Partial (per-target windows) | 2 | M | yes | none (low value) |
| Review guides (agent-written PR tour) | T3 [carried] | Gap | 2 | M | yes | none (P2) |
| Screen recording of browser, cookie import, iOS simulator and Android emulator | T3 [carried] | Gap | 2 | M to L | yes | none (niche; revisit after the browser tickets) |
| Sparse checkout, submodule modes | T3 [carried] | Gap | 2 | M | yes | none |
| Custom themes, VS Code theme import | T3 [carried] | Partial | 2 | M | yes | none |
| Managed policy (JSON, MDM) | T3 [carried] | Gap | 2 | M | yes | none; team feature, paid line |
| Durable code workflows (Labs) | T3 [carried] | Partial (automations) | 2 | L | yes | none |
| iOS and Android apps, push, T3 Connect, hosted web client, guest links | T3 [T-site, T-repo] | Gap | 5 | L | no (accounts, hosting) | B-074, B-030, B-081 (owner) |
| Package managers (brew cask, winget, scoop, AUR, Nix, deb, curl, npx) | T3 [T-repo] | Gap (DMG only) | 4 | M | part (a tap file is local; a signed build is not) | B-027 (owner) |
| Windows and Linux | T3 [T-repo] | Gap, by design | 2 | L | yes but out of scope | none (master plan D4) |
| Plain-language narration, goal-run card | dusk bot [carried] | Gap | 4 | M | yes | B-090 |
| Telegram and Discord approvals | dusk bot [carried] | Gap | 4 | M | yes (user's own bot token) | B-101 |
| Share card, attachments gallery, Mermaid | dusk bot [carried] | Gap | 3 | M | yes | B-106, B-104 |

## 4. Where Belay is ahead (keep leading with these)

| Strength | Evidence | Competitor position |
|---|---|---|
| Approvals on by default, fail open, never auto-allow, untrusted text cannot grant permission | ADR 0005, 0011; `rules/`, `agents/rules.ts` | Paradev launches some agents with bypass flags [carried]; both competitors lead with speed, not supervision |
| Never reads agent credentials or session files | ADR 0004 | T3 and Paradev read local histories for usage and import [carried] |
| The notch and the glanceable "needs you" surface | `apps/mac/Sources/Belay/Notch` | none |
| Native Swift app, no Electron | `apps/mac` | both are Electron [carried] |
| Crew buddies and rooms, per-buddy voices, notes, handoffs | `crew/`, `rooms/`, `notes/`, `BuddyVoices.swift` | none |
| Races: one prompt, several worktrees, diff compare | `races/`, `RaceScreen.swift` | none found |
| Local, MIT automations with schedules, webhooks, file and git triggers, catch-up after sleep | `automations/` | Paradev puts automations in Pro [P-site] |
| Voice in, read-aloud, call mode | `Voice/` | T3 has dictation [carried]; Paradev none found |
| Vault: logins an agent uses but never sees | `vault/`, B-064 | T3 has references [carried] |
| Run inspector, model routing, work memory, emergency stop | `runs/`, `router/` | none found |
| Paradev importer (configs, worktrees, PR or branch as a workspace) | `workspaces/paradevimport.ts` | none |
| Headless belayd with Ed25519 pairing and no hosted relay | `remote/`, ADR 0041 | T3 offers T3 Connect as a remote option [T-repo]; Paradev remote access is a Pro feature [P-site] |

Caveat: much of this is built and tested but not yet seen working on a real screen or with real agent CLIs (STATE.md, "Never seen on screen"). Say "built" until the owner's live check.

## 5. Tickets and clusters

New tickets start at B-084 in `docs/STATE.md`; one file each in `docs/tickets/`. Clusters are chosen so different clusters mostly edit different files and can be built by parallel agents. Inside a cluster, run tickets in the order listed.

| Cluster | Theme | Tickets | Main files |
|---|---|---|---|
| A | Git hosts, PRs, issues | B-084, B-085, B-086, B-087, B-088 | `belayd/src/workspaces/{gitflow,pulls,ci,review,names}.ts`, `belayd/src/{hosts,issues}/`, `PullsScreen`, `IssuesScreen`, `NewWorkspaceScreen` |
| B | Agents, engine, diagnostics | B-089, B-090, B-091, B-092, B-093 | `belayd/src/{agents,engines,tasks,diagnostics}/`, `protocol/src/agents.ts`, new Swift files |
| C | Browser pane and capture | B-094, B-095, B-096, B-097, B-098 | `belayd/src/{tools/browser,vault}`, `BrowserPanel`, `BrowserPane`, `MacBridge/` |
| D | CLI, plugins, bridges, remote | B-099, B-100, B-101, B-102, B-103 | `belayd/src/{cli,plugins,bridges,remote,hosts-ssh,backup}/`, Settings pages |
| E | Chat surface | B-104, B-105, B-106, B-107, B-108 | `ComposerKit`, `ChatParts`, `ChatBubble`, `DiffLogic`, `TurnChangesViews`, palette files |
| F | Workspace organisation, editor, accessibility | B-109, B-110, B-111, B-112, B-113 | `CampSidebar`, `Workspaces`, `FilesPanel`, `belayd/src/{files,workspaces/service}`, Design controls |

Known overlaps to schedule, not to avoid:
- `ConversationView.swift` and `ComposerKit.swift` are touched by B (B-091, B-090) and E; keep the B edits to slash-menu entries and one hook and put new views in new files.
- `workspaces/service.ts` and `protocol/src/workspaces.ts` are touched by A (B-087), D (B-103, host field only) and F (B-109, B-110, B-112); build F before D's B-103, and A's B-087 first.
- C's B-094 blocks three C tickets; B-098 is independent.
- `Settings/*` pages are touched by A, C, D; each adds its own page file.

Suggested order by user value: B-094, B-088, B-092, B-099, B-101, B-085, B-109, B-090, B-098, then the rest. Existing owner-blocked items stay where they are: B-027, B-029, B-030, B-074, B-081; B-071 needs a Codex install.

## 6. Monetization and market fit

**Positioning (unchanged from `MASTER.md`):** the free, open-source control room for Claude Code and Codex, in your notch, with approvals that cannot be skipped by accident. T3 Code (95k stars, free, MIT) already owns "free and fast"; Paradev (17k stars, free tier plus Pro) owns "worktree manager with cloud". Belay does not win on breadth. It wins on trust, glanceability and migration from either.

**What stays free (proposed in ADR 0042):** everything that runs on the user's machine, including automations, the CLI and MCP, headless and LAN or Tailscale pairing, all agents, review, files, browser, Vault, plugins, importers. Reason: Paradev charges for automations and mobile [P-site] and T3 charges for nothing [T-site]; gating local features loses the comparison with T3 and the trust story.

**What to charge for later (only where we pay to run it):** relay and push for the phone app when direct connection is not possible; hosted 24/7 Crew buddies (B-081); hosted share pages and guest links; encrypted sync across devices; team policy, SSO and audit export. Pricing numbers are not proposed; they need an owner decision and a billing account.

**Distribution, in order:**
1. Signed and notarized DMG with auto-update (B-027, owner). Everything below waits on this; a launch without it earns "can't install" comments (`MASTER.md` section 5).
2. Homebrew: our own tap first (`brew install --cask belay` from a tap), then a request to homebrew-cask once the build is notarized and has a stable download URL (UNVERIFIED: cask acceptance rules and stars threshold; check before promising). T3 and Paradev both ship brew installs [T-repo, P-repo].
3. README: 20-second demo of the notch catching a dangerous command, the Homebrew line, and a "what Belay never reads" security paragraph.
4. Comparison pages (vs Paradev, vs T3 Code) written from the tables here and re-checked against each vendor page the week of launch; no claim without a source tag.
5. Migration importers as the acquisition hook: Paradev import is built; add Conductor and T3 thread import only if their formats can be read without breaking ADR 0004 (UNVERIFIED); document "bring your `.paradev/` and worktrees in one click".
6. Share card (ticket B-106) as the opt-in referral loop.
7. Launch gate unchanged: notarization, live-verified Codex, review loop checked on screen, migration checked on a real Paradev project.

**Honest risks:** solo maintainer against two funded teams; macOS only; 30 tickets here is a lot, so ship cluster C and A first because they close the two most visible gaps (agent-driven preview, non-GitHub hosts and stacked PRs).

## 7. UNVERIFIED in this audit

- Competitor rows tagged [carried] were not re-read today; releases and site pages were.
- The T3 releases page was read to 100,000 of 144,066 characters; older nightlies were not read.
- Whether Amp, Kiro, Pi, Muse Code, fx or Droid speak ACP.
- Whether T3's `packages/ssh` and git-host clients can be vendored (licence is MIT per README; file fit and dependencies unchecked).
- Homebrew cask acceptance rules.
- Belay "Built" means present in code with tests, not working on screen.
