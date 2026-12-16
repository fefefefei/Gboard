project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"
release_identity=com.fefefefei.Gboard
development_identity=com.fefefefei.Gboard.dev
build_root="${GBOARD_BUILD_DIR:-$project_dir/build}"

lock_path() {
    printf '%s/.locks/%s.lock\n' "$build_root" "$1"
}

acquire_lock() {
    local lock_file owner waited=0 misses=0
    lock_file=$(lock_path "$1")
    mkdir -p "${lock_file%/*}"
    printf '%s\n' "$$" > "$lock_file.$$"
    until ln "$lock_file.$$" "$lock_file" 2>/dev/null; do
        if [[ ! -f "$lock_file" ]]; then
            # 锁刚被释放时 ln 与竞争者同时失败，重试；连续落空说明文件系统不支持硬链接
            if (( ++misses > 3 )); then
                rm -f "$lock_file.$$"
                printf 'Cannot take the %s lock at %s\n' "$1" "$lock_file" >&2
                return 1
            fi
            continue
        fi
        misses=0
        owner=$(cat "$lock_file" 2>/dev/null || true)
        if [[ -z "$owner" ]] || ! ps -p "$owner" >/dev/null 2>&1; then
            rm -f "$lock_file"
            continue
        fi
        if (( waited == 0 )); then printf 'Waiting for process %s to release the %s lock\n' "$owner" "$1" >&2; fi
        sleep 1
        waited=$((waited + 1))
    done
    rm -f "$lock_file.$$"
}

release_lock() {
    local lock_file
    lock_file=$(lock_path "$1")
    if [[ "$(cat "$lock_file" 2>/dev/null)" == "$$" ]]; then rm -f "$lock_file"; fi
}

generate_project() {
    xcodegen generate --spec "$project_dir/project.yml"
}

project_stamp_path="$project_dir/Gboard.xcodeproj/.gboard-stamp"

project_stamp() {
    local directory
    { /usr/bin/shasum -a 256 "$project_dir/project.yml" | /usr/bin/cut -d' ' -f1
      for directory in "$project_dir/Sources" "$project_dir/Tests"; do
          if [[ -d "$directory" ]]; then find "$directory" -type f ! -name '.DS_Store'; fi
      done | LC_ALL=C sort
    } | /usr/bin/shasum -a 256 | /usr/bin/cut -d' ' -f1
}

project_is_current() {
    [[ -f "$project_dir/Gboard.xcodeproj/project.pbxproj" && -f "$project_stamp_path" && "$(cat "$project_stamp_path" 2>/dev/null)" == "$(project_stamp)" ]]
}

write_project() {
    # 先取戳再生成：生成期间源码有变时，戳与工程不一致，下次仍会重新生成
    local stamp
    stamp=$(project_stamp)
    generate_project
    printf '%s\n' "$stamp" > "$project_stamp_path"
}

regenerate_project() {
    acquire_lock project
    write_project
    release_lock project
}

ensure_project() {
    if project_is_current; then return; fi
    acquire_lock project
    if project_is_current; then release_lock project; return; fi
    write_project
    release_lock project
}

build_signed_app() {
    local build_root="$1"
    local codesign_args=(--force --deep --options runtime --timestamp=none --sign "$signing_identity")
    local xcodebuild_args=(
        -project "$project_dir/Gboard.xcodeproj"
        -scheme Gboard
        -configuration Release
        -derivedDataPath "$build_root/DerivedData"
        CODE_SIGNING_ALLOWED=NO
    )
    if [[ -n "${GBOARD_KEYCHAIN:-}" ]]; then
        codesign_args+=(--keychain "$GBOARD_KEYCHAIN")
    fi
    if [[ -n "${GBOARD_RELEASE_VERSION:-}" ]]; then
        xcodebuild_args+=("MARKETING_VERSION=$GBOARD_RELEASE_VERSION")
    fi
    if [[ -n "${GBOARD_RELEASE_BUILD_NUMBER:-}" ]]; then
        xcodebuild_args+=("CURRENT_PROJECT_VERSION=$GBOARD_RELEASE_BUILD_NUMBER")
    fi
    command -v xcodegen >/dev/null
    regenerate_project
    /usr/bin/xcodebuild "${xcodebuild_args[@]}" build
    built_app="$build_root/DerivedData/Build/Products/Release/Gboard.app"
    /usr/bin/codesign "${codesign_args[@]}" "$built_app"
    verify_bundle "$built_app"
}

