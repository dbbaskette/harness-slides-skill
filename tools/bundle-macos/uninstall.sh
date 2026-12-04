#!/bin/bash
# Harness Slides for macOS (Apple Silicon): removes what ./install.sh set up and puts back what it replaced (skill
# links, Harness Brand as it was, its brands-folder setting). Runs install.sh --uninstall from this folder, passing
# any options on (for example --restore-previous). It works after the installed bundle folder is gone.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
[ -f "$here/install.sh" ] || { echo "ERROR: install.sh is not next to uninstall.sh; run it from the unzipped folder." >&2; exit 1; }
exec /bin/bash "$here/install.sh" --uninstall "$@"
