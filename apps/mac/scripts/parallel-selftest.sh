#!/bin/bash
# Build and run the self-test for the Checks tab and parallel-work words (T-42, T-47): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/parallel-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ParallelModels.swift Sources/Belay/BaseCamp/ParallelLogic.swift Tests/ParallelSelfTest/main.swift -o "$out"
"$out"
