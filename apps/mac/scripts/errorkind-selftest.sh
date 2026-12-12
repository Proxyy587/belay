#!/bin/bash
# Build and run the failed-turn message self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/errorkind-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ErrorKindLogic.swift Tests/ErrorKindSelfTest/main.swift -o "$out"
"$out"
