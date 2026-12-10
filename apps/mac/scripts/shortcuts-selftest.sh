#!/bin/bash
# Build and run the keyboard shortcut and attention self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/shortcuts-selftest"
swiftc -O -swift-version 6 Sources/Belay/Settings/ShortcutsLogic.swift Tests/ShortcutsSelfTest/main.swift -o "$out"
"$out"
