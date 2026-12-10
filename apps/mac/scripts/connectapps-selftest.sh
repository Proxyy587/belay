#!/bin/bash
# Build and run the Connect apps self-test: search, category, connected state, token fields. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/connectapps-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ConnectAppsLogic.swift Tests/ConnectAppsSelfTest/main.swift -o "$out"
"$out"
