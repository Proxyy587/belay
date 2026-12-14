#!/bin/bash
# New-workspace box self-test: suggestions, default project, hints (UI-D). Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/newtask-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/NewTaskLogic.swift Tests/NewTaskSelfTest/main.swift -o "$out"
"$out"
