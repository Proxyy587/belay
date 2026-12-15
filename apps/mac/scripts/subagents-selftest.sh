#!/bin/bash
# Build and run the sub-agents self-test: how events change the list, the header words, the switch note. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/subagents-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/SubagentsLogic.swift Sources/Belay/BaseCamp/UsageLogic.swift Tests/SubagentsSelfTest/main.swift -o "$out"
"$out"
