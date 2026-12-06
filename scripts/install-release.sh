#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

metadata_field() {
    if [[ -f "$metadata_path" ]]; then
        python3 - "$metadata_path" "$1" <<'EOF'
import json
import sys

try:
    with open(sys.argv[1]) as stream:
        metadata = json.load(stream)
except (OSError, ValueError) as error:
    sys.exit(f'Cannot read the build metadata {sys.argv[1]}: {error}')
print(metadata.get(sys.argv[2], ""))
EOF
    fi
}

verify_archive() {
    local name="${archive##*/}" checksums="${archive%/*}/SHA256SUMS" expected actual
    if [[ ! -f "$checksums" ]]; then
        printf 'SHA256SUMS has no entry for %s\n' "$name" >&2
        return 1
    fi
    expected=$(awk -v name="$name" '$2 == name {print $1}' "$checksums")
    if [[ -z "$expected" ]]; then
        printf 'SHA256SUMS has no entry for %s\n' "$name" >&2
        return 1
    fi
    actual=$(/usr/bin/shasum -a 256 "$archive" | /usr/bin/cut -d' ' -f1)
    if [[ "$actual" != "$expected" ]]; then
        printf '%s does not match its SHA256SUMS entry\n' "$name" >&2
        return 1
    fi
    if [[ -f "$metadata_path" && "$(metadata_field sha256)" != "$actual" ]]; then
        printf '%s does not describe %s\n' "${metadata_path##*/}" "$name" >&2
        return 1
    fi
}

release_app_pids() {
    gboard_pids_matching "$destination" "$release_identity"
}

open_installed_app() {
    /usr/bin/open "$1"
}

install_release() {
    local archive running commit version
    if [[ "$#" != 1 ]]; then
        printf 'Usage: bash scripts/install-release.sh <candidate.zip>\n' >&2
        return 1
    fi
    if [[ ! -f "$1" ]]; then
        printf 'Archive not found: %s\n' "$1" >&2
        return 1
    fi
    archive="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
    metadata_path="${archive%.zip}.json"
    install_dir="${GBOARD_INSTALL_DIR:-/Applications}"
    destination="$install_dir/Gboard.app"
    backup=""
    staging=""
    installation_started=0
    was_running=0

    rollback() {
        status=$?
        trap - ERR
        if [[ "$installation_started" == 1 ]]; then
            rm -rf "$destination"
            if [[ -n "$backup" ]]; then
                /usr/bin/ditto "$backup" "$destination"
                printf 'Restored %s\n' "$backup" >&2
                if [[ "$was_running" == 1 ]]; then open_installed_app "$destination"; fi
            fi
        fi
        if [[ -n "$staging" ]]; then rm -rf "$staging"; fi
        exit "$status"
    }
    trap rollback ERR

    verify_archive
    commit=$(metadata_field commit)

    staging=$(mktemp -d "$install_dir/.gboard-install.XXXXXX")
    /usr/bin/ditto -x -k "$archive" "$staging"
    verify_signature "$staging/Gboard.app"

    mkdir -p "$build_root/backups"
    if [[ -e "$destination" ]]; then
        backup="$build_root/backups/Gboard-$(date -u +%Y%m%dT%H%M%SZ)-$$.app"
        /usr/bin/ditto "$destination" "$backup"
        printf 'Backup: %s\n' "$backup"
    fi

    running=$(release_app_pids)
    if [[ -n "$running" ]]; then was_running=1; fi
    quit_gboard_pids_or_fail "$running"
    installation_started=1
    rm -rf "$destination"
    mv "$staging/Gboard.app" "$destination"
    verify_signature "$destination"
    rm -rf "$staging"
    staging=""
    installation_started=0
    trap - ERR
    open_installed_app "$destination"
    version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$destination/Contents/Info.plist")
    if [[ -n "$commit" ]]; then
        printf 'Installed %s (v%s, commit %s)\n' "$destination" "$version" "$commit"
    else
        printf 'Installed %s (v%s)\n' "$destination" "$version"
    fi
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then install_release "$@"; fi
