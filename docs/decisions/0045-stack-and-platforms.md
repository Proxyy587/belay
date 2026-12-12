# 0045: Stack and platforms

**Status:** accepted (2026-12-12, owner)

## Decision
- **belayd (Bun + TypeScript) is the one brain on every OS.** It stays; no rewrite in Rust. Rust is only for a thin desktop shell (Tauri) if we need one.
- **One desktop shell: Tauri, for macOS, Windows and Linux** (web UI + thin Rust shell), speaking protocol v1. The Swift app ships v0.1 only and is retired once the Tauri shell matches it. Shells render and touch their OS; belayd decides (extends ADR 0001). Amended 2026-12-12 by the owner (first draft kept Swift on Mac).
- **Everything OS-specific lives in one place in belayd: `platform/`** (paths, background service, port scan, notifications, secret store, computer use). Mac code is allowed there and in `apps/mac` (until it is retired), nowhere else.
- **Transport:** unix socket on Mac and Linux; on Windows a 127.0.0.1 TCP port with a per-run token (named pipes later). Same protocol on both.

## Why
Audit of `core/packages` on 2026-12-12: 157 source files, only ~8 touch macOS (`lsof` port scan, `launchctl` service, `osascript`/`screencapture` computer use, `~/Library/...` paths in 6 files, Keychain use in accounts/engine detect). The rest is portable TypeScript. Bun runs on Windows and Linux and compiles to one binary. A rewrite would throw away about 800 passing tests for no user-visible gain (ADR 0002 already deferred Rust).

## Consequences
- ADR 0006 (unix sockets only) is narrowed: unix sockets where they exist, token-guarded loopback on Windows.
- Two UIs to keep in step until the Swift app is retired: new UI work goes to Tauri, Swift gets bug fixes only after v0.1.
- Tickets T-09 and T-10 move the Mac-only code behind `platform/`.
