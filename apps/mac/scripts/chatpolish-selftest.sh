#!/bin/bash
# Build and run the chat polish self-test: day headings, pins, reactions, unread divider, retry. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/chatpolish-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ChatPolish.swift Tests/ChatPolishSelfTest/main.swift -o "$out"
"$out"
