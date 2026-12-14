#!/bin/bash
# Build and run the provider setup self-test (T-04F): decoding, dots, copy commands, Test line, welcome gate. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/setup-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/SetupModels.swift Tests/SetupSelfTest/main.swift -o "$out"
"$out"
