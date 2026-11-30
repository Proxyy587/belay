# Belay: product status report

**As of:** 2026-11-30, branch `feat/base-camp`. **Read this first** if you're a new agent session: it says what exists, what's demo-only, what isn't verified, and where the plan lives. Details are in the linked docs.

> **Belay** is a free, open-source (MIT) **regular Mac app** (ADR 0028). Its home is **Base camp**: workspaces, buddies, tasks and Settings in one window.
> - **The product:** named helpers ("buddies") that work on your projects, each task in its own git worktree, with an approval layer (the rope) so nothing risky runs without your yes.
> - **The notch** is an optional feature ("Smart notch" in Settings): a calm Dynamic Island for the Mac showing what your buddies are doing and what needs you.
> - **Goal:** reach and reputation (build in public), free now; sign-in and paid plans are planned, nothing built (ADR 0027).
> - **Where to look:** `roadmap.md` (phases P1 to P14), `feature-matrix.md` (Paradev, T3 Code, dusk bot, Claude desktop vs Belay), `STATE.md` (the ticket board and handoff).

## 1. Where we are in one table

| Area | State |
|---|---|
| Research, product, plan, architecture | **Done:** `docs/` (landscape, verdict, product-vision, features-final, architecture, paradev-analysis, workspace-plan, feature-matrix, roadmap), ADRs 0001 to 0028 |
| Standalone app | **Built:** Dock app, real menu bar, Base camp at launch, Settings inside it, Smart notch switch, DMG with `belayd` compiled in (`apps/mac/scripts/make-dmg.sh`). Ad-hoc signed only |
| Base camp UI | **Built, demo data for running work:** title-bar tabs, rail (Workspaces, Buddies, Tasks, Routines), workspace list grouped by what needs you then by project, new-workspace prompt, conversation, side panel (environment, lineage, Changes with real diffs and commit), buddy profile, per-target windows, chat parts after chatcn. Custom dropdown, new side-panel Settings and title-bar alignment are **in progress** (STATE.md B-001 to B-003). UI rated 5/10 by the owner: expect polish rounds |
| Buddies | **Built (core + UI):** unlimited, 15 characters cycle with new names (ADR 0027); buddies make buddies with depth, reach and freedom rules (ADR 0026) |
| Workspaces (`belayd`) | **Built and tested:** projects, worktree per task, status, diff, local commit, archive (96 tests, `core/WORKSPACES.md`). Never pushes |
| Agent supervision (rope, A1 to A6) | **A0 spike passed** (hold, deny, allow, steer). Session bus, hooks and the real approval path are **not built** (P1, P2) |
| Engine runtime (buddies answering, terminal) | **Not built.** Buddies say so. "Run your agent here" opens your own CLI in Terminal (P3) |
| Notch shell | **Built and polished:** live activities, widgets and pages, themes, performance modes. Optional |
| Mobile, remote, cloud, voice, computer use, connectors | **Not started** (roadmap P7 to P12) |
| Brand | Mark system chosen (notch + point); `BrandSlot` is the one place the notch draws it |
| Distribution | Not public: needs the Apple Developer Program for signing and notarization (P14) |

## 2. What's built (apps/mac and core)

