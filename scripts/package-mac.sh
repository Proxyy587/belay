#!/bin/bash
# Package Belay for Mac: a release Belay.app with belayd and `belay` inside, signed ad hoc, wrapped in a DMG.
#   scripts/package-mac.sh                build apps/mac/build/Belay-<version>.dmg
#   scripts/package-mac.sh --smoke        also launch the packaged app once (open -n), check it and its belayd run, then quit only that copy
# No new tools: bun, swift, codesign, hdiutil. This never touches a Belay you already have running (run.sh --build-only does not pkill).
# The result is for local testing and for people who right-click, Open. Other people's Macs need a Developer ID signature and
# notarization (owner task B-027): docs/release.md says exactly what.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
MAC="$ROOT/apps/mac"
cd "$MAC"
SMOKE=0; [ "${1:-}" = "--smoke" ] && SMOKE=1

scripts/build-core.sh                                   # build/belayd and build/belay: compiled, no Bun needed on the target Mac
CONFIG=release BELAY_BUNDLE_CORE=1 scripts/run.sh --build-only
APP=build/Belay.app
RES="$APP/Contents/Resources"

# Everything the app expects must be inside. belayd is started from Resources/belayd (CoreLink.swift).
for f in "$APP/Contents/MacOS/Belay" "$RES/belayd" "$RES/belay" "$RES/AppIcon.icns" "$APP/Contents/Info.plist"; do
  [ -e "$f" ] || { echo "missing from the bundle: $f" >&2; exit 1; }
done
[ -x "$RES/belayd" ] && [ -x "$RES/belay" ] || { echo "belayd or belay is not executable" >&2; exit 1; }
if grep -q BelayCoreDir "$APP/Contents/Info.plist"; then echo "the bundle remembers a developer core/ path; it must not" >&2; exit 1; fi

# Ad hoc signature, inside out: each program first, then the bundle (so the bundle seal covers signed parts).
codesign --force --sign - "$RES/belayd" "$RES/belay" >/dev/null
codesign --force --sign - "$APP" >/dev/null
codesign --verify --strict "$APP" || { echo "the signature does not verify" >&2; exit 1; }

VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
STAGE=$(mktemp -d)/Belay
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/Belay.app"
ln -s /Applications "$STAGE/Applications"
DMG="build/Belay-$VERSION.dmg"
rm -f "$DMG"
hdiutil create -volname "Belay" -srcfolder "$STAGE" -ov -format UDZO -fs HFS+ "$DMG" >/dev/null
hdiutil verify "$DMG" >/dev/null
rm -rf "$(dirname "$STAGE")"
echo "Built $MAC/$DMG ($(du -h "$DMG" | cut -f1)), app $(du -sh "$APP" | cut -f1), signed ad hoc"
shasum -a 256 "$DMG"

if [ "$SMOKE" = 1 ]; then
  # 1. The belayd and belay inside the bundle, alone, on a throwaway state folder (never the real one).
  T=$(mktemp -d); SOCK="$T/belayd.sock"
  "$RES/belayd" --headless --state-dir "$T" >"$T/daemon.log" 2>&1 & CORE_PID=$!
  for _ in $(seq 60); do [ -S "$SOCK" ] && break; sleep 0.25; done
  [ -S "$SOCK" ] || { kill "$CORE_PID" 2>/dev/null; cat "$T/daemon.log" >&2; echo "SMOKE FAIL: the bundled belayd did not start" >&2; exit 1; }
  [ "$(stat -f %Lp "$SOCK")" = 600 ] || { kill "$CORE_PID"; echo "SMOKE FAIL: socket is not 0600" >&2; exit 1; }
  BELAY_SOCKET="$SOCK" "$RES/belay" doctor | tail -3 || true
  BELAY_SOCKET="$SOCK" "$RES/belay" status >/dev/null || { kill "$CORE_PID"; echo "SMOKE FAIL: bundled belay cannot reach bundled belayd" >&2; exit 1; }
  kill "$CORE_PID" 2>/dev/null; rm -rf "$T"
  echo "SMOKE ok: bundled belayd starts, socket is 0600, bundled belay talks to it"
  # 2. The app itself. If a Belay is already running, this copy must not share its daemon, so it starts without its own core.
  BEFORE=$(pgrep -x Belay | sort || true)
  EXTRA=(); [ -n "$BEFORE" ] && EXTRA=(--args --no-core) && echo "SMOKE note: another Belay is running, so the app copy starts with --no-core"
  open -n "$APP" ${EXTRA[@]+"${EXTRA[@]}"}
  PID=""
  for _ in $(seq 60); do
    for p in $(pgrep -x Belay || true); do echo "$BEFORE" | grep -qx "$p" || { PID=$p; break 2; }; done
    sleep 0.5
  done
  [ -n "$PID" ] || { echo "SMOKE FAIL: the packaged app did not start" >&2; exit 1; }
  sleep 6
  kill -0 "$PID" 2>/dev/null || { echo "SMOKE FAIL: the packaged app exited" >&2; exit 1; }
  if [ -z "$BEFORE" ]; then
    CORE=$(pgrep -P "$PID" -f belayd || true)
    [ -n "$CORE" ] && echo "SMOKE ok: Belay pid $PID runs its own belayd (pid $CORE)" || { kill "$PID"; echo "SMOKE FAIL: the app started no belayd" >&2; exit 1; }
  fi
  echo "SMOKE ok: packaged app running as pid $PID"
  kill "$PID" 2>/dev/null || true    # only the copy this script started
  for _ in $(seq 40); do kill -0 "$PID" 2>/dev/null || break; sleep 0.25; done
  kill -0 "$PID" 2>/dev/null && { echo "SMOKE FAIL: it did not quit" >&2; exit 1; }
  echo "SMOKE ok: quit cleanly"
fi
