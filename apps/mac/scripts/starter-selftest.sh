#!/bin/bash
# Build and run the starter self-test: a new chat's asks fit what the buddy is for. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/starter-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/StarterLogic.swift Tests/StarterSelfTest/main.swift -o "$out"
"$out"
