#!/bin/bash
# Fetch the pinned Mermaid build (MIT) into apps/mac/Resources/mermaid/, where run.sh and make-dmg.sh pick it up. The file is large (5.7 MB),
# so it is not committed: it is downloaded from the npm registry and checked against the SHA-256 below before it is used (ADR 0043).
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=12.4.1
SHA256=9b5293fd4b93ee841010d1089147c585d2a29a7f9605070d2a0d8d3c32f90820
OUT=Resources/mermaid
if [ -f "$OUT/mermaid.min.js" ] && [ "$(shasum -a 256 "$OUT/mermaid.min.js" | cut -d' ' -f1)" = "$SHA256" ]; then echo "mermaid $VERSION already in place"; exit 0; fi
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
curl -fsSL "https://registry.npmjs.org/mermaid/-/mermaid-$VERSION.tgz" -o "$tmp/m.tgz"
tar -xzf "$tmp/m.tgz" -C "$tmp" package/dist/mermaid.min.js package/LICENSE
[ "$(shasum -a 256 "$tmp/package/dist/mermaid.min.js" | cut -d' ' -f1)" = "$SHA256" ] || { echo "mermaid.min.js does not match the pinned SHA-256; not installing it" >&2; exit 1; }
mkdir -p "$OUT"
cp "$tmp/package/dist/mermaid.min.js" "$OUT/mermaid.min.js"
cp "$tmp/package/LICENSE" "$OUT/LICENSE"
echo "mermaid $VERSION installed in apps/mac/$OUT"