verify_signature() {
    local candidate="$1" identity
    identity=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$candidate/Contents/Info.plist" 2>/dev/null || true)
    if [[ "$identity" != "$release_identity" ]]; then
        printf '%s has identity %s instead of %s\n' "$candidate" "$identity" "$release_identity" >&2
        return 1
    fi
    /usr/bin/codesign --verify --deep --strict --verbose=2 "$candidate"
    if ! /usr/bin/codesign --display --verbose=4 "$candidate" 2>&1 | /usr/bin/grep -Fx "Authority=$signing_identity" >/dev/null; then
        printf '%s is not signed by %s\n' "$candidate" "$signing_identity" >&2
        return 1
    fi
}

verify_bundle() {
    verify_signature "$1"
    python3 "$project_dir/scripts/verify-vite-bundle.py" "$1/Contents/Resources/WebUI"
}

# Vite 依赖自举：已安装依赖缺失或旧于锁文件（含首次克隆）时按 package-lock.json 安装，主线无需手工 npm install。
ensure_webui_deps() {
    local install=""
    [[ -x "$project_dir/node_modules/.bin/vite" ]] || install=1
    [[ "$project_dir/package-lock.json" -nt "$project_dir/node_modules/.package-lock.json" ]] && install=1
    if [[ -z "$install" ]]; then return 0; fi
    if ! command -v npm >/dev/null 2>&1; then
        printf 'Missing npm. Install Node.js 20.19+ first (brew install node).\n' >&2
        return 1
    fi
    (cd "$project_dir" && npm ci --no-audit --no-fund)
}

gboard_pids() { /usr/bin/pgrep -x Gboard || true; }

gboard_pids_matching() {
    local pid executable
    for pid in $(gboard_pids); do
        # set -E 下，命令替换里的失败命令会在子壳中触发调用方的 ERR 陷阱
        executable=$(ps -o comm= -p "$pid" 2>/dev/null || true)
        if [[ -n "$executable" ]] && [[ "$executable" == "$1/"* || "$(app_identity "$executable")" == "$2" ]]; then echo "$pid"; fi
    done
}

app_identity() {
    local directory parent
    directory="${1%/*}"
    while [[ -n "$directory" && "$directory" != "/" ]]; do
        if [[ "$directory" == *.app && -f "$directory/Contents/Info.plist" ]]; then
            /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$directory/Contents/Info.plist" 2>/dev/null || true
            return
        fi
        parent="${directory%/*}"
        [[ "$parent" == "$directory" ]] && return
        directory="$parent"
    done
}

quit_gboard_pids() {
    local pid
    for pid in "$@"; do
        /usr/bin/osascript -l JavaScript -e "ObjC.import('AppKit'); \$.NSRunningApplication.runningApplicationWithProcessIdentifier($pid).terminate" >/dev/null
    done
}

gboard_pids_alive() {
    # 僵尸进程已经退出，只是尚未被父进程回收
    local pid state
    for pid in "$@"; do
        state=$(ps -o stat= -p "$pid" 2>/dev/null || true)
        if [[ -n "$state" && "${state//[[:space:]]/}" != Z* ]]; then echo "$pid"; fi
    done
}

wait_for_pids_to_exit() {
    local attempt
    for ((attempt = 0; attempt < 50; attempt++)); do
        [[ -z "$(gboard_pids_alive "$@")" ]] && return 0
        sleep 0.1
    done
    return 1
}

quit_gboard_pids_or_fail() {
    local pids=($1)
    (( ${#pids[@]} )) || return 0
    quit_gboard_pids "${pids[@]}"
    if ! wait_for_pids_to_exit "${pids[@]}"; then
        printf 'Gboard did not quit. Stop process %s and try again.\n' "${pids[*]}" >&2
        return 1
    fi
}
