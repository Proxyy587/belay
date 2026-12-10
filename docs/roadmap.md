# Belay roadmap: everything still to build, in order

**Written:** 2026-11-30. **Supersedes** the phase table in `workspace-plan.md` §7 (same direction, finer phases). **Read with:** `feature-matrix.md` (why each item), `STATE.md` (the tickets for the next work), `status.md` (what exists), ADRs 0022, 0024, 0026, 0027, 0028.

**The product, for normal people:** one Mac app where you give named helpers ("Crew buddies") a job, watch them work in the notch and in Base camp, and say yes or no to anything risky. Free and local first; your phone and the cloud come later.

**How to read a phase:** *Goal*, *Features*, *Demo that proves it*, *Prerequisites* (accounts, hardware, spikes), *Risks*, *Owner decides*. A phase ships only when its demo works on a real machine. Anything unchecked is **UNVERIFIED**.

**Today (see `status.md`):** notch shell, unlimited Crew buddies, crew core, git workspaces in `belayd`, Base camp UI, Settings inside Base camp, Smart notch switch, DMG with `belayd` compiled in. Agent replies, the session bus and approvals on real agents are not built.

---

## P1. See everything: the session bus and hooks
- **Goal:** every agent you already run shows up in Belay, with the right state, in under 150 ms.
- **Features:** `belay-hook` shim over a 0600 Unix socket; Claude Code and Codex hooks with an installer that shows a diff and removes cleanly (marker-tagged entries, as Paradev does); session store and states (working, waiting, done, error); presence detection for other agents (process and window); the real Agents list in the notch and the Base camp sidebar; "jump to terminal"; the notch's agent status light and wings for several sessions at once.
- **Demo:** three agents running in three terminals, all correct in the notch.
- **Prerequisites:** Codex CLI installed to test; Bun already in use. A0 spike passed (`docs/spikes/a0-hooks.md`).
- **Risks:** hooks are edited into the user's global agent config, so the script must stay inert outside Belay terminals and must re-find the socket after a restart.
- **Owner decides:** nothing new.

