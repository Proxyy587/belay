#!/bin/bash
# Build and run the self-test for the editor's syntax colours, git marks, previews and file naming (B-111): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/files-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/SyntaxLogic.swift Sources/Belay/BaseCamp/FilesLogic.swift Tests/FilesSelfTest/main.swift -o "$out"
"$out"
