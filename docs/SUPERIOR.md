# Why Belay, and how it gets better than T3 Code, Paradev and Grok Bot

**Written:** 2026-12-10 by the product designer and CTO pass. Competitor facts come from `docs/gap/AUDIT-2.md`
and `docs/gap/MASTER.md` (source-tagged there). Belay facts come from `docs/STATE.md`. Anything not run live stays
UNVERIFIED.

## The honest picture

| | T3 Code | Paradev | Grok Bot | Belay |
|---|---|---|---|---|
| Shape | Fast chat UI over agent CLIs | Worktree manager with cloud and mobile | One cloud teammate | **Local control room for every agent, in the notch** |
| Where it runs | Desktop and web | Desktop; cloud on paid tiers | xAI's cloud | Your Mac; paired devices opt-in |
| Safety default | Agent's own mode | Agents launched with bypass flags | Cloud sandbox | **Ask first. Fail open, never auto-allow** |
| Glanceable status | No | Sidebar | No | **Notch, always visible, 0% CPU closed** |
| Many agents at once | Yes | Yes | One | Yes, plus helpers and Crew buddies |
| Price | Free | Free local, Pro/Team paid | Subscription | **Free and MIT; paid only for what costs us money** |

Competitors out-run us on cloud environments and native phone apps. Those need accounts only the owner can create
(B-027, B-030, B-074). We do not pretend otherwise.

## Five reasons to switch (the claims we can defend)

1. **The rope.** Every risky step becomes a card you can answer from the notch, keyboard or voice. Nothing is
   auto-allowed on a timeout, crash or shutdown (ADR 0005). Paradev's default is to bypass; ours is to ask.
2. **One place for every agent.** Claude Code and Codex, plus Gemini, Cursor, Copilot, Grok Build, Antigravity and
   any ACP agent. Switch agent mid-thread, fork a session, continue with another agent, auto-resume.
3. **Never touches your credentials.** Belay runs your own CLIs and never reads agent auth or session files
   (ADR 0004). T3's telemetry is a live complaint; ours is none by default.
4. **Review that closes the loop.** Per-turn diffs, rewind, inline comments sent to the agent, one-tap fix of
   failing checks, PRs on GitHub, GitLab, Bitbucket, Forgejo/Gitea and Azure DevOps.
5. **Reachable anywhere you already are.** The `belay` CLI, an MCP server for outside agents, and approvals from
   your own Telegram or Discord bot (outbound only, ADR 0044), plus headless `belayd` for paired devices.

## What "superior" means in product terms

Superior is not a longer feature list. It is three promises none of the three rivals makes together:

- **Safe by default** (Paradev bypasses, Grok Bot is a black box).
- **Local and free forever** (Grok Bot is cloud-only, Paradev gates remote and automations).
- **Glanceable** (nobody else lives in the notch).

Everything on the board is judged against those three.

## What shipped on 2026-12-10

Merged into `main`: git hosts and PR flow (A), CLI 2 and chat bridges (D), turn narration, goal card, subagents
panel and agent switching (B), composer flow and diff polish (E), workspace board, focus and VoiceOver (F).
944 `belayd` tests pass, `swift build` has 0 warnings, 28 Swift selftests pass.

**Not merged:** cluster C (agent-driven browser pane, sign-in cards). Its worktree is mid-rebase. Half-finished work
is parked on branches `wip/cluster-b-side`, `wip/cluster-d-catalog`, `wip/cluster-e-attach`, `wip/cluster-f-editor`.

## Gaps that decide whether we win (in order)

1. **Live verification.** Real hooks, real Codex, real `gh`, real Linear. Most features are tested against fakes only
   (`docs/gap/verify-live.md`). A launch with a broken first run loses everyone.
2. **Signed install** (B-027, owner): Developer ID, notarization, Sparkle, Homebrew cask. Until then the DMG needs
   right-click, Open.
3. **Phone** (B-074, owner accounts): the biggest audience we cannot reach yet.
4. **Cluster C**: the agent-drivable browser pane and Design Mode, Paradev's most visible feature.
5. **Finish the parked work**: side chats, plugin catalog, attachments and Mermaid, editor upgrades.
6. **Free and paid line** (draft ADR 0042) accepted, so the cloud tier is a promise not a surprise.

## Launch gate

Follow `docs/gap/MASTER.md` §5: do not announce until items 1 and 2 above are done. A downloadable build and a
landing page exist today (`apps/web`); a public announcement should wait for the owner's live check.
