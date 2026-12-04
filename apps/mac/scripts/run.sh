#!/bin/bash
# Build Belay with SwiftPM, wrap it in an .app bundle, sign it ad hoc and launch it.
#   scripts/run.sh            debug build, launch
#   CONFIG=release scripts/run.sh
#   scripts/run.sh --expand   launch with the notch already open (for screenshots/testing)
#   scripts/run.sh --build-only
# Bundle steps adapted from Perch (MIT), scripts/run.sh @ 47ce905f. See third_party/perch/ and refs/perch.
set -euo pipefail
cd "$(dirname "$0")/.."
CONFIG=${CONFIG:-debug}
swift build -c "$CONFIG"
APP=build/Belay.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp Resources/Info.plist "$APP/Contents/Info.plist"
cp ../../brand/export/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"   # brand/README.md
# SwiftPM records the deployment target as the SDK version; record the real SDK so macOS 26 gives Belay the current look.
vtool -set-build-version macos "$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' Resources/Info.plist)" "$(xcrun --show-sdk-version)" \
  -replace -output "$APP/Contents/MacOS/Belay" ".build/$CONFIG/Belay"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $(git rev-list --count HEAD 2>/dev/null || echo 1)" "$APP/Contents/Info.plist"
# A dev build remembers where core/ is, so opening Belay.app by hand (Finder, Dock) still starts belayd. A build with belayd inside needs no path.
if [ "${BELAY_BUNDLE_CORE:-}" != "1" ]; then
  /usr/libexec/PlistBuddy -c "Add :BelayCoreDir string $(cd ../../core && pwd)" "$APP/Contents/Info.plist" 2>/dev/null || true
fi
# Ad hoc signature for local testing. It changes every build, so macOS may ask for the Automation permission again.
# A release build carries belayd inside (scripts/build-core.sh), so the app runs with nothing else installed.
if [ "${BELAY_BUNDLE_CORE:-}" = "1" ]; then
  [ -x build/belayd ] || { echo "build/belayd is missing: run scripts/build-core.sh" >&2; exit 1; }
  cp build/belayd "$APP/Contents/Resources/belayd"
  [ -x build/belay ] || { echo "build/belay is missing: run scripts/build-core.sh" >&2; exit 1; }
  cp build/belay "$APP/Contents/Resources/belay"   # the command line tool; Settings, General installs a link to it only when asked
fi
codesign --force --sign - "$APP" >/dev/null
[ "${1:-}" = "--build-only" ] && { echo "Built $(pwd)/$APP"; exit 0; }
pkill -x Belay 2>/dev/null || true
for _ in $(seq 50); do pgrep -x Belay >/dev/null || break; sleep 0.1; done
sleep 0.5   # LaunchServices still holds the old process briefly; opening too soon fails with error -600
# Dev builds start belayd (core/) with the app unless BELAY_NO_CORE=1; the app quits it with itself.
CORE_ARGS=(); if [ "${BELAY_NO_CORE:-}" = "1" ]; then CORE_ARGS=(--no-core); elif [ "${BELAY_BUNDLE_CORE:-}" != "1" ]; then CORE_ARGS=(--core-dir "$(cd ../../core && pwd)"); fi
ARGS=(--args ${CORE_ARGS[@]+"${CORE_ARGS[@]}"} "$@")
for attempt in 1 2 3; do open "$APP" ${ARGS[@]+"${ARGS[@]}"} 2>/dev/null && break; sleep 1; done
pgrep -x Belay >/dev/null || { echo "Belay did not start" >&2; exit 1; }
echo "Launched $(pwd)/$APP"
