#!/bin/bash
# Build and run the Routines page self-test (T-08F): schedule preview, results, run lines, where a run opens. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/routine-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/RoutineLogic.swift Tests/RoutineSelfTest/main.swift -o "$out"
"$out"
