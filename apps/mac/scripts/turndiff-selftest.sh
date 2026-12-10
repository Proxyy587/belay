#!/bin/bash
# Build and run the turn diffs self-test: where a Changes row sits in the chat, and its words. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/turndiff-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/TurnDiffModels.swift Sources/Belay/BaseCamp/GitFlowModels.swift Tests/TurnDiffSelfTest/main.swift -o "$out"
"$out"
