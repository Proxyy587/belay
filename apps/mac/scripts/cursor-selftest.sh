#!/bin/bash
# Event cursor self-test: duplicates, gaps, replay, reset, reconnect during a stream (T-46). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/cursor-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/EventCursor.swift Tests/CursorSelfTest/main.swift -o "$out"
"$out"
