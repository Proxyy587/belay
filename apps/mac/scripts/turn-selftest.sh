#!/bin/bash
# Compile and run the turn-time and stuck-Stop rules (no Xcode needed). Run: apps/mac/scripts/turn-selftest.sh
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/turn-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/UsageLogic.swift Sources/Belay/BaseCamp/ThreadTurnLogic.swift Tests/TurnSelfTest/main.swift -o "$out"
"$out"
