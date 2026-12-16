#!/bin/bash
set -Eeuo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "${BASH_SOURCE[0]}")"
exec /bin/bash scripts/dev-preview.sh "$@"
