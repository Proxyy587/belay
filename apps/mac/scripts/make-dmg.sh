#!/bin/bash
# Build Belay.app (release) with belayd inside it, and wrap it in a DMG you can drag to Applications.
#   scripts/make-dmg.sh            writes apps/mac/build/Belay-<version>.dmg
# The app is signed ad hoc. A build for other people needs the Apple Developer Program: sign with a Developer ID
# certificate and notarize (docs/prerequisites.md). Until then macOS asks them to open it with right-click, Open.
set -euo pipefail
cd "$(dirname "$0")/.."
scripts/build-core.sh
CONFIG=release BELAY_BUNDLE_CORE=1 scripts/run.sh --build-only
APP=build/Belay.app
VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
STAGE=$(mktemp -d)/Belay
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/Belay.app"
ln -s /Applications "$STAGE/Applications"
DMG="build/Belay-$VERSION.dmg"
rm -f "$DMG"
hdiutil create -volname "Belay" -srcfolder "$STAGE" -ov -format UDZO -fs HFS+ "$DMG" >/dev/null
echo "Built $(pwd)/$DMG ($(du -h "$DMG" | cut -f1))"
