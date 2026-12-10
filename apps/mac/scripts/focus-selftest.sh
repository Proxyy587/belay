#!/bin/bash
# Build and run the self-test for keyboard control of sliders, F6 region cycling and the announcement rate limit (B-113): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/focus-selftest"
swiftc -O -swift-version 6 Sources/Belay/Design/FocusLogic.swift Tests/FocusSelfTest/main.swift -o "$out"
"$out"
