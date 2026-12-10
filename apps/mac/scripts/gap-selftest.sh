#!/bin/bash
# Build and run the self-test for the open-a-PR-or-branch input, the Run button's gating and per-day quiet hours: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/gap-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/GapLogic.swift Sources/Belay/MacBridge/NotifyModels.swift Tests/GapSelfTest/main.swift -o "$out"
"$out"
