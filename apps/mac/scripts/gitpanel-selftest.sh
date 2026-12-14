#!/bin/bash
# Build and run the right panel's git self-test (T-44): branch menu order, commit modes, sync words, relative time, Run choices. Pure logic.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/gitpanel-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/GitPanelLogic.swift Sources/Belay/BaseCamp/GitFlowModels.swift Tests/GitPanelSelfTest/main.swift -o "$out"
"$out"
