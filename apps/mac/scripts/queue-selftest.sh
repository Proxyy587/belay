#!/bin/bash
# Build and run the message queue self-test: when waiting messages go, and when they stay. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/queue-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/MessageQueue.swift Tests/QueueSelfTest/main.swift -o "$out"
"$out"
