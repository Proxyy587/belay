#!/bin/bash
# Build and run the thread list self-test: status lines, grouping, search, arrow keys, menu. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/sidebar-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/SidebarLogic.swift Tests/SidebarSelfTest/main.swift -o "$out"
"$out"
