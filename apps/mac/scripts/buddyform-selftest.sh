#!/bin/bash
# Build and run the New buddy sheet and profile form self-test (T-05F): provider choices, models, levels, the smallest save. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/buddyform-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/SetupModels.swift Sources/Belay/BaseCamp/BuddyFormLogic.swift Tests/BuddyFormSelfTest/main.swift -o "$out"
"$out"
