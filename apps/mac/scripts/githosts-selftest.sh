#!/bin/bash
# Build and run the git hosts and review threads self-test: decoding what belayd sends and the words around it. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/githosts-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/GitFlowModels.swift Sources/Belay/BaseCamp/PullsModels.swift Tests/GitHostsSelfTest/main.swift -o "$out"
"$out"
