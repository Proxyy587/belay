# 0048: Event triggers are proven by a signature or the bearer secret, and Slack joins the outbound-only bridges

- **Status:** accepted (2026-12-14, T-22)
- **Context:**
  - Routines can fire on GitHub, Linear, Sentry or a generic webhook through the 0600 socket (ADR 0034). GitHub, Linear and Sentry cannot send a bearer header; they sign the body. Repeats and floods also needed a stop. Slack was the missing chat bridge (ADR 0044).
- **Decision:**
  1. **Two proofs, either one.** A delivery is accepted with the automation's bearer secret, or with the provider's HMAC-SHA256 signature of the raw body keyed by that same secret (the user pastes it into the provider's webhook settings): GitHub `X-Hub-Signature-256`, Linear `Linear-Signature` (plus a 5 minute replay window on `webhookTimestamp`), Sentry `Sentry-Hook-Signature`, generic `X-Belay-Signature: sha256=...`. A signature that is present and wrong is refused even next to a good bearer. No new secret store.
  2. **Dedupe and rate limit** after authentication, in memory: a delivery id (`X-GitHub-Delivery`, `Linear-Delivery`, `Request-Id`, `X-Belay-Delivery` or `Idempotency-Key`) is handled once an hour per automation; 30 deliveries a minute per automation, then 429 with `Retry-After`.
  3. **The payload is still untrusted** (ADR 0011): it reaches the agent only inside the marked block, and a run asks like any other.
  4. **Slack is a bridge like Discord:** the user's own Slack app, bot token `xoxb-` in `bridges.json` (0600), Web API only, no Socket Mode, no Events URL, no port. A card is a DM with numbered reactions; only an allow-listed member's reaction on an option the card offered answers it. The only text understood is "status" from an allowed member. Free text is never turned into agent input, so "talk to a buddy from Slack" is NOT built: it needs its own ADR, because it would reverse 0044 point 3.
- **Consequences:**
  - Anyone holding an automation's secret can sign deliveries for it; rotate it from the app. Signature checks need the body, so a no-bearer caller costs one capped body read.
  - Slack needs scopes `chat:write`, `im:write`, `im:history`, `reactions:read`, `reactions:write`. UNVERIFIED against live Slack, GitHub, Linear and Sentry: fake servers and locally signed payloads only.
