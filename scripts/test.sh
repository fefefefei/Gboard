#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

pure_logic_tests=(BoardEngineTests BoardPlacementCalculatorTests BoardIdentityTests NativeNotificationSyncPlanTests NativeNotificationActionRouteTests GboardBridgeTests BoardPresentationSpringTests)

static_checks() {
    python3 "$project_dir/scripts/verify-source.py"
    python3 - "$project_dir/scripts" <<'PY'
import ast
from pathlib import Path
import sys
for path in Path(sys.argv[1]).glob('*.py'):
    ast.parse(path.read_text(), filename=str(path))
PY
    for script in "$project_dir"/scripts/*.sh "$project_dir/启动开发版.command"; do /bin/bash -n "$script"; done
    /bin/bash -n "$project_dir/.githooks/pre-commit"
    git -C "$project_dir" diff --check
    git -C "$project_dir" diff --cached --check
}

web_tests() {
    local name files=()
    for name in "$@"; do files+=("$project_dir/WebUI/$name.test.cjs"); done
    node --test "${files[@]}"
}

script_tests() {
    local name
    for name in "$@"; do python3 "$project_dir/scripts/$name.py"; done
}

build_tests() {
    /bin/bash "$project_dir/scripts/test_build_scripts.sh" "$@"
}

fast_tests() {
    web_tests GboardBridge palette
    script_tests test_verify_source test_run_dev test_test_entry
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
        # 断言与用例行是 XCTest 固定格式；系统日志噪声太多时才回退到通用摘要
        {
            grep -E "^Test Case .* failed" "$log" || true
            grep -E "\.swift:[0-9]+: error:" "$log" || true
        } | awk '!seen[$0]++' >&2
        if ! grep -Eq "^Test Case .* failed|\.swift:[0-9]+: error:" "$log"; then
            grep -iE "error:|failed" "$log" | head -n 40 >&2 || true
        fi
        printf 'XCTest failed. Full log: %s\n' "$log" >&2
        return 1
    fi
    release_lock test
    if ! grep -Eq 'Executed [1-9][0-9]* tests?' "$log"; then
        printf 'No XCTest ran. Check the selectors. Full log: %s\n' "$log" >&2
        return 1
    fi
    grep -E "Executed [0-9]+ tests?" "$log" | tail -n 1 || true
}

unit_tests() {
    local name arguments=()
    for name in "$@"; do arguments+=("-only-testing:GboardTests/$name"); done
    run_xctest "${arguments[@]}"
}

usage() {
    printf 'Usage: bash scripts/test.sh [static|web [GboardBridge|palette ...]|scripts [test_verify_source|test_run_dev|test_test_entry ...]|unit [Class[/method] ...]|xctest Class[/method] ...|build [filter]|full]\n' >&2
    return 1
}

validate_xctest_selector() {
    local selector="$1" class="${1%%/*}" name found=0
    [[ "$selector" =~ ^[A-Za-z_][A-Za-z0-9_]*(/[A-Za-z_][A-Za-z0-9_]*)?$ ]] || { usage; return 1; }
    if [[ "$2" == unit ]]; then
        for name in "${pure_logic_tests[@]}"; do
            if [[ "$class" == "$name" ]]; then found=1; break; fi
        done
        [[ "$found" == 1 ]] || { printf 'Not a pure logic test: %s\n' "$class" >&2; return 1; }
    fi
    if ! grep -REq --include='*.swift' "class[[:space:]]+$class[[:space:]]*:[[:space:]]*XCTestCase" "$project_dir/Tests"; then
        printf 'Unknown XCTest class: %s\n' "$class" >&2
        return 1
    fi
}

test_entry() {
    local tier="${1:-static}" name
    if (( $# )); then shift; fi
    case "$tier" in
        static) (( $# == 0 )) || { usage; return 1; } ;;
        web)
            if (( $# == 0 )); then set -- GboardBridge palette; fi
            for name in "$@"; do
                case "$name" in GboardBridge|palette) ;; *) usage; return 1 ;; esac
            done
            ;;
        scripts)
            if (( $# == 0 )); then set -- test_verify_source test_run_dev test_test_entry; fi
            for name in "$@"; do
                case "$name" in test_verify_source|test_run_dev|test_test_entry) ;; *) usage; return 1 ;; esac
            done
            ;;
        unit|xctest)
            if [[ "$tier" == unit && $# == 0 ]]; then set -- "${pure_logic_tests[@]}"; fi
            (( $# )) || { usage; return 1; }
            for name in "$@"; do validate_xctest_selector "$name" "$tier"; done
            ;;
        build) (( $# <= 1 )) || { usage; return 1; } ;;
        full)
            (( $# == 0 )) || { usage; return 1; }
            [[ "${GITHUB_ACTIONS:-}" == true ]] || { printf 'full runs only in GitHub Actions. Select the affected tests locally.\n' >&2; return 1; }
            ;;
        *) usage; return 1 ;;
    esac
    case "$tier" in
        static) static_checks ;;
        web) static_checks; web_tests "$@" ;;
        scripts) static_checks; script_tests "$@" ;;
        unit)
            static_checks
            fast_tests
            unit_tests "$@"
            ;;
        xctest) static_checks; unit_tests "$@" ;;
        build) static_checks; build_tests "$@" ;;
        full)
            static_checks
            fast_tests
            run_xctest
            build_tests
            ;;
    esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then test_entry "$@"; fi
