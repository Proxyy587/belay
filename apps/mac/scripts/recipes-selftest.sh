#!/bin/bash
# Build and run the automation recipes self-test: every recipe fills a valid draft with a trigger the core really sends. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/recipes-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/AutomationModels.swift Tests/RecipesSelfTest/main.swift -o "$out"
"$out"
