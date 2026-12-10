#!/bin/bash
# Build and run the narration self-test: when the narration line and the goal card show, and what they say. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/narration-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/NarrationLogic.swift Tests/NarrationSelfTest/main.swift -o "$out"
"$out"
