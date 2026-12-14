#!/bin/bash
# Build and run the workspace panel self-test (UI-C): file icons, meters, search grouping, empty-state words. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/panel-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/PanelLogic.swift Tests/PanelSelfTest/main.swift -o "$out"
"$out"
