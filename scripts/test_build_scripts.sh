#!/bin/bash
set -uo pipefail

scripts_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project_dir="$(cd "$scripts_dir/.." && pwd)"
installed_app=/Applications/Gboard.app
signer="${GBOARD_SIGNING_IDENTITY:-Gboard}"
filter="${1:-}"
temp_root="${TMPDIR:-/tmp}"
temp_root="${temp_root%/}"
scratch=$(mktemp -d "$temp_root/gboard-build-scripts-test.XXXXXX")
build_root="$scratch/build"
passed=0
failed=0
skipped=0

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

skip() {
    echo "$1" > "$scratch/$current.skipped"
    exit 0
}

assert_eq() {
    [[ "$1" == "$2" ]] || fail "expected [$1], got [$2]: $3"
}

sorted_lines() {
    LC_ALL=C sort
}

package_build_directories() {
    ls -d "$temp_root"/gboard-package.* 2>/dev/null | sorted_lines || true
}

running_gboard_pids() {
    pgrep -x Gboard | sorted_lines || true
}

backups_listing() {
    ls -1 "$1" 2>/dev/null | sorted_lines || true
}

installed_app_fingerprint() {
    if [[ ! -d "$installed_app" ]]; then
        echo absent
        return
    fi
    find "$installed_app" -exec stat -f '%N %m %z' {} + | sorted_lines
    codesign --display --verbose=4 "$installed_app" 2>&1
    shasum -a 256 "$installed_app/Contents/_CodeSignature/CodeResources"
}

json_field() {
    python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"
}

# 打包测试在已提交的工作区副本里运行，真实工作区是否干净不影响结果
committed_copy() {
    mkdir -p "$1"
    while IFS= read -r -d '' file; do
        if [[ -e "$project_dir/$file" ]]; then printf '%s\0' "$file"; fi
    done < <(git -C "$project_dir" ls-files -co --exclude-standard -z) | tar -c -C "$project_dir" --null -T - -f - | tar -x -C "$1"
    git -C "$1" init -q
    git -C "$1" add -A
    git -C "$1" -c user.name=gboard-test -c user.email=gboard-test@localhost commit -qm snapshot
}

ensure_packaged() {
    if [[ -d "$scratch/packaged/out" ]]; then return; fi
    mkdir -p "$scratch/packaged/out"
    committed_copy "$scratch/repo"
    installed_app_fingerprint > "$scratch/packaged/installed-before"
    backups_listing "$project_dir/build/backups" > "$scratch/packaged/backups-before"
    running_gboard_pids > "$scratch/packaged/pids-before"
    if ! GBOARD_OUTPUT_DIR="$scratch/packaged/out" bash "$scratch/repo/scripts/package-release.sh" > "$scratch/packaged/stdout" 2> "$scratch/packaged/stderr"; then
        fail "packaging failed: $(tail -n 15 "$scratch/packaged/stderr")"
    fi
    installed_app_fingerprint > "$scratch/packaged/installed-after"
    backups_listing "$project_dir/build/backups" > "$scratch/packaged/backups-after"
    running_gboard_pids > "$scratch/packaged/pids-after"
}

packaged_archive() {
    ls "$scratch"/packaged/out/Gboard-v*-macos-*.zip
}

packaged_metadata() {
    ls "$scratch"/packaged/out/Gboard-v*-macos-*.json
}

ensure_failed_packaging() {
    if [[ -d "$scratch/failed-packaging" ]]; then return; fi
    ensure_packaged
    mkdir -p "$scratch/failed-packaging/out"
    package_build_directories > "$scratch/failed-packaging/build-dirs-before"
    status=0
    GBOARD_SIGNING_IDENTITY=Gboard-No-Such-Identity GBOARD_OUTPUT_DIR="$scratch/failed-packaging/out" bash "$scratch/repo/scripts/package-release.sh" > "$scratch/failed-packaging/stdout" 2> "$scratch/failed-packaging/stderr" || status=$?
    echo "$status" > "$scratch/failed-packaging/status"
    package_build_directories > "$scratch/failed-packaging/build-dirs-after"
}

