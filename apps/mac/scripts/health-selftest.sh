#!/bin/bash
# Build and run the health check self-test: what each fact means, and the headline. Pure logic, no system calls.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/health-selftest"
swiftc -O -swift-version 6 Sources/Belay/Settings/HealthLogic.swift Tests/HealthSelfTest/main.swift -o "$out"
"$out"
