#!/bin/bash
set -Eeuo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
hooks_path=$(git -C "$project_dir" config --get core.hooksPath || true)
if [[ -n "$hooks_path" && "$hooks_path" != .githooks ]]; then
    printf 'core.hooksPath is already %s. Integrate the existing hooks before installing .githooks.\n' "$hooks_path" >&2
    exit 1
fi
git -C "$project_dir" config --local core.hooksPath .githooks
printf 'Installed .githooks for this repository and its linked worktrees.\n'
