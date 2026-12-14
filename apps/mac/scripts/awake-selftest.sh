#!/bin/bash
# Build and run the Keep-awake self-test (T-19F). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/awake-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/AwakeLogic.swift Tests/AwakeSelfTest/main.swift -o "$out"
"$out"