source "$scripts_dir/build-core.sh"

project_identity() {
    ensure_project >/dev/null
    /usr/bin/xcodebuild -project "$project_dir/Gboard.xcodeproj" -target Gboard -configuration "$1" -showBuildSettings 2>/dev/null | awk -F' = ' '/^ *PRODUCT_BUNDLE_IDENTIFIER = /{print $2; exit}'
}

test_debug_build_takes_the_development_identity() {
    assert_eq com.fefefefei.Gboard.dev "$(project_identity Debug)" 'Debug bundle identifier'
}

test_release_build_keeps_the_release_identity() {
    assert_eq com.fefefefei.Gboard "$(project_identity Release)" 'Release bundle identifier'
    assert_eq com.fefefefei.Gboard "$(export GBOARD_IDENTITY_SUFFIX=.test; project_identity Release)" 'Release bundle identifier with the suffix in the environment'
}

test_packaging_writes_versioned_zip_and_checksum_file_that_verify() {
    ensure_packaged
    archive=$(packaged_archive)
    [[ -s "$scratch/packaged/out/SHA256SUMS" ]] || fail 'SHA256SUMS missing'
    (cd "$scratch/packaged/out" && shasum -a 256 -c SHA256SUMS) || fail 'checksum verification failed'
    assert_eq "${archive##*/}" "$(cut -c67- "$scratch/packaged/out/SHA256SUMS")" 'SHA256SUMS entry'
}

test_packaged_app_verifies_after_extraction_with_unzip_and_ditto() {
    ensure_packaged
    archive=$(packaged_archive)
    mkdir -p "$scratch/packaged/unzip" "$scratch/packaged/ditto"
    unzip -q "$archive" -d "$scratch/packaged/unzip" || fail 'unzip failed'
    ditto -x -k "$archive" "$scratch/packaged/ditto" || fail 'ditto extraction failed'
    for extraction in unzip ditto; do
        if ! codesign --verify --deep --strict "$scratch/packaged/$extraction/Gboard.app" 2> "$scratch/packaged/$extraction.log"; then
            fail "extracted with $extraction: $(cat "$scratch/packaged/$extraction.log")"
        fi
    done
}

test_archive_name_carries_the_declared_version_and_build_architecture() {
    ensure_packaged
    version=$(sed -n 's/^ *MARKETING_VERSION: *"\(.*\)" *$/\1/p' "$project_dir/project.yml")
    [[ -n "$version" ]] || fail 'MARKETING_VERSION not found in project.yml'
    archive=$(packaged_archive)
    assert_eq "Gboard-v$version-macos-$(uname -m).zip" "${archive##*/}" 'archive name'
}

test_packaged_app_keeps_the_hardened_runtime_signature() {
    ensure_packaged
    mkdir -p "$scratch/packaged/signature"
    ditto -x -k "$(packaged_archive)" "$scratch/packaged/signature" || fail 'ditto extraction failed'
    app="$scratch/packaged/signature/Gboard.app"
    signature=$(codesign --display --verbose=4 "$app" 2>&1)
    executable=$(codesign --display --verbose=2 "$app/Contents/MacOS/Gboard" 2>&1)
    grep -Fx "Authority=$signer" <<< "$signature" >/dev/null || fail "not signed by $signer: $signature"
    grep -F 'flags=0x10000(runtime)' <<< "$executable" >/dev/null || fail "hardened runtime flag missing: $executable"
}

