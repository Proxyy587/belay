#!/bin/bash
# Build and run the read-aloud text self-test: pure logic, no audio.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/speech-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/SpeechLogic.swift Tests/SpeechSelfTest/main.swift -o "$out"
"$out"
