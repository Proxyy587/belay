#!/bin/bash
# Workflows, team packs, skills import, routine budgets and route reasons: the words and rules (UI-D). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/autotools-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/AutomationToolsLogic.swift Tests/AutoToolsSelfTest/main.swift -o "$out"
"$out"
