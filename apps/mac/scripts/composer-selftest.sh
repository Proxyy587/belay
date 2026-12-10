#!/bin/bash
# Build and run the composer flow self-test: send and go next, recall, stash, "@" and "#" menus, cite. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/composer-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ComposerFlow.swift Tests/ComposerSelfTest/main.swift -o "$out"
"$out"