**Base camp (the app's home window):**
- **Shape:** Paradev's workspace shell with the buddy cast in it. Title bar with tabs, a 52 pt rail, a list, and a content card. Numbers were read from `refs/paradev`; no code or assets copied.
- **Workspaces:** pick a project (a git repo), describe a task, choose a buddy; belayd makes a worktree on `belay/<title>` and the prompt goes to that buddy. Side panel: open in Finder, Terminal or an editor; run your own `claude` or `codex` in a Terminal at the worktree; commit locally; Changes with expandable numbered diffs; lineage of buddies this one made.
- **Conversation:** your lines in a bubble, the buddy's as text, tool calls as rows, code blocks with Copy, suggestion chips, a lettered A / B approval card (demo data), a big composer with Ask or Task.
- **Buddies:** two-line list, profile with Details, Tasks, Routines (switches pause a routine).
- **Settings (page in Base camp):** the old panes (General, Widgets, Appearance, Agents, About). Smart notch switch first. A side-panel redesign is in progress.
- **Windows:** any workspace or buddy can open in its own window; positions are remembered.

**Notch (optional, Smart notch):**
- **Closed:** exactly the hardware notch, invisible. Live activities grow as two wings: music (real audio bars), screenshot copied, low battery, internet lost or back, timer.
- **Open:** pages of widgets in the user's order and sizes (Clock, Now playing, Timer, Stopwatch, Notes, Weather, Calendar, Last screenshot, System, Buddies, Routines, Tasks); edit mode; compact or expanded; a button that opens Base camp.
- **System:** screenshot auto-copy, Music and Spotify through notifications and guarded AppleScript, haptics on hover, menu bar item.

**Core (`belayd`, TypeScript on Bun):** protocol v1 over a 0600 Unix socket; crew registry, router, routines scheduler, task machine with limits (ADR 0026); engine detection and sign-in through the vendor's CLI (ADR 0025); git workspaces. Compiled into the app for the DMG.

**Demo-only:** everything labelled "demo" in Base camp (sample buddies, threads, tasks, routines, workspaces, diffs) appears only with `--buddies-demo`.

## 3. How it's built today
- **Swift 6, SwiftUI + AppKit,** built with SwiftPM and the Command Line Tools only (ADR 0013). `apps/mac/scripts/run.sh` builds, bundles, signs and launches; `make-dmg.sh` builds the DMG (release build plus `build-core.sh`).
- **Our own non-activating `NSPanel`** for the notch (ADR 0014), with themed tokens in `Tok` (ADR 0015).
- **`belayd` exists** (TypeScript on Bun) and holds the product logic; the app talks to it over protocol v1 (a 0600 Unix socket). **Not yet written:** the `belay-hook` shim and the session bus (P1), `belay-ptyd` (P3).
  - **Swift renders; TypeScript decides** (ADR 0001, `docs/architecture.md`).

## 4. Quality bars and where we stand
- **Design:**
  - `docs/design.md` (rules and anti-slop list) and `docs/ui-inventory.md` (every element, its job, its status, and the purpose test).
  - Feel references are captured in the `dusk-feel` skill.
  - `docs/notch-comparison.md` compares Belay with the Dynamic Island and Boring Notch.
- **Performance** (`docs/performance.md`):

  | State | CPU |
  |---|---|
  | Closed, idle | 0.0% |
  | Music bars | ~2–3% (was 11–20%) |
  | Open, timer ticking | ~1% (was ~10%) |
  | Open/close | ~3 ms per frame |

  - Memory: 17 MB.
  - Launch: ~60 ms of our own setup.
- **Tests:**
  - `scripts/beat-selftest.sh` (analyzer and its cost) and `scripts/widgets-selftest.sh` (grid over every order, span mix and column count; migration; hover rules).
  - XCTest needs Xcode, which isn't installed (ADR 0013).
- **Repo checks:** `.claude/skills/belay/scripts/verify-repo.sh` runs before every commit (provenance, ADR index).

## 5. Not verified yet (needs the owner or real hardware)
- **Standalone app:** a Finder double-click bringing Base camp to the front; the real (non-demo) new-workspace flow through the folder chooser; notarization with the bundled `belayd` binary.
- **Base camp:** every screen was checked in screenshots and by CPU time, not with real trackpad or keyboard use (drag, ⌘K, ⌘N, ⌘\\, tab close).
- **Live music cost** with the real audio tap while a song plays. The agent never starts playback.
  - Check: play a song, then `top -l 9 -s 1 -pid $(pgrep -x Belay) -stats pid,cpu`. The budget is ≤ 3%.
- **By hand:**
  - dragging widgets in the notch;
  - click-to-open mode;
  - Open at login (not toggled on the owner's Mac);
  - the battery change notification on plug or unplug;
  - the low-battery alert visuals;
  - the menu bar mark in light mode;
  - Spotify behaviour after it quits.
- **Possible small cost while the pointer moves:** 1–4% in `top` while the profile looks idle. Open item in `docs/performance.md`.
- **Several activities at once:** only one wing shows; the rest wait. Agents will need the minimal-presentation idea (`notch-comparison.md` §4).

## 6. How we work
- **Git:** one branch per major update (`<type>/<topic>`), one commit per task, merged into `main` with `--no-ff` (AGENTS.md). `main` is checked out in another worktree on this machine: leave it alone and push only when asked.
- **Before every commit:**
  - build with 0 warnings, then screenshot the changed state;
  - measure CPU if anything moves;
  - run the self-tests and `verify-repo`;
  - update `CHANGELOG.md` under `[Unreleased]`.
- **Unknowns are written UNVERIFIED.** Agents don't press system prompts, start playback or change the owner's settings.
- **Skills** (`docs/claude-skills.md`): `belay`, `belay-design`, `dusk-feel`, `swiftui-macos`, `frontend-design`, plus `ship-loop`, `work-habits`, `grill-me` from skills-kit. The ticket board is `docs/STATE.md`.
- **Subagent:** `.claude/agents/product-designer.md`.
- **Licences:**
  - vendor only MIT/Apache/BSD, through `scripts/vendor.sh` (ADR 0003);
  - dusk bot is PolyForm, so it's a local study clone only, never copied (ADR 0018);
  - Paradev is MIT and pinned in `refs.lock`: it may be vendored through `scripts/vendor.sh`;
  - Boring Notch is GPL, so we compare products only.
- **Debug flags** for screenshots and measuring: `--expand`, `--expanded`, `--span <kind>=<1|2|3>`, `--trace-input`, `--no-player`, `--start-timer`, `--edit-widgets`, `--flash-copied`, `--beat-demo`, `--cycle-open`, `--beat-probe`, `--settings --settings-pane <tab>`.
  - **Base camp and the app:** `--no-window` (notch only), `--basecamp`, `--buddies-demo` (sample crew, workspaces and diffs), `--open-workspace <id>`, `--buddy <id>`, `--new-workspace`, `--changes` (open the Changes tab with the first diff expanded), `--settings`, `--workspace-window <id>`, `--buddy-window <id>`, `--new-buddy`, `--no-core` (do not start `belayd`), `--core-dir <path>` (dev: run `belayd` from source). `BELAY_NO_CORE=1 scripts/run.sh` and `BELAY_BUNDLE_CORE=1` (release build with the compiled core).

## 7. What's next

Everything still to build is phase-wise in **`roadmap.md`** (P1 to P14) with demos, prerequisites, risks and owner decisions; the next tickets are on the board in **`STATE.md`**; the case against Paradev, T3 Code, dusk bot and Claude desktop is in **`feature-matrix.md`**.

### Right now (frontend, in progress)
- Custom dropdown component (B-001), new side-panel Settings (B-002), title-bar alignment (B-003).
- Then: light theme, command palette, shortcut editor, notification sounds, onboarding, empty states, accessibility pass (B-004 to B-011).

### Then (backend, in this order)
1. **P1 session bus and hooks** (B-016, B-017): every agent shows up.
2. **P2 the rope** (B-018): approvals on by default (Ask), levels, allow-lists, audit.
3. **P3 engine runtime and terminal** (B-012 to B-015 spikes, then B-019, B-020): buddies actually answer; shells survive app quit.
4. P4 multi-agent squads, P5 git and PR depth, P6 browser and dev environment, P7 computer use (the single "computer lease" model is in `roadmap.md`), P8 routines doing work, P9 connectors and memory, P10 phone, P11 remote and cloud, P12 voice, P13 accounts and plans, P14 signing and launch.

### Owner-only items (`docs/prerequisites.md`)
- Apple Developer Program and notarization (B-027); the Anthropic question about launching `claude` (B-028); the free/paid line (B-029); Expo, Cloudflare and APNs accounts for the phone (B-030); Codex CLI installed to test P1; check the items in §5 that only you can.