test_packaged_metadata_records_the_fixed_commit_and_build_parameters() {
    ensure_packaged
    metadata=$(packaged_metadata)
    assert_eq "$(packaged_archive | xargs basename)" "$(json_field "$metadata" archive)" 'metadata archive'
    assert_eq "$(shasum -a 256 "$(packaged_archive)" | cut -d' ' -f1)" "$(json_field "$metadata" sha256)" 'metadata checksum'
    assert_eq "$(git -C "$scratch/repo" rev-parse HEAD)" "$(json_field "$metadata" commit)" 'metadata commit'
    assert_eq "$(sed -n 's/^ *MARKETING_VERSION: *"\(.*\)" *$/\1/p' "$project_dir/project.yml")" "$(json_field "$metadata" version)" 'metadata version'
    assert_eq "$(sed -n 's/^ *CURRENT_PROJECT_VERSION: *"\(.*\)" *$/\1/p' "$project_dir/project.yml")" "$(json_field "$metadata" buildNumber)" 'metadata build number'
    assert_eq com.fefefefei.Gboard "$(json_field "$metadata" bundleIdentifier)" 'metadata bundle identifier'
    assert_eq Release "$(json_field "$metadata" configuration)" 'metadata configuration'
    assert_eq "$(uname -m)" "$(json_field "$metadata" architecture)" 'metadata architecture'
    assert_eq "$signer" "$(json_field "$metadata" signingIdentity)" 'metadata signing identity'
}

test_packaging_refuses_uncommitted_changes() {
    ensure_packaged
    echo scratch >> "$scratch/repo/README.md"
    status=0
    GBOARD_OUTPUT_DIR="$scratch/dirty/out" bash "$scratch/repo/scripts/package-release.sh" > "$scratch/dirty.out" 2> "$scratch/dirty.err" || status=$?
    git -C "$scratch/repo" checkout -q -- README.md
    [[ "$status" != 0 ]] || fail 'packaging succeeded with uncommitted changes'
    grep -q 'Uncommitted' "$scratch/dirty.err" || fail "stderr does not mention uncommitted changes: $(cat "$scratch/dirty.err")"
    grep -q 'README.md' "$scratch/dirty.err" || fail "stderr does not name the uncommitted file: $(cat "$scratch/dirty.err")"
    assert_eq '' "$(ls -A "$scratch/dirty/out" 2>/dev/null || true)" 'output directory contents'
}

test_packaging_refuses_a_tree_without_a_commit() {
    mkdir -p "$scratch/unversioned/scripts"
    cp "$scripts_dir/build-core.sh" "$scripts_dir/package-release.sh" "$scratch/unversioned/scripts/"
    status=0
    GBOARD_OUTPUT_DIR="$scratch/unversioned/out" bash "$scratch/unversioned/scripts/package-release.sh" > "$scratch/unversioned.out" 2> "$scratch/unversioned.err" || status=$?
    [[ "$status" != 0 ]] || fail 'packaging succeeded outside a Git commit'
    grep -q 'commit' "$scratch/unversioned.err" || fail "stderr does not mention the commit: $(cat "$scratch/unversioned.err")"
    assert_eq '' "$(ls -A "$scratch/unversioned/out" 2>/dev/null || true)" 'output directory contents'
}

test_packaging_leaves_the_installed_app_untouched() {
    ensure_packaged
    [[ -d "$installed_app" ]] || skip "$installed_app is not installed"
    if ! cmp -s "$scratch/packaged/installed-before" "$scratch/packaged/installed-after"; then
        fail "$(diff "$scratch/packaged/installed-before" "$scratch/packaged/installed-after" | head -n 20)"
    fi
}

test_packaging_creates_no_backup() {
    ensure_packaged
    assert_eq "$(cat "$scratch/packaged/backups-before")" "$(cat "$scratch/packaged/backups-after")" 'build/backups listing'
}

test_packaging_does_not_restart_the_running_app() {
    ensure_packaged
    [[ -s "$scratch/packaged/pids-before" ]] || skip 'Gboard is not running'
    assert_eq "$(cat "$scratch/packaged/pids-before")" "$(cat "$scratch/packaged/pids-after")" 'running Gboard process IDs'
}

test_failed_packaging_publishes_nothing() {
    ensure_failed_packaging
    [[ "$(cat "$scratch/failed-packaging/status")" != 0 ]] || fail 'packaging succeeded with an unknown signing identity'
    assert_eq '' "$(ls -A "$scratch/failed-packaging/out")" 'output directory contents'
}

