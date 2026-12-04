#!/bin/bash
set -uo pipefail

scripts_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project_dir="$(cd "$scripts_dir/.." && pwd)"
installed_app=/Applications/Gboard.app
filter="${1:-}"
temp_root="${TMPDIR:-/tmp}"
temp_root="${temp_root%/}"
scratch=$(mktemp -d "$temp_root/gboard-build-scripts-test.XXXXXX")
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

ensure_packaged() {
    if [[ -d "$scratch/packaged" ]]; then return; fi
    mkdir -p "$scratch/packaged/out"
    installed_app_fingerprint > "$scratch/packaged/installed-before"
    backups_listing "$project_dir/build/backups" > "$scratch/packaged/backups-before"
    running_gboard_pids > "$scratch/packaged/pids-before"
    if ! GBOARD_OUTPUT_DIR="$scratch/packaged/out" bash "$scripts_dir/package-release.sh" > "$scratch/packaged/stdout" 2> "$scratch/packaged/stderr"; then
        fail "packaging failed: $(tail -n 15 "$scratch/packaged/stderr")"
    fi
    installed_app_fingerprint > "$scratch/packaged/installed-after"
    backups_listing "$project_dir/build/backups" > "$scratch/packaged/backups-after"
    running_gboard_pids > "$scratch/packaged/pids-after"
}

packaged_archive() {
    ls "$scratch"/packaged/out/Gboard-v*-macos-*.zip
}

ensure_failed_packaging() {
    if [[ -d "$scratch/failed-packaging" ]]; then return; fi
    mkdir -p "$scratch/failed-packaging/out"
    package_build_directories > "$scratch/failed-packaging/build-dirs-before"
    status=0
    GBOARD_SIGNING_IDENTITY=Gboard-No-Such-Identity GBOARD_OUTPUT_DIR="$scratch/failed-packaging/out" bash "$scripts_dir/package-release.sh" > "$scratch/failed-packaging/stdout" 2> "$scratch/failed-packaging/stderr" || status=$?
    echo "$status" > "$scratch/failed-packaging/status"
    package_build_directories > "$scratch/failed-packaging/build-dirs-after"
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
    grep -Fx 'Authority=Gboard' <<< "$signature" >/dev/null || fail "not signed by Gboard: $signature"
    grep -F 'flags=0x10000(runtime)' <<< "$executable" >/dev/null || fail "hardened runtime flag missing: $executable"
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
    grep -q '^install_app()' "$scripts_dir/build-install.sh" || fail 'build-install.sh does not expose install_app()'
    source "$scripts_dir/build-install.sh"
}

seed_old_app() {
    mkdir -p "$install_dir/Gboard.app"
    echo old > "$install_dir/Gboard.app/marker"
}

install_run() {
    scenario=$1
    root="$scratch/install-$scenario"
    if [[ -d "$root" ]]; then return; fi
    install_dir="$root/Applications"
    mkdir -p "$install_dir"
    fake_running=0
    tamper_on_quit=0
    unknown_signing_identity=0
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
        failed)
            seed_old_app
            fake_running=1
            unknown_signing_identity=1
            ;;
    esac
    backups_listing "$scratch/build/backups" > "$root/backups-before"
    (
        export GBOARD_INSTALL_DIR="$install_dir" GBOARD_BUILD_DIR="$scratch/build"
        if [[ "$unknown_signing_identity" == 1 ]]; then export GBOARD_SIGNING_IDENTITY=Gboard-No-Such-Identity; fi
        load_install_entry
        calls="$root/calls"
        : > "$calls"
        gboard_is_running() { [[ "$fake_running" == 1 ]]; }
        quit_gboard() {
            echo quit >> "$calls"
            if [[ "$tamper_on_quit" == 1 ]]; then
                echo tampered >> "$install_dir"/.gboard-install.*/Gboard.app/Contents/Resources/WebUI/index.html
            fi
        }
        open_installed_app() { echo "open $1" >> "$calls"; }
        install_app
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

test_install_places_a_verified_app_in_the_install_directory() {
    install_run fresh
    assert_install_succeeded fresh
    app="$scratch/install-fresh/Applications/Gboard.app"
    codesign --verify --deep --strict "$app" || fail 'installed app does not verify'
    assert_eq com.fefefefei.Gboard "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" 'bundle identifier'
}

test_install_reopens_the_installed_app() {
    install_run fresh
    assert_install_succeeded fresh
    assert_install_directory_is_clean fresh
    assert_eq '' "$(new_backups fresh)" 'backups created for a first install'
    assert_eq "open $scratch/install-fresh/Applications/Gboard.app" "$(cat "$scratch/install-fresh/calls")" 'process interactions'
}

test_install_backs_up_the_replaced_app() {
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

test_failed_build_leaves_the_installed_app_untouched() {
    install_run failed
    root="$scratch/install-failed"
    [[ "$(cat "$root/status")" != 0 ]] || fail 'install succeeded with an unknown signing identity'
    app="$root/Applications/Gboard.app"
    assert_eq old "$(cat "$app/marker")" 'installed app'
    assert_install_directory_is_clean failed
    assert_eq '' "$(cat "$root/calls")" 'process interactions'
}

test_install_entry_stops_at_the_first_failed_step_when_run_as_a_command() {
    root="$scratch/install-entry"
    install_dir="$root/Applications"
    seed_old_app
    status=0
    GBOARD_INSTALL_DIR="$install_dir" GBOARD_BUILD_DIR="$scratch/build" GBOARD_SIGNING_IDENTITY=Gboard-No-Such-Identity bash "$scripts_dir/build-install.sh" > "$root/stdout" 2> "$root/stderr" || status=$?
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

if (( failed )); then
    printf 'Kept %s\n' "$scratch"
else
    rm -rf "$scratch"
fi
printf '%d passed, %d failed, %d skipped\n' "$passed" "$failed" "$skipped"
(( failed == 0 ))
