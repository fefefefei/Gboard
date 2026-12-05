#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

build_dev_app() {
    if [[ ! -f "$project_dir/Gboard.xcodeproj/project.pbxproj" || "$project_dir/project.yml" -nt "$project_dir/Gboard.xcodeproj/project.pbxproj" ]]; then
        xcodegen generate --spec "$project_dir/project.yml"
    fi
    /usr/bin/xcodebuild -project "$project_dir/Gboard.xcodeproj" -scheme Gboard -configuration Debug -derivedDataPath "$build_root/DerivedData" CODE_SIGNING_ALLOWED=NO ENABLE_DEBUG_DYLIB=NO build
}

refresh_dev_resources() {
    python3 "$project_dir/scripts/webui_resources.py" "$dev_app/Contents/Resources/WebUI"
}

sign_dev_app() {
    /usr/bin/codesign --force --deep --options runtime --timestamp=none --sign "$signing_identity" "$dev_app"
}

quit_running_gboard() {
    if ! /usr/bin/pgrep -x Gboard >/dev/null; then return; fi
    /usr/bin/osascript -e 'tell application id "com.fefefefei.Gboard" to quit'
    for ((attempt = 0; attempt < 50; attempt++)); do
        if ! /usr/bin/pgrep -x Gboard >/dev/null; then return; fi
        sleep 0.1
    done
    printf 'Gboard did not quit. Stop the running process and try again.\n' >&2
    return 1
}

launch_dev_app() {
    printf 'Running %s\n' "$dev_binary"
    GBOARD_DEV_RUN=1 exec "$dev_binary"
}

run_dev() {
    build_root="${GBOARD_BUILD_DIR:-$project_dir/build}"
    dev_app="$build_root/DerivedData/Build/Products/Debug/Gboard.app"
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
    refresh_dev_resources
    sign_dev_app
    quit_running_gboard
    launch_dev_app
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then run_dev "$@"; fi
