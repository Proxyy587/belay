#!/bin/bash
# Computer use self-test: lease, hold, pointer parsing, blocked list, permission gate (UI-D). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/computer-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/ComputerLogic.swift Tests/ComputerSelfTest/main.swift -o "$out"
"$out"
