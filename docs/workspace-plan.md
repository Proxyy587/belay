# Belay Workspace: notch + Crew buddy squads + parallel coding workspace + mobile

**Status:** accepted direction (2026-11-30): Crew buddies are unlimited named multi-agents with their own chat; Base camp and notch first; free now, sign-in and paid later. See ADR 0027 (`decisions/0027-buddy-squads-and-workspaces.md`, accepted).
**Builds on:** `product-vision.md` (rope, USPs), `buddies.md`, `crew.md`, `jarvis-roadmap.md`, `paradev-analysis.md` (what Paradev does).
**Clean room:** Paradev is MIT and may be vendored through `scripts/vendor.sh`. dusk bot (PolyForm) and Clicky-style behaviour are
read for feel only (ADR 0008, 0018). Unknowns are written UNVERIFIED.

> **In one line:** Belay is the **free, open-source control tower and workspace for every coding agent**: a notch that is always
> there, a base camp where **Crew buddies** (your named, characterful sub-agents) each work in their own worktree with their own chat and
> window, and a phone app to check in from anywhere. And nothing risky runs without your yes (the rope).

## 1. The product, in three surfaces and one engine

| Surface | Job | Where it lives |
|---|---|---|
| **Notch** (heyclicky + Dynamic Island feel) | Glance, answer, steer: who is working, who needs you, one-line talk, voice, the pointer | Always visible, any app. Built (shell); agents/buddies on demo data |
| **Base camp** (Paradev feel) | Work: sidebar of Crew buddies and workspaces, a chat per Crew buddy, terminals, Changes (diff, commit, PR), browser/ports | A native macOS window. A separate window per Crew buddy on demand |
| **Phone** | Check in: see, answer, approve, review diff, talk to a Crew buddy, from anywhere | Expo app, paired to your Mac by QR, end-to-end encrypted |
| **Engine: `belayd`** | Everything that decides: session bus, rope, Crew buddies, workspaces, git, routines, connectors | Local daemon (TypeScript on Bun). Same code can later run on a remote machine |

One model underneath (keep this vocabulary everywhere):

