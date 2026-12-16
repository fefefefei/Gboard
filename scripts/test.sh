#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

require_tool() {
    local tool="$1" hint="$2"
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Missing %s. Install via: %s\n' "$tool" "$hint" >&2
        return 1
    fi
}

static_checks() {
    python3 "$project_dir/scripts/verify-source.py"
    python3 "$project_dir/scripts/design_tokens.py" --self-test
    python3 "$project_dir/scripts/webui_resources.py" --self-test
    python3 "$project_dir/scripts/verify-architecture.py" --self-test
    python3 "$project_dir/scripts/verify-vite-bundle.py" --self-test
    python3 "$project_dir/scripts/release_notes.py" --self-test
    python3 "$project_dir/scripts/verify-architecture.py"
    require_tool biome "brew install biome"
    require_tool swiftlint "brew install swiftlint"
    biome lint "$project_dir/WebUI"
    swiftlint lint --strict --quiet --config "$project_dir/.swiftlint.yml" "$project_dir/Sources" "$project_dir/Tests"
    python3 - "$project_dir/scripts" <<'PY'
import ast
from pathlib import Path
import sys
for path in Path(sys.argv[1]).glob('*.py'):
    ast.parse(path.read_text(), filename=str(path))
PY
    python3 - "$project_dir" <<'PY'
from pathlib import Path
import re
import sys

root = Path(sys.argv[1])
failures = []

for path in sorted((root / 'Tests').rglob('*.swift')):
    src = path.read_text()
    rel = path.relative_to(root).as_posix()
    if re.search(r'^\s*import\s+WebKit\b', src, re.MULTILINE):
        failures.append(f'Forbidden WebKit import in test: {rel}')
    if re.search(r'\bXCUI(Application|Element)\b', src):
        failures.append(f'Forbidden XCUI automation in test: {rel}')

for path in sorted((root / 'WebUI').rglob('*.test.*')):
    failures.append(f'Orphan WebUI test outside Full CI: {path.relative_to(root).as_posix()}')

for pattern in ('test_*.py', 'test_*.sh'):
    for path in sorted((root / 'scripts').glob(pattern)):
        failures.append(f'Orphan script test outside Full CI: {path.relative_to(root).as_posix()}')

if failures:
    raise SystemExit('\n'.join(failures))
PY
    for script in "$project_dir"/scripts/*.sh "$project_dir"/*.command; do /bin/bash -n "$script"; done
    /bin/bash -n "$project_dir/.githooks/pre-commit"
    git -C "$project_dir" diff --check
    git -C "$project_dir" diff --cached --check
}

run_xctest() {
    local log="$build_root/test/logs/xctest.log"
    mkdir -p "${log%/*}"
    trap 'release_lock test' EXIT
    acquire_lock test
    ensure_project
    printf 'Running XCTest in %s (log: %s)\n' "$build_root/test" "$log"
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

webui_tests() {
    require_tool node "brew install node"
    ensure_webui_deps
    # Vitest 承载 React 切片组件测试；旧 node:test 套件继续覆盖存量模块。
    (cd "$project_dir" && node_modules/.bin/vitest run --config vitest.config.js)
    # 迁移后 legacy 渲染点经挂载桥导入 JSX 切片：node:test 用与 Vite 同源的 oxc 转换加载 .jsx。
    node --test --import "$project_dir"/Tests/WebUI/helpers/jsx-register.mjs "$project_dir"/Tests/WebUI/*.test.mjs
}

unit_tests() {
    local name arguments=()
    for name in "$@"; do arguments+=("-only-testing:GboardTests/$name"); done
    run_xctest ${arguments[@]+"${arguments[@]}"}
}

usage() {
    printf 'Usage: bash scripts/test.sh [static|unit [Class[/method] ...]|ci [base-ref]]\n' >&2
    return 1
}

ci_needs_unit_tests() {
    local base_ref="${1:-}" changed path
    if [[ -z "$base_ref" ]] || ! git -C "$project_dir" rev-parse --verify --quiet "$base_ref" >/dev/null; then
        return 0
    fi
    changed=$(git -C "$project_dir" diff --name-only "$base_ref"...HEAD)
    if [[ -z "$changed" ]]; then
        return 0
    fi
    while IFS= read -r path; do
        case "$path" in
            Sources/*|Tests/*|Resources/*|project.yml|.swiftlint.yml|scripts/test.sh|scripts/build-core.sh|.github/workflows/ci.yml)
                return 0
                ;;
        esac
    done <<< "$changed"
    return 1
}

validate_xctest_selector() {
    local selector="$1" class="${1%%/*}"
    [[ "$selector" =~ ^[A-Za-z_][A-Za-z0-9_]*(/[A-Za-z_][A-Za-z0-9_]*)?$ ]] || { usage; return 1; }
    if ! grep -REq --include='*.swift' "class[[:space:]]+$class[[:space:]]*:[[:space:]]*XCTestCase" "$project_dir/Tests"; then
        printf 'Unknown XCTest class: %s\n' "$class" >&2
        return 1
    fi
}

test_entry() {
    local tier="${1:-static}" name base_ref=""
    if (( $# )); then shift; fi
    case "$tier" in
        static) (( $# == 0 )) || { usage; return 1; } ;;
        unit)
            for name in "$@"; do validate_xctest_selector "$name"; done
            ;;
        ci)
            (( $# <= 1 )) || { usage; return 1; }
            base_ref="${1:-}"
            ;;
        *) usage; return 1 ;;
    esac
    case "$tier" in
        static) static_checks ;;
        unit)
            static_checks
            webui_tests
            unit_tests "$@"
            ;;
        ci)
            static_checks
            webui_tests
            if ci_needs_unit_tests "$base_ref"; then
                unit_tests
            else
                printf 'Affected-layer CI: no Swift/build surface changed relative to %s; skipping XCTest after static pass.\n' "$base_ref"
            fi
            ;;
    esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then test_entry "$@"; fi
