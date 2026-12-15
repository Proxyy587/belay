# Releasing Belay for Mac (v0.1)

What the repo does for you, and the steps only the owner can do.

## Build the package (done, no credentials)

```
scripts/package-mac.sh            # apps/mac/build/Belay-<version>.dmg
scripts/package-mac.sh --smoke    # also checks the result and launches it once
```

It runs `apps/mac/scripts/build-core.sh` (belayd and `belay` compiled by Bun into two programs, no Bun needed on the user's Mac), then `run.sh --build-only` with `CONFIG=release BELAY_BUNDLE_CORE=1`, which puts both programs in `Belay.app/Contents/Resources/`. The script then checks the bundle is complete, signs `belayd`, `belay` and the app ad hoc (`codesign -s -`), verifies the signature, and builds the DMG with `hdiutil` (an `Applications` shortcut beside the app). It prints the SHA-256 to put in the release notes. No new tools are used. It never stops a Belay that is already running.

`--smoke` starts the bundled belayd on a throwaway state folder (socket must be 0600, bundled `belay doctor` and `belay status` must work), then opens the packaged app with `open -n`, checks its process, and quits only that copy. If another Belay is already running it starts the app copy with `--no-core`, so the copy never shares that Belay's daemon.

Sizes (2026-12-15): app 209 MB, DMG 93 MB (the two Bun programs are most of it).

## What an ad hoc build means for users

- macOS Gatekeeper rejects it (`spctl --assess` says rejected). Users must right-click, Open, or run `xattr -dr com.apple.quarantine /Applications/Belay.app`. The README says so.
- The signature changes with every build, so macOS may ask again for Microphone, Automation, Accessibility and Screen Recording after each update.
- Fine for testers; not for a public launch.

## Owner steps for a real release (B-027)

1. **Join the Apple Developer Program** (paid, yearly; check developer.apple.com for the fee and approval time).
2. In Xcode or the developer site, create a **Developer ID Application** certificate and install it in your login keychain. `security find-identity -v -p codesigning` should list "Developer ID Application: Your Name (TEAMID)".
3. Create an **app-specific password** at appleid.apple.com and store a notarytool profile once:
   `xcrun notarytool store-credentials belay-notary --apple-id <you> --team-id <TEAMID> --password <app-specific password>`
   (this goes in your keychain; do not put it in the repo or a script).
4. Sign for distribution. Replace the ad hoc step with, inside out:
   `codesign --force --options runtime --timestamp --sign "Developer ID Application: ..." Belay.app/Contents/Resources/belayd` (and `belay`), then the same for `Belay.app`. Hardened runtime is required for notarization.
5. **Entitlements for the compiled Bun programs. UNVERIFIED.** Bun's runtime generates code at run time, so under the hardened runtime `belayd` very likely needs `com.apple.security.cs.allow-jit` and `com.apple.security.cs.allow-unsigned-executable-memory` (and possibly `com.apple.security.cs.disable-library-validation`). Create a small entitlements plist and pass `--entitlements` when signing `belayd` and `belay`. Test that a hardened `belayd` starts before notarizing; if it is killed on launch, this is why.
   The app also needs the usage strings already in `Info.plist` (microphone, Apple events, audio capture); if you turn on App Sandbox that is a bigger change, and v0.1 is not sandboxed (it spawns your own `claude`).
6. **Notarize the DMG:** `xcrun notarytool submit Belay-0.1.0.dmg --keychain-profile belay-notary --wait`, then `xcrun stapler staple Belay-0.1.0.dmg`. Check with `spctl --assess --type open --context context:primary-signature -v Belay-0.1.0.dmg` and, from a quarantined download, `spctl --assess -v /Applications/Belay.app`.
7. Upload the DMG and its SHA-256 to a GitHub release. The in-app update check reads `https://api.github.com/repos/Proxyy587/belay/releases/latest`, so the tag (for example `v0.1.0`) must be the version; fix the repo address first (`git remote set-url origin https://github.com/Proxyy587/belay.git`, GitHub says it moved).

When you have a Developer ID, ask Claude to add a `--sign "<identity>" --notarize <profile>` option to `scripts/package-mac.sh`; it was left out because it cannot be tested without your certificate.

## Auto-update gap

Belay checks GitHub once a day and shows "a new version is out" with a Download button that opens the release page (Settings, About; `UpdateChecker.swift`). **It does not install anything.** In-place updates need Sparkle (a new dependency, so it needs your OK, ADR) plus an EdDSA signing key and an appcast file hosted somewhere (GitHub Pages works), and every update must be Developer ID signed and notarized first. Until then an update is: download the new DMG, replace Belay.app, and macOS may ask for permissions again if the build was ad hoc.

## Checks before tagging

- `.claude/skills/belay/scripts/verify-repo.sh`, `cd core/packages/belayd && bun test`, `cd apps/mac && swift build` (0 warnings).
- `scripts/package-mac.sh --smoke`.
- Live scripts in `e2e/` (they use your own `claude`, a few cents): live-smoke, live-smoke2, live-hooks, live-chat, live-build-app, live-buddy-drivers, live-policy-worktree, live-qa-engine, live-qa-sessions, live-failover, live-routines, live-schedule. Codex ones need Codex installed (not done).
- Fresh install: start belayd on an empty folder (`bun core/packages/belayd/src/main.ts --headless --state-dir <empty dir>`), then `BELAY_SOCKET=<dir>/belayd.sock belay doctor`.
