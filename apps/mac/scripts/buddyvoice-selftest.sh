#!/bin/bash
# Build and run the per-buddy voice self-test: assignment, repeats, resolve. Pure logic, no audio.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/buddyvoice-selftest"
swiftc -O -swift-version 6 Sources/Belay/Voice/BuddyVoiceLogic.swift Tests/BuddyVoiceSelfTest/main.swift -o "$out"
"$out"
