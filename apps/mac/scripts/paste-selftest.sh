#!/bin/bash
# Build and run the large-paste self-test: when a long message becomes a text file. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/paste-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/PasteLogic.swift Tests/PasteSelfTest/main.swift -o "$out"
"$out"