test_failed_packaging_removes_its_build_directory() {
    ensure_failed_packaging
    assert_eq "$(cat "$scratch/failed-packaging/build-dirs-before")" "$(cat "$scratch/failed-packaging/build-dirs-after")" 'temporary build directories'
}

load_install_entry() {
    # 未包成函数的脚本被 source 会直接执行真实安装流程，包括退出与重开应用
    grep -q '^install_release()' "$scripts_dir/install-release.sh" || fail 'install-release.sh does not expose install_release()'
    source "$scripts_dir/install-release.sh"
}

seed_old_app() {
    mkdir -p "$install_dir/Gboard.app"
    echo old > "$install_dir/Gboard.app/marker"
}

candidate_archive() {
    local name
    ensure_packaged
    mkdir -p "$1/candidate"
    cp "$scratch/packaged/out/"* "$1/candidate/"
    name=$(packaged_archive | xargs basename)
    printf '%s\n' "$1/candidate/$name"
}

rewrite_metadata_checksum() {
    python3 - "${1%.zip}.json" <<'EOF'
import json
import sys
with open(sys.argv[1]) as stream:
    metadata = json.load(stream)
metadata['sha256'] = '0' * 64
with open(sys.argv[1], 'w') as stream:
    json.dump(metadata, stream, indent=2)
EOF
}

development_candidate() {
    local name
    name=$(packaged_archive | xargs basename)
    mkdir -p "$root/development/extract"
    ditto -x -k "$(packaged_archive)" "$root/development/extract"
    /usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier com.fefefefei.Gboard.dev' "$root/development/extract/Gboard.app/Contents/Info.plist"
    codesign --force --deep --options runtime --timestamp=none --sign "$signer" "$root/development/extract/Gboard.app"
    ditto -c -k --norsrc --keepParent "$root/development/extract/Gboard.app" "$root/development/$name"
    (cd "$root/development" && shasum -a 256 "$name" > SHA256SUMS)
    printf '%s\n' "$root/development/$name"
}

install_run() {
    scenario=$1
    root="$scratch/install-$scenario"
    if [[ -d "$root" ]]; then return; fi
    install_dir="$root/Applications"
    mkdir -p "$install_dir"
    fake_running=0
    tamper_on_quit=0
    expected_signer=''
    archive=$(candidate_archive "$root")
    case "$scenario" in
        fresh) ;;
        upgrade)
            seed_old_app
            fake_running=1
            ;;
        rollback)
            seed_old_app
            fake_running=1
            tamper_on_quit=1
            ;;
        tampered)
            seed_old_app
            printf 'x' | dd of="$archive" bs=1 seek=64 conv=notrunc 2>/dev/null
            ;;
        unlisted)
            seed_old_app
            printf '%s  %s\n' deadbeef other.zip > "${archive%/*}/SHA256SUMS"
            ;;
        metadata)
            seed_old_app
            rewrite_metadata_checksum "$archive"
            ;;
        unreadable)
            seed_old_app
            printf 'not json' > "${archive%.zip}.json"
            ;;
        wrongsigner)
            seed_old_app
            expected_signer=Gboard-No-Such-Identity
            ;;
        development)
            seed_old_app
            archive=$(development_candidate "$root")
            ;;
    esac
    backups_listing "$scratch/build/backups" > "$root/backups-before"
    (
        export GBOARD_INSTALL_DIR="$install_dir" GBOARD_BUILD_DIR="$scratch/build"
        if [[ -n "$expected_signer" ]]; then export GBOARD_SIGNING_IDENTITY="$expected_signer"; fi
        load_install_entry
        calls="$root/calls"
        : > "$calls"
        release_app_pids() {
            if [[ "$fake_running" == 1 ]]; then echo 999999; fi
        }
        quit_gboard_pids() {
            echo quit >> "$calls"
            if [[ "$tamper_on_quit" == 1 ]]; then
                echo tampered >> "$install_dir"/.gboard-install.*/Gboard.app/Contents/Resources/WebUI/index.html
            fi
        }
        open_installed_app() { echo "open $1" >> "$calls"; }
        install_release "$archive"
    ) > "$root/stdout" 2> "$root/stderr" &
    pid=$!
    # && || 与 if 条件会关闭其内部全部命令的 errexit，经 wait 取状态可保留子壳内的失败语义
    status=0
    wait "$pid" || status=$?
    echo "$status" > "$root/status"
    backups_listing "$scratch/build/backups" > "$root/backups-after"
}

