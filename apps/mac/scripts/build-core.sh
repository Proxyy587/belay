#!/bin/bash
# Compile belayd (core/) into one program, so the installed app needs no Bun and no node_modules.
#   scripts/build-core.sh            writes apps/mac/build/belayd
set -euo pipefail
cd "$(dirname "$0")/.."
command -v bun >/dev/null || { echo "bun is not installed (https://bun.sh)" >&2; exit 1; }
mkdir -p build
(cd ../../core && bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null 2>&1)
(cd ../../core && bun build --compile packages/belayd/src/main.ts --outfile "$OLDPWD/build/belayd")
echo "Built $(pwd)/build/belayd"
# The `belay` command line tool (docs/cli.md): its own small program, so a terminal never starts the daemon.
(cd ../../core && bun build --compile packages/belayd/src/cli/main.ts --outfile "$OLDPWD/build/belay")
echo "Built $(pwd)/build/belay"
