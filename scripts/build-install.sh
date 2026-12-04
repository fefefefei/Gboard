#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

gboard_is_running() {
    /usr/bin/pgrep -x Gboard >/dev/null
}

quit_gboard() {
    /usr/bin/osascript -e 'tell application id "com.fefefefei.Gboard" to quit'
}

open_installed_app() {
    /usr/bin/open "$1"
}

install_app() {
    build_root="${GBOARD_BUILD_DIR:-$project_dir/build}"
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

    mkdir -p "$build_root/backups"
    if [[ -e "$destination" ]]; then
        backup="$build_root/backups/Gboard-$(date -u +%Y%m%dT%H%M%SZ)-$$.app"
        /usr/bin/ditto "$destination" "$backup"
        printf 'Backup: %s\n' "$backup"
    fi

    build_signed_app "$build_root"

    staging=$(mktemp -d "$install_dir/.gboard-install.XXXXXX")
    /usr/bin/ditto "$built_app" "$staging/Gboard.app"
    verify_bundle "$staging/Gboard.app"
    if gboard_is_running; then
        was_running=1
        quit_gboard
    fi
    installation_started=1
    rm -rf "$destination"
    mv "$staging/Gboard.app" "$destination"
    verify_bundle "$destination"
    rm -rf "$staging"
    staging=""
    installation_started=0
    trap - ERR
    open_installed_app "$destination"
    printf 'Installed %s\n' "$destination"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then install_app; fi
