#!/bin/bash
# Build and run the theme file and contrast self-test: pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/themes-selftest"
swiftc -O -swift-version 6 Sources/Belay/Settings/ThemeModel.swift Sources/Belay/Settings/ThemeLogic.swift Sources/Belay/Design/ContrastLogic.swift Tests/ThemesSelfTest/main.swift -o "$out"
"$out"
