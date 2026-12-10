# 0042: The free and paid line (DRAFT for the owner)

- **Status:** proposed (2026-12-10). **Not accepted.** The owner decides B-029; this is a draft to react to. If accepted it would supersede the "Never: paid tiers" line in `docs/features-final.md` and the "never our own cloud computer" line, and it would become the ADR that B-029 and B-081 name (B-029 says "ADR 0029"; that number is taken, so this file is 0042).
- **Context:**
  - Belay is MIT and free today (ADR 0027: nothing depends on an account until a new ADR). The master plan (`docs/gap/MASTER.md` D3) proposes "local free forever, paid only for things that cost us money to run". `features-final.md` still says "Never: paid tiers". These conflict.
  - Competitors, read 2026-12-10: Paradev is MIT with a free plan (one user, local workspaces, desktop app, CLI) and a Pro plan that adds remote host access, automations, mobile apps and Linear and Slack integrations; Team and Ultra add cloud workspaces with pooled GB-hours; Enterprise adds SSO, SCIM, audit logs ([paradev.com](https://paradev.com/)). T3 Code is MIT and describes itself as "free, open source and fast", with no paid tier listed on its page ([t3.codes](https://t3.codes)); it has about 95k stars and Paradev about 17k ([github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code), [github.com/paradevai/paradev](https://github.com/paradevai/paradev)). T3 Connect pricing (free for 3 hosts) comes from the older gap doc, not re-checked.
  - Paradev puts local automations and mobile behind Pro. T3 gives most things away. Belay's wedge is trust and the notch, not a feature gate.
- **Decision (proposed):**
  1. **Free and MIT forever, no account needed:** everything that runs on the user's own machine. That includes the notch and Base camp, all agents and adapters, approvals and danger rules, review loop, checkpoints, files and editor, browser pane, automations (schedules, webhooks, file and git triggers, provider triggers), the `belay` CLI and MCP, plugins and skills, migration importers, Vault, backup and settings export, voice, headless belayd, device pairing over LAN or Tailscale, and a bring-your-own-token Telegram or Discord bridge. Source-available gating of any of these is not allowed.
  2. **Paid, later, only for things that cost us money to run or that are for organisations:** (a) a hosted relay and push (APNs) for the phone app when the user has no LAN or Tailscale path; (b) the hosted cloud tier of B-081 (Crew buddies running 24/7 on a machine we host); (c) hosted share pages and guest links; (d) encrypted sync of settings, notes and buddies across devices; (e) team features: managed policy, SSO, audit export, shared catalogs.
  3. **No feature that works locally today is ever moved behind a paywall.** A paid feature must name the cost it covers (servers, push, storage, support).
  4. **Nothing requires an account before this ADR is accepted and the first paid thing ships.** The account is created only when the user turns on a paid service.
  5. **Telemetry stays off by default** (master plan D8). Billing data lives in the hosted service only.
- **Alternatives considered:**
  - Paradev's split (automations and mobile in Pro): rejected, it puts the most-wanted local features behind a gate and gives T3 Code (free) an easy comparison line.
  - Everything free, donations only: simple and honest, but leaves no way to pay for relay, push and hosted compute, which have real running costs.
  - Open core with closed Mac app: rejected, it breaks the MIT promise that answers the Conductor and Vibe Kanban shutdown fear (`MASTER.md` D3).
- **Consequences:**
  - The README, site and `features-final.md` change one line each ("free forever for local use; paid only for hosted services").
  - B-074 (phone app) is built with two routes: direct (free) and relay (paid). B-081 needs its own design ADR and a billing provider chosen by the owner (UNVERIFIED which; needs an owner account).
  - Pricing numbers are deliberately not set here.
- **Owner questions:**
  1. Do you accept item 1, in particular that automations stay free?
  2. Is a paid cloud tier still wanted, or should the project stay donation-funded?
  3. Which of (a) to (e) do you want first?
