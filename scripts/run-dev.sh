#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

build_dev_app() {
    ensure_project
    /usr/bin/xcodebuild -project "$project_dir/Gboard.xcodeproj" -scheme Gboard -configuration Debug -derivedDataPath "$build_root/dev/DerivedData" CODE_SIGNING_ALLOWED=NO ENABLE_DEBUG_DYLIB=NO build
}

refresh_dev_resources() {
    python3 "$project_dir/scripts/webui_resources.py" "$dev_app/Contents/Resources/WebUI"
}

sign_dev_app() {
    /usr/bin/codesign --force --deep --options runtime --timestamp=none --sign "$signing_identity" "$dev_app"
}

require_development_identity() {
    local identity
    identity=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$dev_app/Contents/Info.plist")
    if [[ "$identity" != "$development_identity" ]]; then
        printf 'Debug app has identity %s instead of %s. Run bash scripts/run-dev.sh to rebuild it.\n' "$identity" "$development_identity" >&2
        return 1
    fi
}

quit_running_dev_app() {
    quit_gboard_pids_or_fail "$(gboard_pids_matching "$dev_app" "$development_identity")"
}

launch_dev_app() {
    printf 'Running %s\n' "$dev_binary"
    exec "$dev_binary"
}

run_dev() {
    dev_app="$build_root/dev/DerivedData/Build/Products/Debug/Gboard.app"
    dev_binary="$dev_app/Contents/MacOS/Gboard"
    if [[ "$#" -gt 1 ]]; then printf 'Usage: bash scripts/run-dev.sh [--no-build]\n' >&2; return 1; fi
    case "${1:-}" in
        "") build_dev_app ;;
        --no-build)
            ;;
        *) printf 'Usage: bash scripts/run-dev.sh [--no-build]\n' >&2; return 1 ;;
    esac
    if [[ ! -x "$dev_binary" ]]; then
        printf 'Debug executable missing. Run bash scripts/run-dev.sh first.\n' >&2
        return 1
    fi
    require_development_identity
    refresh_dev_resources
    sign_dev_app
    quit_running_dev_app
    launch_dev_app
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then run_dev "$@"; fi
