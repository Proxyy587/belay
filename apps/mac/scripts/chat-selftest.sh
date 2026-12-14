#!/bin/bash
# Build and run the chat self-test: tool-step grouping, "$" skills, fuzzy order, produced images, jump-to-latest, turns. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/chat-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/ChatLogic.swift Tests/ChatSelfTest/main.swift -o "$out"
"$out"
