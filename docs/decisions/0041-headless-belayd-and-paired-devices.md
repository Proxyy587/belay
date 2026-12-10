# 0041: Headless belayd and paired devices over an opt-in, authenticated WebSocket

- **Status:** accepted (2026-12-10, B-073). Amends the "no TCP ports" line of ADR 0006 for this one listener; the hook, tool, CLI and PTY sockets stay 0600 Unix sockets.
- **Context:**
  - Belay should run without the app (a Mac mini, a Linux box) and let a phone or another computer see workspaces and answer cards. `docs/spikes/pairing-relay.md` has the threat model.
  - ADR 0006 and golden rule 6 forbid a TCP port for hooks. This listener is not for hooks; it is a separate, optional surface.
- **Decision:**
  1. **Off by default.** The listener starts only when the user turns it on in Settings, Devices (saved in `remote.json`, 0600), or starts `belayd --headless --listen host:port`. The default address is 127.0.0.1.
  2. **Nothing works before pairing.** On connect belayd sends a random nonce. A client must either pair or sign the nonce with its device key. Five bad messages close the connection. Browsers are refused (any `Origin` header gets 403).
  3. **Pairing:** an 8 digit code, valid 5 minutes, one use, burned after 5 wrong proofs, made only by the local app (Unix socket) or the `--pair` flag. The client never sends the code: it sends `HMAC-SHA256(code, nonce || publicKey)` with its own Ed25519 public key. belayd stores only public keys in `devices.json` (0600). Revoking deletes the key and closes that device's connections.
  4. **A paired device can do three things:** list workspaces (ids, titles, project, branch, state, what it waits for), list waiting cards, and answer a card with one of the options on that card. It cannot create, send, run, read files or answer a card with an option the card did not offer. Only agent cards are listed; the app-only `cli.approval` dialog is not.
  5. **Headless:** `belayd --headless [--state-dir dir] [--listen host:port] [--pair]` is the same daemon with its state in `~/.belay/headless`, no parent process to exit with, and its own 0600 Unix socket (so `belay` and tests work).
  6. **No encryption in this slice.** Reach it through Tailscale or an SSH tunnel. Plain LAN traffic is cleartext, and a short code can be brute forced offline from a captured pairing. A Noise-based pairing and transport is the next step, together with the relay (spike section 5).
- **Consequences:**
  - A phone is a second place to answer cards, so pairing is as sensitive as sitting at the Mac: the UI says so and shows every device with a Revoke button.
  - Cards remembered for remote answers are kept in memory for 10 minutes; an answer to a card that is gone is refused, never turned into an allow.
  - UNVERIFIED: Linux headless (only run on macOS), compiled-binary behaviour of `Bun.serve` WebSocket, a real phone client, behaviour behind NAT.
