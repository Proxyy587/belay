#!/bin/bash
# Build and run the connector service-row self-test: status, label and the one button per state. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/servicestatus-selftest"
swiftc -O -swift-version 6 Sources/Belay/Settings/ServiceStatusLogic.swift Tests/ServiceStatusSelfTest/main.swift -o "$out"
"$out"
