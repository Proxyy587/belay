#!/bin/bash
# Build and run the terminal emulator and key-encoding self-test (B-013): pure logic, no UI, no Xcode.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/terminal-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/Terminal/TerminalEmulator.swift Sources/Belay/BaseCamp/Terminal/TerminalInput.swift Sources/Belay/BaseCamp/Terminal/TerminalLayout.swift Tests/TerminalSelfTest/main.swift -o "$out"
"$out"