new_backups() {
    comm -13 "$scratch/install-$1/backups-before" "$scratch/install-$1/backups-after"
}

assert_install_succeeded() {
    [[ "$(cat "$scratch/install-$1/status")" == 0 ]] || fail "install exited with status $(cat "$scratch/install-$1/status"): $(tail -n 15 "$scratch/install-$1/stderr")"
}

assert_install_directory_is_clean() {
    assert_eq '' "$(ls -A "$scratch/install-$1/Applications" | grep -v '^Gboard.app$' || true)" "leftovers in the $1 install directory"
}

assert_install_refused() {
    local root="$scratch/install-$1"
    [[ "$(cat "$root/status")" != 0 ]] || fail "install succeeded for $1"
    assert_eq old "$(cat "$root/Applications/Gboard.app/marker")" 'installed app'
    assert_install_directory_is_clean "$1"
    assert_eq '' "$(cat "$root/calls")" 'process interactions'
    assert_eq '' "$(new_backups "$1")" 'backups created'
    grep -q "$2" "$root/stderr" || fail "stderr lacks [$2]: $(tail -n 5 "$root/stderr")"
}

test_install_places_the_verified_candidate_in_the_install_directory() {
    install_run fresh
    assert_install_succeeded fresh
    app="$scratch/install-fresh/Applications/Gboard.app"
    codesign --verify --deep --strict "$app" || fail 'installed app does not verify'
    assert_eq com.fefefefei.Gboard "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" 'bundle identifier'
    assert_eq '' "$(new_backups fresh)" 'backups created for a first install'
    assert_install_directory_is_clean fresh
    assert_eq "open $app" "$(cat "$scratch/install-fresh/calls")" 'process interactions'
}

test_install_reports_the_version_and_commit_of_the_candidate() {
    install_run fresh
    assert_install_succeeded fresh
    grep -Eq "v$(json_field "$(packaged_metadata)" version), commit $(json_field "$(packaged_metadata)" commit)" "$scratch/install-fresh/stdout" || fail "stdout lacks version and commit: $(cat "$scratch/install-fresh/stdout")"
}

test_install_backs_up_and_replaces_the_running_app() {
    install_run upgrade
    assert_install_succeeded upgrade
    app="$scratch/install-upgrade/Applications/Gboard.app"
    backup="$scratch/build/backups/$(new_backups upgrade)"
    [[ -d "$backup" ]] || fail "no backup created: [$backup]"
    assert_eq old "$(cat "$backup/marker")" 'backup content'
    [[ ! -e "$app/marker" ]] || fail 'destination still holds the replaced app'
    codesign --verify --deep --strict "$app" || fail 'installed app does not verify'
    assert_eq "quit
open $app" "$(cat "$scratch/install-upgrade/calls")" 'process interactions'
}

test_install_restores_the_previous_app_when_the_installed_copy_fails_verification() {
    install_run rollback
    root="$scratch/install-rollback"
    [[ "$(cat "$root/status")" != 0 ]] || fail 'install succeeded although the installed copy failed verification'
    app="$root/Applications/Gboard.app"
    assert_eq old "$(cat "$app/marker")" 'restored app'
    [[ ! -e "$app/Contents" ]] || fail 'replaced app was not removed'
    assert_install_directory_is_clean rollback
    assert_eq "open $app" "$(grep '^open' "$root/calls" || true)" 'reopen after rollback'
}

