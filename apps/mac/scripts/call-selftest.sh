#!/bin/bash
# Build and run the call mode self-test: when to send, when a reply is ready, the loop's next step. Pure logic, no audio.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/call-selftest"
swiftc -O -swift-version 6 Sources/Belay/Voice/CallLogic.swift Tests/CallSelfTest/main.swift -o "$out"
"$out"
