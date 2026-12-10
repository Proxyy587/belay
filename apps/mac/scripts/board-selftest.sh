#!/bin/bash
# Build and run the self-test for the workspace board's columns, ordering, selection and bulk-preview words (B-109): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/board-selftest"
swiftc -O -swift-version 6 Sources/Belay/Notch/BuddyLogic.swift Sources/Belay/BaseCamp/BoardLogic.swift Tests/BoardSelfTest/main.swift -o "$out"
"$out"
