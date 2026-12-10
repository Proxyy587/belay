#!/bin/bash
# Build and run the self-test for the Rewind helpers (checkpoint decoding, when Rewind is offered, turn-id alignment): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/checkpoint-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/CheckpointModels.swift Tests/CheckpointSelfTest/main.swift -o "$out"
"$out"
