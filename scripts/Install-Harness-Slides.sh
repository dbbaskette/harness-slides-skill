#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null || { printf 'Install Node.js 22 or newer, then run this script again.\n' >&2; exit 1; }
exec node "$root/scripts/install.mjs" "$@"
