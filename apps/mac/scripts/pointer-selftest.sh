#!/bin/bash
# Agent pointer self-test: screen/AppKit conversion, displays, flight time, intent phases (T-43). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/pointer-selftest"
swiftc -O -swift-version 6 Sources/Belay/MacBridge/PointerLogic.swift Tests/PointerSelfTest/main.swift -o "$out"
"$out"
