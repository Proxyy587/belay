#!/usr/bin/env bash
# Frees the port range this workspace reserved.
set -uo pipefail
rm -f "$SUPERSET_ROOT_PATH/.ports/$SUPERSET_WORKSPACE_NAME"
