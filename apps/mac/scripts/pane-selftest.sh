#!/bin/bash
# Build and run the browser pane self-test: the agent's page scripts against a local fixture in a headless web view. No network, no window.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/pane-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/PaneScripts.swift Tests/PaneSelfTest/main.swift -o "$out"
"$out"
