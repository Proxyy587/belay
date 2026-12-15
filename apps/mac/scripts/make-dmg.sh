#!/bin/bash
# Kept for old habits: the packaging lives in scripts/package-mac.sh (build, bundle belayd, ad hoc sign, DMG).
exec "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/package-mac.sh" "$@"