| Concept | Meaning |
|---|---|
| **Session** | One run of one agent, from anywhere (a terminal you started, a Cursor chat, a Crew buddy's task) |
| **Crew buddy** | A character with a job, memory, engine, own chat and own window; a sub-agent that works in a workspace |
| **Workspace** | A git worktree + branch + terminal(s) + the session(s) running in it. One task = one workspace |
| **Squad** | A goal split across several Crew buddies by a coordinator Crew buddy (join on real session state) |
| **Host** | A machine running `belayd`. Today only "this Mac"; later a remote machine |
| **Rope event** | Anything that needs a decision. One inbox, "Needs you" |
| **Routine** | Trigger + Crew buddy + goal |

## 2. Crew buddies: your named multi-agents

- A buddy is **a name you give to one of your agents**. Create as many as you like, like dusk bot or Grok companions. beepo is the coordinator and cannot be removed.
- **15 characters** exist as art (`brand/buddies`). Past 15 the character repeats and the Crew buddy gets the next free name from that character's pool (sprout, then bramble, clover...). Never a "2" suffix. Same character twice is two separate buddies.
- **Each Crew buddy has its own chat in Base camp:** thread, `notes.md` memory, engine (claude, codex, cursor-agent, gemini, local, API key; switchable), reach tiers, a worktree when it codes, mood, and an optional own window.
- **Safety stays, count limits go.** How many work at once is a setting (default 6, to protect your plan's rate limits); who may make Crew buddies and the reach/freedom rules from ADR 0026 stand.
- **Crew buddies as sub-agents of your agents too:** Claude Code or Cursor can call `belay.delegate` (MCP) and a Crew buddy does the work under the rope.

## 3. Architecture

```
┌──────────── Belay.app (Swift: renders and touches macOS) ────────────────────────┐
│ Notch (wings, pages, rope card, summon bar, pointer overlay, voice)               │
│ Base camp window: sidebar · Crew buddy chat · terminal (SwiftTerm, UNVERIFIED licence) │
│                   · Changes/diff · PR · ports/browser        Crew buddy windows         │
│ MacBridge: apps, files, Shortcuts, screen, accessibility, music, calendar          │
└───────────────▲──────────────────────────────────────────────────────────────────┘
                │ protocol v1 over a 0600 Unix socket (same schemas feed mobile)
┌───────────────┴──── belayd (TypeScript on Bun: decides) ─────────────────────────┐
│ SESSION BUS   adapters turn every agent into Sessions (hooks, logs, ACP, spawn)   │
│ ROPE          RiskEngine · ApprovalBroker · taint · audit (ADR 0005/0011)         │
│ WORKSPACES    worktree+branch lifecycle · git status/diff/commit/push · PR (gh)   │
│ BUDDIES       registry · router · memory · squads (spawn, delegate, wait/join)    │
│ ROUTINES · CONNECTORS · BELAY MCP · PAIRING (device keys) · LINK (LAN/relay)      │
└───────▲────────────────────▲───────────────────────────▲────────────────────────┘
        │ hooks              │ unix socket               │ spawns, supervises
   belay-hook shim      belay-ptyd (owns every shell;    claude · codex · cursor-agent ·
                        survives app quit)               gemini · opencode · local model
```

### 3.1 The decisions inside it

| # | Decision | Why |
|---|---|---|
| 1 | **Keep Swift renders / TS decides** (ADR 0001). Base camp is native SwiftUI, not Electron or a web view | Our edge is "tiny and native"; Paradev's weight is its weakness. Cost: terminal, diff and chat views are written in Swift |
| 2 | **`belay-ptyd`: a small separate process owns all shells** and survives quitting Belay | Paradev's best idea (§2 of `paradev-analysis.md`). Agents keep running when the window closes |
| 3 | **Two run modes per Crew buddy: terminal and chat.** Terminal = the real CLI in a PTY watched by hooks. Chat = a `HarnessAdapter` (Claude Agent SDK, Codex RPC, generic ACP) streaming typed events | Terminal is universal and cheap; chat gives native message UI, approvals and mobile-friendly output |
| 4 | **Agents run with approvals ON.** No `--dangerously-*` default. Rope cards come through hooks (terminal) or `approval_request` items (chat) | The trust edge over Paradev |
| 5 | **One protocol for notch, base camp and phone** (zod in `core/packages/protocol`, Swift types generated, mobile uses the zod types directly) | Mobile is a third client, not a rewrite |
| 6 | **Host abstraction from day one:** every workspace row carries a `hostId` (only "local" now) | Cloud and remote machines later without a data migration |
| 7 | **Hooks installer = marker-tagged, diff-previewed, cleanly removable** (Paradev pattern, our UX) | Trust; ADR 0004 |

### 3.2 Data (SQLite owned by `belayd`; Swift never writes it)

`hosts(id, name, kind)` · `buddies(id, character, name, job, engine, tiers, notes_path, made_by, depth)` ·
`workspaces(id, host_id, repo, worktree_path, branch, base, buddy_id, state, created, archived)` ·
`sessions(id, workspace_id?, buddy_id?, agent, mode, status, last_event, transcript_path)` ·
`rope_events(id, session_id, kind, request, decision, decided_by, at)` · `squads(id, goal, coordinator_id, state)` · `devices(id, name, pubkey, paired_at, revoked_at)`.

### 3.3 Protocol v1 additions (names only; schemas come in the spec step)

`workspace.create|list|archive|status`, `git.status|diff|stage|commit|push`, `pr.create|get|merge`, `terminal.open|input|resize|output`,
`chat.send|stream|steer|approve`, `buddy.create|update|spawn`, `squad.start|join`, `device.pair|revoke`, plus the existing session/rope/crew/routine messages.
Events are push-only over one stream with a replay cursor, so a reconnecting phone or window catches up (Paradev's journal idea).

## 4. Mobile (and its prerequisites)

**Scope v1:** list Crew buddies and workspaces with state; open a Crew buddy chat; send, steer, stop; answer rope cards (Allow/Deny/Always); read a diff and a PR; read terminal output
(read-mostly); voice-to-text prompt. Push notification "needs you".

**Stack:** Expo + React Native (Paradev proves it ships to iOS and Android from one codebase). Reuse zod types from `core/packages/protocol`.

**Pairing and transport (our own, because Paradev's relay is plaintext):**
1. Mac shows a QR: device-pairing token, the Mac's public key, LAN address and optional relay URL.
2. Phone scans, runs a key exchange (X25519, Noise-style handshake, UNVERIFIED library choice), stores the Mac's key. Mac lists and can revoke devices. Every frame is end-to-end encrypted.
3. **Same Wi-Fi:** Bonjour + direct socket. **Away:** a tiny relay that only splices ciphertext (control socket + dial-back, Paradev's shape), self-hostable on Cloudflare Workers; or the user's own Tailscale. Our relay never sees plaintext and holds no accounts.
4. **Push:** APNs/FCM needs a sender. Relay sends a content-free wake ("needs you"); the phone then fetches the real text over the encrypted link.

**Prerequisites you (the owner) must do:** Apple Developer Program (also needed for Mac signing/notarization), an Expo/EAS account, a Cloudflare account for the relay, App Store listing text and review demo host (Paradev needed a fixed review host: `apps/review-host`), APNs key. Mobile targets recent iOS only at first.

## 5. Cloud and remote hosts (prerequisites now, build later)

- A **host** is `belayd` + `belay-ptyd` running somewhere. On Linux, Bun runs it headless; no Swift needed. `belay host add user@box` installs it over SSH (Paradev's `hosts add` idea).
- **Closing the laptop** only keeps agents alive if they run on another always-on host. Be honest about this in the UI ("keep this Mac awake" toggle exists already: `KeepAwake`).
- **Needed first:** (a) host identity (stable key, not machine-id alone: two machines with one id evict each other in Paradev), (b) agent sign-in on the remote box through the vendor's own CLI (ADR 0025), (c) secrets handling that never stores tokens (ADR 0004), (d) a sandbox choice for unattended work (container or microVM; not Vercel-only), (e) the same E2E link as mobile.
- **Out of scope until asked:** our own hosted cloud, accounts, billing. AGENTS "Never" list stands (§7).

## 6. USPs and how we sell it

| # | USP | Proof |
|---|---|---|
| 1 | **Parallel agents you can trust.** Approvals stay on; the rope holds every risky step across every agent | Demo: 4 Crew buddies, one `rm -rf`/`git push --force`/prod DB step caught, one card |
| 2 | **Crew buddies, not terminals.** Named characters with a job, memory, own chat and own window. 15 to start, unlimited after | The roster in the notch; each Crew buddy a window |
| 3 | **Always there.** The notch shows state and takes a one-line command from any app; voice and pointer | 20-second hero clip |
| 4 | **Any agent, your subscription, $0 extra.** Claude Code, Codex, Cursor, Gemini, OpenCode, local models | Found-on-first-run screen |
| 5 | **Your phone, your Mac, nobody in the middle.** E2E-encrypted pairing, no account | Scan, answer an approval from the sofa |
| 6 | **Tiny, native, free, MIT.** ~20 MB, 0% CPU closed, no Electron | `performance.md` numbers on the site |

**Positioning table (re-verify every cell before launch; Paradev facts are from this analysis, others from `landscape.md`):**

| | Paradev / Conductor / Vibe Kanban | dusk bot / heyclicky | Belay |
|---|---|---|---|
| Parallel worktrees | yes | no | yes |
| Approvals on by default | no (bypass flags) | n/a | **yes, the rope** |
| Always-visible notch | no | partly | **yes** |
| Characters / personalities | no | yes | **yes** |
| Phone | paid | partly | **free, E2E** |
| Cost | free + paid mobile/cloud | paid / source-available | **free, MIT** |

**Go-to-market (consistent with "reach, free, build in public"):** (1) build in public on X with the daily rope card and the hero clip; (2) launch
`v0.1` = supervision + rope (the part that already has a story), then Workspaces, then squads, then mobile; (3) land on Hacker News/Product Hunt with the
"agents with the safety on" angle; (4) ship community packs: danger rules, adapters, Crew buddy packs, plugin-style skills; (5) docs and a one-line
`curl | sh` plus Homebrew cask after signing. **Money is an open owner decision** (§9): sponsors/donations fit the current rules; any paid relay or
cloud needs a new ADR because AGENTS says "never paid tiers, accounts, our own cloud".

## 7. Build order (each phase demoable alone; one `feat/` branch each)

| Phase | Ships | Demo that proves it | Status |
|---|---|---|---|
| 0 | Notch shell, Crew buddy demo UI, crew registry/router/routines in `core/` | The notch | Built |
| 1 | **See everything:** session bus, `belay-hook`, Claude/Codex hooks, installer with diff, real Agents page | 3 agents, right states <150 ms | Next |
| 2 | **Hold the rope:** approval card, Needs-you inbox, danger rules, audit | Approve/deny a real command from the notch | |
| 3 | **Workspaces:** `belay-ptyd`, worktree lifecycle, Base camp window (sidebar, terminal, Changes, PR), dev-port detection | Start a task, see it in its own worktree, commit and open a PR | |
| 4 | **Crew buddies think:** engines, chat adapters, memory, Crew buddy windows, name pool + 15-cycle | Talk to sprout in its own window | |
| 5 | **Squads:** `belay.delegate`, spawn, `wait`/join on session state, working-cap, squad view | "Fix these 4 issues": 4 Crew buddies, 4 worktrees, one review queue | |
| 6 | **Phone:** pairing, E2E link on LAN, mobile v1, push wake | Approve from the phone | |
| 7 | **Away + remote:** relay, remote hosts, headless `belayd` | Phone away from home; agents on a Mac mini | |
| 8 | **Hands and voice:** pointer, tiers 0–2, routines, connectors, push-to-talk | "pip, open the PR" | |
| 9 | **Ecosystem:** adapter/buddy/rule packs, skills, docs site, CLI | A stranger's adapter works | |

Phases 1-2 are the v0.1 launch and unchanged from ADR 0024.

### 7.1 Spikes to run before the phase that needs them (each writes `docs/spikes/<name>.md`)

1. **PTY owner** (before 3): Can Bun host a PTY (`Bun.spawn` terminal support is UNVERIFIED; Paradev avoids it) or do we write `belay-ptyd` in Swift (`forkpty`) or Node? Must survive app quit, re-attach with replay.
2. **Terminal view** (before 3): SwiftTerm licence and fit (MIT, UNVERIFIED), or embed xterm.js in a WKWebView. Measure CPU with 4 busy terminals.
3. **Chat adapters** (before 4): exact flags for `claude`/`codex`/`cursor-agent` non-interactive and resume; Claude Agent SDK licence terms for a free open-source app (ask Anthropic, see `product-vision.md` §6 #1).
4. **Pairing crypto** (before 6): library and handshake choice; threat model; revocation.
5. **Relay** (before 7): Cloudflare Worker + Durable Object splice, cost at 1k hosts, abuse limits.
6. **Rope on chat mode** (before 4): `canUseTool`-style approvals map onto our ApprovalBroker without a second approval path.

### 7.2 Parallel build lanes (for several agents at once; each lane owns its directories, merges through `core/packages/protocol`)

| Lane | Owns | First task |
|---|---|---|
| A · Bus + rope | `core/belayd/src/bus`, `rope`, `belay-hook` | A1 session store + Claude hooks |
| B · Workspaces | `core/belayd/src/workspaces`, `belay-ptyd` | PTY spike, then worktree lifecycle |
| C · Base camp UI | `apps/mac/.../BaseCamp` | Window shell on fake data, sidebar, Crew buddy window |
| D · Crew buddies + chat | `core/belayd/src/crew`, `chat` | 15-cycle and name pool, adapter spike |
| E · Mobile + link | `apps/mobile`, `core/belayd/src/link` | Pairing spike, then app shell |
| F · Web/docs/launch | `apps/web`, `docs/launch.md` | Site with the rope story |

Rule: only lane A/D edit the protocol; others request changes through a small PR to it. One branch per lane, `--no-ff` merges.

## 8. Risks

| Risk | Handling |
|---|---|
| Scope is huge | The order above; each phase demoable; v0.1 is phases 1-2 only |
| Native Swift terminal and diff views are real work | Spike 2; fall back to a WKWebView for the terminal only |
| Anthropic terms on launching `claude` from Belay | Ask before phase 4; supervising user-started sessions is fine and ships first |
| Rate limits when 6+ Crew buddies run on one subscription | Working-cap; show usage; queue extra |
| Crowded market | The rope + notch + free E2E phone is the combination; re-verify before launch |
| Mobile store review | Demo host, no purchase links (Paradev needed both), Apple Developer Program |
| Mac hands scare people | Tier model, visible "controlling" state, default off |

## 9. Decisions (2026-11-30)

1. Done: Crew buddies unlimited, own chat each, characters cycle with new names (ADR 0027).
2. Done: free now; sign-in planned and paid plans later, none built, no feature depends on an account yet.
3. Done: start with the **Base camp window and notch fixes**; native SwiftUI.
4. Open: lanes B (workspaces/PTY), E (mobile) and the spikes in §7.1 come after Base camp.
