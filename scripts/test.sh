#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

pure_logic_tests=(BoardEngineTests BoardPlacementCalculatorTests BoardIdentityTests NativeNotificationSyncPlanTests NativeNotificationActionRouteTests GboardBridgeTests BoardPresentationSpringTests)

static_checks() {
    python3 "$project_dir/scripts/verify-source.py"
    node --test "$project_dir/WebUI/GboardBridge.test.cjs" "$project_dir/WebUI/palette.test.cjs"
    for script in "$project_dir"/scripts/*.sh "$project_dir/启动开发版.command"; do /bin/bash -n "$script"; done
    python3 "$project_dir/scripts/test_verify_source.py"
    python3 "$project_dir/scripts/test_run_dev.py"
    python3 "$project_dir/scripts/test_test_entry.py"
}

script_tests() {
    /bin/bash "$project_dir/scripts/test_build_scripts.sh"
}

run_xctest() {
    local log="$build_root/test/logs/xctest.log"
    mkdir -p "${log%/*}"
    trap 'release_lock test' EXIT
    acquire_lock test
    ensure_project
    printf 'Running XCTest in %s (log: %s)\n' "$build_root/test" "$log"
    # 不写绝对路径，脚本测试通过 PATH 替换 xcodebuild
    if ! xcodebuild -project "$project_dir/Gboard.xcodeproj" -scheme Gboard -configuration Debug -derivedDataPath "$build_root/test/DerivedData" CODE_SIGNING_ALLOWED=NO GBOARD_IDENTITY_SUFFIX=.test test "$@" > "$log" 2>&1; then
        grep -iE "error:|failed" "$log" | head -n 40 >&2 || true
        printf 'XCTest failed. Full log: %s\n' "$log" >&2
        return 1
    fi
    release_lock test
    grep -E "Executed [0-9]+ tests" "$log" | tail -n 1 || true
}

unit_tests() {
    local name arguments=()
    for name in "${pure_logic_tests[@]}"; do arguments+=("-only-testing:GboardTests/$name"); done
    run_xctest "${arguments[@]}"
}

test_entry() {
    local tier
    if [[ "$#" -gt 1 ]]; then tier=; else tier="${1:-full}"; fi
    case "$tier" in
        static) static_checks ;;
        unit)
            static_checks
            unit_tests
            ;;
        full)
            static_checks
            run_xctest
            script_tests
            ;;
        *) printf 'Usage: bash scripts/test.sh [static|unit|full]\n' >&2; return 1 ;;
    esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then test_entry "$@"; fi
