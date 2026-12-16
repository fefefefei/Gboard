#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

build_dev_app() {
    ensure_project
    /usr/bin/xcodebuild -project "$project_dir/Gboard.xcodeproj" -scheme Gboard -configuration Debug -derivedDataPath "$build_root/dev/DerivedData" CODE_SIGNING_ALLOWED=NO ENABLE_DEBUG_DYLIB=NO build
}

refresh_dev_resources() {
    /bin/bash "$project_dir/scripts/package-webui-vite.sh" "$dev_app/Contents/Resources/WebUI" Debug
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
    local commit
    commit=$(git -C "$project_dir" rev-parse --short HEAD 2>/dev/null || echo unknown)
    if [[ -n "$(git -C "$project_dir" status --porcelain 2>/dev/null || true)" ]]; then
        commit="${commit}-dirty"
    fi
    printf 'Running %s (commit=%s)\n' "$dev_binary" "$commit"
    GBOARD_DEV_COMMIT="$commit" exec "$dev_binary"
}

run_dev() {
    dev_app="$build_root/dev/DerivedData/Build/Products/Debug/Gboard.app"
    dev_binary="$dev_app/Contents/MacOS/Gboard"
    if [[ "$#" -gt 1 ]]; then printf 'Usage: bash scripts/run-dev.sh [--no-build]\n' >&2; return 1; fi
    case "${1:-}" in
        # 完整构建的 postBuildScript 已打包 Vite 产物；仅 --no-build 需要单独刷新 WebUI
        "") build_dev_app ;;
        --no-build) refresh_dev_resources ;;
        *) printf 'Usage: bash scripts/run-dev.sh [--no-build]\n' >&2; return 1 ;;
    esac
    if [[ ! -x "$dev_binary" ]]; then
        printf 'Debug executable missing. Run bash scripts/run-dev.sh first.\n' >&2
        return 1
    fi
    require_development_identity
    sign_dev_app
    quit_running_dev_app
    launch_dev_app
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then run_dev "$@"; fi