## P2. The rope: approvals you can trust
- **Goal:** nothing risky runs without your yes, and the default is safe.
- **Features:**
  - **Approval levels per Crew buddy:** *Ask* (default), *Auto-accept edits*, *Auto-review* (the agent vendor's own reviewer decides), *Full access* (needs a deliberate switch with a plain warning).
  - Approval card with Allow / Deny / Always. "Always" is a rule you made, never automatic.
  - Allow-lists of exact commands; danger rules (rm -rf, force-push, prod database, `curl | sh`, secrets); at least 50 rule tests.
  - Audit log: what ran, who asked, who said yes, when.
  - Taint rules (ADR 0011): untrusted content can never grant permission.
  - Fail open: timeout, crash or shutdown means "no decision", never "allow" (ADR 0005).
  - Voice yes/no and "no, use staging" steering (the user's own words, ADR 0020).
- **Demo:** approve a real command from the notch in under a second; a force-push is caught.
- **Prerequisites:** P1.
- **Risks:** approval fatigue (so batch, allow-list and remember); vendors' hooks differ in what they can hold (tier A, B, C in `product-vision.md` §5.1).
- **Owner decides:** the exact wording of the Full access warning.

## P3. Real engine runtime, and a terminal that survives app quit
- **Goal:** a Crew buddy actually answers and works, using the AI subscription you already pay for.
- **Features:**
  - **Chat mode** through adapters (Claude Agent SDK, Codex RPC, generic ACP) with typed events: messages, tool calls, plans, approvals.
  - **Terminal mode:** the real CLI in a PTY, watched by hooks.
  - **Engines:** `claude`, `codex`, `cursor-agent`, `gemini`, `opencode`, `grok`; local models through Ollama or LM Studio; your own API key.
  - **`belay-ptyd`:** a separate process owns the shells, so agents keep running when Belay quits; replay buffer on reattach; an embedded terminal pane in Base camp.
  - Sign-in only through the vendor's own CLI (ADR 0025); Belay never sees tokens.
  - Replies, steering and stop in the conversation; the "engine isn't built" notice goes away.
- **Demo:** talk to a Crew buddy in a workspace; quit Belay; reopen; the terminal is still running.
- **Prerequisites:** spikes (STATE.md B-0xx): PTY owner (can Bun host a PTY? else Swift `forkpty` or Node), terminal view (SwiftTerm licence and CPU with four busy terminals), exact non-interactive flags for each CLI, **the legal question to Anthropic about launching the user's own `claude` from Belay** (`product-vision.md` §6 #1).
- **Risks:** terms of service; CLI flag drift; rate limits.
- **Owner decides:** which engines to ship first (recommend Claude Code and Codex); send the Anthropic question.

## P4. Many agents at once: spawning and squads
- **Goal:** "fix these four issues" becomes four Crew buddies in four worktrees and one review queue.
- **Features:**
  - A Crew buddy makes Crew buddies (limits from ADR 0026/0027: depth, reach, six-message chain) and the **lineage** shows them live.
  - **Race agents:** send one prompt to several Crew buddies and compare their diffs side by side.
  - Hand-offs and **group rooms** (several Crew buddies in one thread, a default responder).
  - `belay.delegate` over MCP, so Claude Code or Cursor can use a Crew buddy as a subagent.
  - **Working-at-once** setting (default 6) and a queue for the rest.
  - **Usage and limit meters** per engine and per Crew buddy (session and weekly), shown in the sidebar and Settings.
  - Departments (sidebar folders) and a task board across buddies.
- **Demo:** four tasks, four worktrees, one queue; one card answers a risky step.
- **Prerequisites:** P3.
- **Risks:** rate limits on one subscription; CPU with many CLIs (measure).
- **Owner decides:** default working-at-once number.

## P5. Git, PR and review, in depth
- **Goal:** from "done" to "merged" without leaving Belay, and without surprises.
- **Features:** stage, commit and **push through the rope** (push is outward); PR create, checks and merge (via `gh`, optional); review comments sent to a running or new Crew buddy; **per-turn diffs**; "babysit a PR" (poll checks and wake the Crew buddy); commit and PR message writing; worktree cleanup (safe, only inside the managed root); conflict help; strip agent co-author trailers option.
- **Demo:** a Crew buddy's change becomes a merged PR, with one approval card for the push.
- **Prerequisites:** P2, P3. `gh` installed (Belay offers to help).
- **Risks:** GitHub-only first; other hosts later (T3 supports many).
- **Owner decides:** which Git hosts after GitHub.

## P6. The dev environment: browser, ports, scripts, editor
- **Goal:** run and look at what the Crew buddy built, inside Belay.
- **Features:** in-app browser pane with **dev-port detection** per workspace; **design mode** (click an element, say what to change, the Crew buddy gets the element and a screenshot); project scripts (**setup / run / teardown**) with workspace env vars; "Open in" your editor (default editor setting); a read-and-edit file view; a ports list.
- **Demo:** start the dev server in a worktree, see the page, click a heading, ask for a change, see it.
- **Prerequisites:** P3; WKWebView or Chromium choice (spike).
- **Risks:** process scanning cost (Paradev polls `ps`/`lsof`; measure ours).
- **Owner decides:** WKWebView (light) or embedded Chromium (CDP, heavier).

## P7. Computer use: agents that use your keyboard, mouse, browser and screen

**Goal:** a Crew buddy can do a chore on your Mac the way you would, while you stay in charge.

**The permission model (design):**

1. **One computer lease.** Only one agent holds the mouse and keyboard at a time. Others queue and see "waiting for pip". The lease is a single object in `belayd`; every hands action must carry it.
2. **Visible controlling state.** While a Crew buddy holds the lease: a coloured outline on the notch, its pointer visible on screen (`buddy-pointers.md`), and the menu bar item shows it. Nothing happens invisibly.
3. **Take it back instantly.** **Esc** (or a global hotkey, rebindable) revokes the lease at once and pauses the buddy. Moving your own mouse or typing also pauses it. It never moves your mouse while you use it.
4. **Four tiers per Crew buddy** (from `buddies.md` §6): *observe* (look at the screen, front app, clipboard on request), *errands* (open apps and links, Shortcuts, reveal, timers), *hands* (click, type, scroll through Accessibility, AppleScript), *sandbox* (a separate virtual computer; later). A Crew buddy starts at *observe*.
5. **Per-app allow-lists.** "Hands" works only in apps you listed ("pip may control Mail and Safari"). Everything else is refused with a card. "Always for this app" is a rule you made.
6. **Nothing outward without a card.** Sending, posting, paying, deleting, installing, or any shortcut that leaves the Mac needs a card each time, with no "Always" for money (ADR 0026).
7. **Human takeover.** For sign-in, captcha and two-factor: the Crew buddy stops, says why, and hands the screen to you; only a human can take it or give it back; the Crew buddy never sees a password. A Crew buddy **never defeats bot detection**: no solving services, no stealth; it waits out interstitials, then asks you.
8. **Permissions, asked once, at first use:** Screen Recording and Accessibility (macOS asks; Belay explains first in plain words and links to the right System Settings pane). Never at launch. If denied, the Crew buddy says what it cannot do.
9. **Cloud sandbox option.** Long unattended work runs in a virtual computer (container or microVM) so it never touches your screen (needs P11).
10. **Audit.** Every hands action is logged with the lease holder and the card (if any).

- **Features:** screenshot and window reading; Accessibility driver (evaluate `cua-driver`, Apache-2.0 UNVERIFIED, before writing our own); pointer overlay; the lease; the takeover flow; a per-buddy "Computer" tab with a live view.
- **Demo:** "pip, open the PR in Safari": the pointer moves, a card asks before the send, Esc stops it.
- **Prerequisites:** P2 (rope), signing (P14) so macOS permissions stick; the Apple Developer Program.
- **Risks:** Accessibility and Screen Recording on a free, ad-hoc-signed app are fragile; scary to users.
- **Owner decides:** whether *hands* is acceptable for a free open-source app at launch; default off.

## P8. Routines, schedules and triggers
- **Goal:** "every weekday at 8:30, summarise my inbox" just works, and you can see what it did.
- **Features:** schedules in plain words and cron; once, daily, interval within a window; **triggers** from app events (new email, GitHub issue), webhooks (a private URL per routine), and a code-only "checks" step so quiet ticks cost nothing; **keep-awake** before a due run and a **missed-run card** (shown, never silently replayed); each run opens a **workspace you can review**; pause, edit, undo; timezone.
- **Demo:** a morning routine runs and leaves a reviewable result.
- **Prerequisites:** P3 (a Crew buddy that can work), P9 for event triggers. The scheduler already exists in `belayd`.
- **Risks:** laptop asleep means no run (be honest in the UI); webhook security.
- **Owner decides:** none new.

## P9. Connectors, memory and skills
- **Goal:** Crew buddies know your stuff and can reach your tools.
- **Features:**
  - **Connectors:** calendar (EventKit exists), mail, GitHub, Linear, Slack, Notion, **any MCP server** (reuse the user's existing MCP config), per-buddy grants of which connector it may use. Read-only tools never ask; anything that sends asks.
  - **Vault:** saved logins and secrets a Crew buddy can use but **never sees** (typed straight into the tool, redacted from logs); 1Password later.
  - **Memory:** general notes plus per-buddy `notes.md`, editable and undoable; **import** from ChatGPT, Claude, `CLAUDE.md`, `AGENTS.md`; only lasting facts saved, secrets redacted.
  - **Skills:** `SKILL.md` per Crew buddy, saved revisions; a small bundled set for common jobs.
  - `belay mcp` server so any MCP agent can ask the notch, notify, or delegate.
- **Demo:** a Crew buddy reads your calendar, drafts a reply, and a card asks before it sends.
- **Prerequisites:** P2; OAuth apps for Google (owner).
- **Risks:** prompt injection through mail and web pages (taint rules); credential handling (ADR 0004).
- **Owner decides:** which connectors first (recommend calendar, mail, GitHub).

## P10. Mobile: the phone app
- **Goal:** answer an approval from the sofa.
- **Features:** Expo app (iOS first); **QR pairing** and an end-to-end encrypted link on the same Wi-Fi (Bonjour), then a **relay** that only moves ciphertext for away from home (self-hostable, or the user's Tailscale); a content-free **push wake** ("needs you") with the text fetched over the encrypted link; list Crew buddies and workspaces, chat, steer, stop, answer rope cards, read diffs and PRs, read terminal output, voice-to-text prompts; device list and revoke.
- **Demo:** scan, approve from the phone, then do it away from home.
- **Prerequisites:** Apple Developer Program, Expo/EAS account, Cloudflare account for the relay, APNs key, an App Store review demo host. Spikes: pairing crypto (X25519 / Noise-style, library UNVERIFIED), relay cost and abuse limits.
- **Risks:** store review; push needs a sender service; iOS version floor.
- **Owner decides:** host the relay ourselves (needs a new ADR) or require self-host or Tailscale.

## P11. Remote hosts and cloud agents
- **Goal:** agents keep working when the laptop is closed.
- **Features:** `belayd` and `belay-ptyd` headless on a Linux box or container; `belay host add user@box` over SSH; stable **host identity** (not machine-id alone: two machines with one id evict each other in Paradev); agent sign-in on the box through the vendor's own CLI; a sandbox for unattended work; the same E2E link as the phone; usage metering; honest copy ("this Mac must stay awake" unless a remote host is used).
- **Demo:** start a task on a Mac mini, close the laptop, finish it from the phone.
- **Prerequisites:** P3, P10. A Linux machine or cloud account to test.
- **Risks:** credential handling on shared boxes (ADR 0004); abuse and cost if we ever host it (see P13).
- **Owner decides:** whether Belay ever runs a hosted cloud (current rule: no; ADR 0027 leaves it for a later ADR).

## P12. Voice and the pointer
- **Goal:** talk to your Mac, and see where a Crew buddy points.
- **Features:** push-to-talk and "name, …" routing (Clicky, MIT, as the reference); on-device speech first; optional spoken replies and call mode; TTS options; the **pointer overlay** and Sketch overlay (a buddy draws to explain); proactive nudges, rare and dismissable, with a frequency cap.
- **Demo:** hold a key, say "willo, find the Bun docs", see the answer.
- **Prerequisites:** Microphone and Speech permissions; P7's overlay.
- **Risks:** latency budget; accidental activation.
- **Owner decides:** default hotkey (⌥Space clashes with Spotlight/Raycast; keep rebindable).

## P13. Accounts, sync, paid plans, sharing and the marketplace
- **Goal:** a way to fund the project without breaking the free, local promise.
- **Features:** optional sign-in; settings sync; **what is free and what is paid** decided in a new ADR (candidates: hosted relay convenience, cloud agents, team features, sync; local use, the notch, Crew buddies and workspaces stay free); teams and organizations later; **sharing a Crew buddy pack as a file** (a Crew buddy, its skills and routines, no secrets); a **marketplace** of Crew buddy, rule and adapter packs (vetted with `skill-vetting`); usage and billing.
- **Demo:** share a Crew buddy pack with a friend, who installs it in one click.
- **Prerequisites:** a payment provider and legal entity (owner); privacy policy.
- **Risks:** **no feature may depend on an account until the ADR says how** (ADR 0027 point 7).
- **Owner decides:** the free/paid line; whether to take payments at all.

## P14. Distribution and launch
- **Goal:** anyone can install Belay and trust it.
- **Features:** Developer ID signing and **notarization**; **auto-update**; Homebrew cask; a website and docs site (`apps/web`); the `v0.1` launch (P1 + P2 first, as in `product-vision.md` §8); a daily rope card for X; community adapter, rule and Crew buddy packs; contributor docs.
- **Demo:** download, open with a double-click, no warnings.
- **Prerequisites:** **Apple Developer Program (~$99/year)** and a Developer ID certificate (owner); a domain.
- **Risks:** notarization with a bundled `belayd` binary (needs hardened-runtime entitlements; UNVERIFIED).
- **Owner decides:** the final name check (Belay vs the repo name `beyleaf`); launch date.

---

## Accessibility for normal users

These apply to every phase. They are acceptance criteria, not extras.

- **First run in under two minutes:** find the AI tools you already have ("Found Claude Code and Codex"), show each one's level of support, ask once to install hooks with a plain diff, then offer a first task. Nothing runs until asked.
- **Plain-language copy:** sentence case, short, concrete. "Needs your OK", not "approval gate". No tracked-caps jargon on Base camp surfaces.
- **No git words by default.** A task is "a task"; a worktree is "its own copy of your project"; a branch is shown small. Advanced users can switch the git view on.
- **Templates for common jobs:** "Fix a bug", "Add a feature", "Explain this code", "Write tests", "Review my changes", "Summarise my day", "Clean up my Downloads".
- **Safe defaults:** approvals on (Ask), hands off, notifications calm, nothing outward without a card, no account needed.
- **Every state designed:** empty, offline, no engine, no project, denied permission, reduced motion.
- **Keyboard and VoiceOver:** every control reachable and labelled; a command palette (⌘K); text size and density settings.
- **Undo and recovery:** a Crew buddy's work is in its own branch, so "undo" is "archive this workspace"; removing a Crew buddy asks twice.
- **Tell the truth:** if something is not built or not verified, the app says so instead of faking it.
