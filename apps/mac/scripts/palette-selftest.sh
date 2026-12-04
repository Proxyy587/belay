#!/bin/bash
# Build and run the command palette matching and ranking self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/palette-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/PaletteLogic.swift Tests/PaletteSelfTest/main.swift -o "$out"
"$out"
