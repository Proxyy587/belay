#!/bin/bash
# Build and run the browser pane's tab, zoom, viewport and history self-test. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/browsertabs-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/BrowserTabs.swift Tests/BrowserTabsSelfTest/main.swift -o "$out"
"$out"