test_install_refuses_an_archive_that_differs_from_its_checksum() {
    install_run tampered
    assert_install_refused tampered 'does not match'
}

test_install_refuses_an_archive_missing_from_the_checksum_file() {
    install_run unlisted
    assert_install_refused unlisted 'no entry'
}

test_install_refuses_metadata_that_describes_another_archive() {
    install_run metadata
    assert_install_refused metadata 'does not describe'
}

test_install_refuses_unreadable_build_metadata() {
    install_run unreadable
    assert_install_refused unreadable 'Cannot read the build metadata'
}

test_install_refuses_a_candidate_signed_by_another_identity() {
    install_run wrongsigner
    assert_install_refused wrongsigner 'is not signed by'
}

test_install_refuses_a_development_signed_candidate() {
    install_run development
    assert_install_refused development 'instead of'
}

compile_fake_gboard() {
    if [[ -x "$scratch/fake-gboard" ]]; then return; fi
    cc -o "$scratch/fake-gboard" "$scripts_dir/fake_gboard.c"
}

# 后台进程不能在命令替换里启动：它要么随替换返回而退出，要么占住输出管道让替换阻塞
start_fake_gboard() {
    local app="${1%%.app/*}.app"
    mkdir -p "$app/Contents" "$(dirname "$1")"
    printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string></dict></plist>\n' "$2" > "$app/Contents/Info.plist"
    cp "$scratch/fake-gboard" "$1"
    "$1" </dev/null >/dev/null 2>&1 &
    fake_pid=$!
}

isolate_gboard_processes() {
    gboard_pids() { printf '%s\n' "${test_gboard_pids[@]}"; }
    quit_gboard_pids() {
        local pid allowed found
        for pid in "$@"; do
            found=0
            for allowed in "${test_gboard_pids[@]}"; do
                if [[ "$pid" == "$allowed" ]]; then found=1; break; fi
            done
            if (( ! found )); then printf 'Refusing unknown test PID %s\n' "$pid" >&2; return 1; fi
        done
        echo "quit $*" >> "$calls"
        for pid in "$@"; do kill "$pid"; done
    }
}

test_install_candidates_exclude_external_processes() {
    compile_fake_gboard
    local root="$scratch/install-candidate-isolation" owned_pid external_pid actual
    start_fake_gboard "$root/owned/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard
    owned_pid=$fake_pid
    start_fake_gboard "$root/external/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard
    external_pid=$fake_pid
    trap "kill $owned_pid $external_pid 2>/dev/null || true; wait $owned_pid $external_pid 2>/dev/null || true" EXIT
    source "$scripts_dir/build-core.sh"
    test_gboard_pids=("$owned_pid")
    isolate_gboard_processes
    actual=$(gboard_pids_matching "$root/Applications/Gboard.app" com.fefefefei.Gboard)
    assert_eq "$owned_pid" "$actual" 'only test-owned release processes are candidates'
    kill -0 "$external_pid"
}

test_install_quit_rejects_unknown_pid_before_killing_any_process() {
    compile_fake_gboard
    local root="$scratch/install-quit-isolation" owned_pid external_pid calls="$scratch/install-quit-calls"
    start_fake_gboard "$root/owned/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard
    owned_pid=$fake_pid
    start_fake_gboard "$root/external/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard
    external_pid=$fake_pid
    trap "kill $owned_pid $external_pid 2>/dev/null || true; wait $owned_pid $external_pid 2>/dev/null || true" EXIT
    test_gboard_pids=("$owned_pid")
    isolate_gboard_processes
    if quit_gboard_pids "$owned_pid" "$external_pid"; then fail 'unknown PID was accepted'; fi
    kill -0 "$owned_pid"
    kill -0 "$external_pid"
    [[ ! -e "$calls" ]] || fail 'termination started before validating all PIDs'
}

