#!/bin/bash
# Build and run the approval level picker / notch Allow-Deny / notification target self-test (T-07F): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/approval-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ApprovalLogic.swift Sources/Belay/MacBridge/NotifyModels.swift Sources/Belay/MacBridge/DeepLink.swift Tests/ApprovalSelfTest/main.swift -o "$out"
"$out"
