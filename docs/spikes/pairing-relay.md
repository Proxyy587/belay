# Spike B-024: pairing a phone (or any client) to belayd, and the relay

**Status:** paper spike, written 2026-12-10. Nothing here was measured on a phone or a relay. Anything that depends on a
library version, a Cloudflare limit or a price is marked UNVERIFIED. The first slice (direct connection, B-073, ADR 0039)
is built; the relay and the phone app are not (they need owner accounts, B-030).

## 1. What we are protecting

A paired client can read workspace names and states and answer approval cards. An answer is a user action, so it can
let an agent run a command on the Mac. The pairing is therefore as sensitive as being at the keyboard.

| Asset | Why it matters |
|---|---|
| The right to answer a card | An attacker who can answer cards can approve dangerous commands (ADR 0005 only holds if only the user answers). |
| The list of workspaces, titles, branches, paths | Leaks what the person is working on. |
| Card text (commands, file paths, diffs) | Can include secrets pasted into a command. |
| The pairing code | A short secret that is valid for a few minutes. |
| The device key | Long-lived; whoever holds it is the device. |

Never in scope to expose: agent credentials (ADR 0004), chat text beyond what a card shows, the 0600 Unix sockets.

## 2. Attackers and what we do about each

| Attacker | Can do | Mitigation (direct mode, built) | Left over |
|---|---|---|---|
| Someone on the same Wi-Fi who only listens | Reads session traffic if it is not encrypted | Listener binds to loopback by default; the docs say to reach it through Tailscale or an SSH tunnel, which encrypt it | Plain LAN traffic is **cleartext** after pairing (no TLS in this slice). Do not use plain LAN on a network you do not trust. |
| Same-LAN active attacker | Connects to the port and guesses | Port is closed unless the user turns it on; connections must pair or sign a fresh nonce before anything else; five wrong pairing attempts burn the code; codes live five minutes and work once | A man in the middle on plain LAN can relay a live session (cleartext) |
| Eavesdropper who captures the pairing exchange | Learns the code and enrols themselves | The client never sends the code; it sends an HMAC keyed by the code over its public key and the server's nonce | A short code can be brute forced **offline** from one captured exchange (8 digits is 10^8). Use pairing only over a path you trust (loopback, Tailscale, SSH tunnel), or move to a PAKE (section 5) |
| Someone who steals the device key file | Is that device | Keys are Ed25519 private keys that never leave the client; belayd stores only the public key; the user can revoke in Settings, Devices | A stolen unlocked phone is a paired phone. Revoke it. |
| A malicious page in the user's browser | Opens `ws://127.0.0.1:PORT` | A browser cannot sign the nonce without a key; belayd also refuses upgrades with a foreign `Origin` header | None found (UNVERIFIED against real browsers) |
| Prompt-injected agent | Asks the user to approve something through a card | Same as at the desk: only a person answers; a remote answer must name an option the card actually offered | The person still has to read the card |
| A compromised paired device | Answers cards | Revoke; the device can only answer, not create workspaces, send messages or run commands (smaller surface than the local `belay` CLI) | Cards it answers are real answers |

## 3. Direct mode (first, built in B-073)

1. The user turns on **Settings, Devices, Allow paired devices** (or starts `belayd --headless --listen host:port`).
   Off by default. A WebSocket listener starts on the chosen address.
2. Belayd makes a pairing code: 8 digits, five minutes, single use.
3. The client connects. Belayd sends `remote.challenge { nonce }` (32 random bytes). The client:
   - generates an Ed25519 key pair once and keeps the private key;
   - sends `remote.pair { name, publicKey, proof }` with `proof = HMAC-SHA256(code, nonce || publicKey)`.
4. Belayd checks the proof against the live code, stores `{ id, name, publicKey }` (0600 file), burns the code.
5. Later connections: challenge, then `remote.auth { deviceId, signature }` where the signature is over the nonce. Only
   then does `remote.workspaces`, `remote.cards` or `remote.card.answer` work.
6. Revoking deletes the record and closes that device's connections at once.

Why not a bearer token: a stolen token file is a full device with no way to tell; a signature proves possession of a key
that is never sent, and the server holds nothing that can impersonate the device.

Reachability, simplest first:

- **Same machine / SSH tunnel:** `ssh -L 7878:127.0.0.1:7878 mac`. Encrypted by SSH. Works today.
- **Tailscale:** bind to the Tailscale address (`100.x.y.z`) or all interfaces and rely on the tailnet ACLs. Encrypted
  by WireGuard. No Belay infrastructure. UNVERIFIED on the owner's tailnet.
- **Plain LAN:** possible but cleartext; not recommended until section 5 is done.

## 4. The relay (not built)

For a phone away from home on a network the user does not control. Goal: the relay only moves ciphertext and cannot
read or forge anything.

- **Shape:** a Cloudflare Worker with a Durable Object per pairing room (UNVERIFIED: that WebSocket hibernation and
  per-room Durable Objects fit our message rates and price; the Cloudflare free-tier limits were not checked). The Mac
  and the phone both dial out to `wss://relay/room/<roomId>`. The Worker splices the two sockets and forwards bytes.
  Belayd dials out, so the Mac never opens a port.
- **Room id:** derived from the pairing so it cannot be enumerated: `HKDF(shared secret, "room")`, 128 bits.
- **End to end:** a Noise `XX` or `IK` handshake between belayd and the phone with Curve25519 and ChaCha20-Poly1305, run
  inside the relay's pipe. The relay sees room ids, sizes and timing, nothing else. Library choice UNVERIFIED (we have
  not tried `noise-handshake` or `libsodium` on Bun or in Expo/Hermes).
- **Pairing over the relay:** the QR code carries `{ relayUrl, roomId, belayd static public key, one-time secret }`, so
  the phone authenticates the Mac from the first message (no trust on first use). Same five minute, single use rule.
- **Abuse limits:** rooms hold at most two sockets, idle rooms expire, per-IP connection and byte limits, and no
  accounts. UNVERIFIED costs: a handful of idle sockets per user; an approval is a few hundred bytes.
- **Push:** a content-free APNs ping ("a card is waiting") from the relay. Needs an APNs key (B-030). The ping carries
  no card text; the phone connects and fetches it.
- **Self-host:** the Worker is a small open-source project the user can deploy to their own Cloudflare account. Hosting
  ours is a product decision (needs an ADR; see STATE open questions and B-029).

## 5. Decisions and open items

- **Needed before plain-LAN is safe:** replace the HMAC-over-code proof with a PAKE (SPAKE2 or the Noise `XXpsk` pattern
  with the code as the PSK, so a captured exchange gives nothing to brute force offline) and encrypt the session
  (Noise transport). Both come for free once Noise is adopted for the relay, so they are one piece of work.
- **Noise or X25519+HKDF by hand?** Recommend Noise: patterns are audited and the library does the nonces. UNVERIFIED
  library fit.
- **Replay:** the nonce is per connection and signed, so a captured `remote.auth` cannot be reused.
- **Key storage on the phone:** Keychain/Secure Enclave via Expo SecureStore (UNVERIFIED).
- **Owner tasks (B-030):** Expo/EAS, Cloudflare and APNs accounts; keys outside the repo.
- **Not built here:** the relay, the phone app, push, QR rendering, Bonjour discovery.
