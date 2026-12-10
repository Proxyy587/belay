#!/bin/bash
# Build and run the attachments self-test: large paste to a file, the gallery, image crop, Mermaid safety. Pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/attachments-selftest"
swiftc -O -swift-version 6 Sources/Belay/BaseCamp/PasteLogic.swift Sources/Belay/BaseCamp/AttachmentsLogic.swift Sources/Belay/BaseCamp/MermaidLogic.swift Tests/AttachmentsSelfTest/main.swift -o "$out"
"$out"
