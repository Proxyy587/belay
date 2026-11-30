# 0028: Belay is a regular Mac app with Base camp as its home; the notch is an optional feature (Smart notch)

- **Status:** accepted (2026-11-30, owner direction)
- **Context:**
  - Belay began as a dock-less notch utility (`LSUIElement`), and Settings was a separate window.
  - The owner wants Belay to be its own application, installed from a DMG, whose main place is Base camp (workspaces, buddies, tasks), with Settings inside it, and the notch as something you can switch on or off.
- **Decision:**
  1. **A normal app.** Dock icon, a menu bar (Belay, File, Edit, Window), windows. It opens Base camp at launch (not when opened at login), reopens it from the Dock, and keeps running after the window closes while the notch is on. With the notch off, closing the last window quits.
  2. **Settings are a page in Base camp** (rail gear, ⌘,). The separate Settings window is gone. The notch's "live preview while editing" is off by default, because an open notch covers the top of the window.
  3. **Smart notch** is a switch at the top of Settings → General (default on). Off hides the notch panel and stops what only the notch needs: hover polling and the audio tap.
  4. **Ships as a DMG** (`apps/mac/scripts/make-dmg.sh`): the app plus `belayd` compiled into one program inside `Contents/Resources`, so nothing else needs installing (git is the only outside tool, as in Paradev). Signed ad hoc until the Apple Developer Program exists; then Developer ID signing and notarization.
- **Consequences:**
  - Supersedes the "dock-less agent app" line in `apps/mac/README.md` and the notch-first wording in `AGENTS.md`; the golden rules are unchanged (Swift renders, TypeScript decides, fail open, no credentials).
  - A release build starts the bundled `belayd` by default; dev builds still use `--core-dir`.
  - Public builds are blocked on signing and notarization (`docs/prerequisites.md`).
