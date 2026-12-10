#!/bin/bash
# Build and run the run inspector self-test: durations, bars, comparison, filters. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/runs-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/RunsLogic.swift Tests/RunsSelfTest/main.swift -o "$out"
"$out"
