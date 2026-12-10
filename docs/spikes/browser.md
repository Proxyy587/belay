# Spike: in-app browser (B-025, B-059)

**Decision (2026-12-10): WKWebView, in the workspace's side panel (Browser tab).** Chromium stays the *agent's* browser (belayd drives the user's own Chromium-family browser over CDP for agent tools, ADR 0033). The pane is for the human looking at their own dev server.

## Why WKWebView
- Ships with macOS: no 100+ MB runtime in the DMG, no second updater, no extra signing and notarization surface (B-027 is already open for the 89 MB `belayd` binary).
- Native SwiftUI embedding through `NSViewRepresentable`; it follows the app's lifecycle and sleeps with it.
- Good enough for a dev server (localhost pages, HMR over WebSocket). We do not need extensions or DevTools in the pane; the user's own browser has them ("open in your browser" button).

## What we give up (UNVERIFIED unless noted)
- No Chrome DevTools or extensions in the pane. Web Inspector in WKWebView needs `isInspectable` (macOS 13.3+) and is **not enabled** here.
- Rendering differences from Chromium on edge-case CSS and APIs: **UNVERIFIED**, not tested against any real app.
- The agent cannot drive this pane (its tools use CDP on the user's Chromium). Sharing one browser between human and agent is a later decision.
- Whether HMR WebSockets from a real Vite or Next dev server work in the pane: **UNVERIFIED** (WKWebView supports WebSocket; not tried against a real server).

## Cost numbers (measured 2026-12-10, this Mac, `swiftc -O`, script kept out of the repo)
A bare WKWebView with one static page loaded (`loadHTMLString`, base URL `http://localhost:3000`), window created but not ordered front, 10 seconds idle after a 3 second load:
- host process CPU: **0.03%** (0.003 s over 10 s)
- WebContent process: `ps` showed **0.0%** CPU
- memory: host about **72 MB** RSS, WebContent about **30 MB** RSS

Limits of this number: a static page, no animation, window not on screen, no real dev server, not inside Belay. A page with timers, HMR or animations costs what that page costs. The cost *inside Belay* with the pane visible: **UNVERIFIED** (the pane was built and compiled, not launched and screenshotted).

## How the pane keeps idle cost at zero
- The web view exists only while the Browser tab is showing; leaving the tab calls `stopLoading` and drops it. The address is kept so the tab returns to the same place.
- Dev ports are read on demand (tab appears, Refresh button), never polled.
- Only `http` and `https` navigations are allowed in the pane.

## Dev-port detection
`ports.list` in belayd: `lsof -nP -iTCP -sTCP:LISTEN -F pcn`, then `lsof -a -p <pids> -d cwd -F pn` for those processes. A listener belongs to a workspace when its process's current directory is inside the workspace folder (symlinks resolved), or when the port is listed in the repo's `.belay/config.toml` `ports = [...]` (shown as declared). Two lsof calls, about 4 s timeout each, run only when asked.

Known gaps (UNVERIFIED on a real dev server in a real workspace):
- A server started by a tool that changes its working directory, or inside Docker, is found only if its port is declared in the repo config.
- A server whose cwd is the *project* folder (Local workspaces share it) is attributed to every workspace on that folder.
- lsof only reports processes the user owns; a root-owned listener is missing. IPv6-only and wildcard binds both count.
- The "ports leftovers" the ticket mentions were not found in the repo at the time of writing: `ports` existed only as a declared list in `.belay/config.toml` (shown on the project page). No detection existed before this change.
