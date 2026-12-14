#!/bin/bash
# Build and run the buddy list marks and failover marker self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/roster-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/RosterLogic.swift Tests/RosterSelfTest/main.swift -o "$out"
"$out"
