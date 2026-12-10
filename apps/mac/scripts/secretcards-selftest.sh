#!/bin/bash
# Build and run the secret-card self-test: wording and checks for the secret and sign-in cards. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/secretcards-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/SecretCardLogic.swift Tests/SecretCardsSelfTest/main.swift -o "$out"
"$out"