test_install_only_quits_processes_of_the_release_identity() {
    ensure_packaged
    compile_fake_gboard
    root="$scratch/install-identities"
    install_dir="$root/Applications"
    mkdir -p "$install_dir"
    archive=$(candidate_archive "$root")
    start_fake_gboard "$root/Dev/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard.dev
    dev_pid=$fake_pid
    start_fake_gboard "$root/Test/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard.test
    test_pid=$fake_pid
    start_fake_gboard "$root/Elsewhere/Gboard.app/Contents/MacOS/Gboard" com.fefefefei.Gboard
    release_pid=$fake_pid
    calls="$root/calls"
    : > "$calls"
    (
        export GBOARD_INSTALL_DIR="$install_dir" GBOARD_BUILD_DIR="$scratch/build"
        load_install_entry
        test_gboard_pids=("$dev_pid" "$test_pid" "$release_pid")
        isolate_gboard_processes
        open_installed_app() { echo "open $1" >> "$calls"; }
        install_release "$archive"
    ) > "$root/stdout" 2> "$root/stderr"
    kill "$dev_pid" "$test_pid" 2>/dev/null || true
    wait "$dev_pid" "$test_pid" "$release_pid" 2>/dev/null || true
    assert_eq "quit $release_pid
open $install_dir/Gboard.app" "$(cat "$calls")" 'process interactions'
    assert_install_directory_is_clean identities
}

test_install_command_requires_an_archive() {
    root="$scratch/install-usage"
    mkdir -p "$root"
    status=0
    GBOARD_INSTALL_DIR="$root/Applications" GBOARD_BUILD_DIR="$scratch/build" bash "$scripts_dir/install-release.sh" > "$root/stdout" 2> "$root/stderr" || status=$?
    [[ "$status" != 0 ]] || fail 'install command succeeded without an archive'
    grep -q 'Usage: bash scripts/install-release.sh' "$root/stderr" || fail "stderr lacks usage: $(cat "$root/stderr")"
    assert_eq '' "$(ls -A "$root" | grep -v -e '^stdout$' -e '^stderr$' || true)" 'files touched without an archive'
}

test_install_command_stops_at_the_first_failed_step_when_run_as_a_command() {
    ensure_packaged
    root="$scratch/install-entry"
    install_dir="$root/Applications"
    seed_old_app
    status=0
    GBOARD_INSTALL_DIR="$install_dir" GBOARD_BUILD_DIR="$scratch/build" GBOARD_SIGNING_IDENTITY=Gboard-No-Such-Identity bash "$scripts_dir/install-release.sh" "$(packaged_archive)" > "$root/stdout" 2> "$root/stderr" || status=$?
    [[ "$status" != 0 ]] || fail 'install command succeeded with an unknown signing identity'
    assert_eq old "$(cat "$install_dir/Gboard.app/marker")" 'installed app'
    assert_install_directory_is_clean entry
}

for current in $(declare -F | awk '$3 ~ /^test_/ {print $3}'); do
    if [[ -n "$filter" && "$current" != *"$filter"* ]]; then continue; fi
    log="$scratch/$current.log"
    # 用例不能放在 if 或 && || 里，否则用例内部的 errexit 全部失效
    (set -Eeuo pipefail; "$current") > "$log" 2>&1
    status=$?
    if [[ -e "$scratch/$current.skipped" ]]; then
        skipped=$((skipped + 1))
        printf 'skip - %s (%s)\n' "$current" "$(cat "$scratch/$current.skipped")"
        rm -f "$scratch/$current.skipped"
    elif [[ "$status" == 0 ]]; then
        passed=$((passed + 1))
        printf 'ok - %s\n' "$current"
    else
        failed=$((failed + 1))
        printf 'not ok - %s\n' "$current"
        tail -n 15 "$log" >&2
    fi
done

if (( passed + failed + skipped == 0 )); then
    printf 'No build-script test matches: %s\n' "$filter" >&2
    rm -rf "$scratch"
    exit 1
fi

if (( failed )); then
    printf 'Kept %s\n' "$scratch"
else
    rm -rf "$scratch"
fi
printf '%d passed, %d failed, %d skipped\n' "$passed" "$failed" "$skipped"
(( failed == 0 ))
