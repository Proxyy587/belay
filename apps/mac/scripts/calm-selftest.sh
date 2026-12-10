#!/bin/bash
# Build and run the plain-words, calm-states and first-run plan self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/calm-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/PlainWords.swift Sources/Belay/BaseCamp/CalmStates.swift Tests/CalmSelfTest/main.swift -o "$out"
"$out"
