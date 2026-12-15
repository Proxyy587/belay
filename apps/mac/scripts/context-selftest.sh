#!/bin/bash
# Build and run the Context section self-test: decoding, bar segments, words. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/context-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ContextLogic.swift Sources/Belay/BaseCamp/UsageLogic.swift Tests/ContextSelfTest/main.swift -o "$out"
"$out"
