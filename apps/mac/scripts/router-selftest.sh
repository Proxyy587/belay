#!/bin/bash
# Build and run the model routing self-test: menu values, options, policy decoding, preview sentence. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/router-selftest"
swiftc -O -swift-version 6 Sources/Belay/Settings/RouterLogic.swift Tests/RouterSelfTest/main.swift -o "$out"
"$out"
