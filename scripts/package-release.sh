#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

source_commit() {
    local status
    if ! status=$(git -C "$project_dir" status --porcelain --untracked-files=normal 2>&1); then
        printf 'Cannot read the source commit of %s:\n%s\n' "$project_dir" "$status" >&2
        return 1
    fi
    if [[ -n "$status" ]]; then
        printf 'Uncommitted changes would leave the package without a fixed commit. Commit or stash them first:\n%s\n' "$status" >&2
        return 1
    fi
    git -C "$project_dir" rev-parse HEAD
}

write_metadata() {
    python3 - "$@" <<'EOF'
import json
import sys

archive, sha256, version, build_number, commit, identity, architecture, deployment_target, signer, xcode, built_at = sys.argv[2:]
metadata = {
    'archive': archive,
    'sha256': sha256,
    'version': version,
    'buildNumber': build_number,
    'commit': commit,
    'bundleIdentifier': identity,
    'configuration': 'Release',
    'architecture': architecture,
    'deploymentTarget': deployment_target,
    'signingIdentity': signer,
    'xcode': xcode,
    'builtAt': built_at,
}
with open(sys.argv[1], 'w') as stream:
    stream.write(json.dumps(metadata, indent=2) + '\n')
EOF
}

package_release() {
    local output_dir archive sha256 version build_number commit architecture
    commit=$(source_commit)
    output_dir="${GBOARD_OUTPUT_DIR:-$build_root/release}"
    mkdir -p "$output_dir"
    temp_root="${TMPDIR:-/tmp}"
    temp_root="${temp_root%/}"
    # EXIT 陷阱在函数返回后运行，package_root 不能是局部变量
    package_root=$(mktemp -d "$temp_root/gboard-package.XXXXXX")
    trap 'rm -rf "$package_root"' EXIT
    build_signed_app "$package_root"
    version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$built_app/Contents/Info.plist")
    build_number=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$built_app/Contents/Info.plist")
    if [[ -n "${GBOARD_RELEASE_VERSION:-}" && "$version" != "$GBOARD_RELEASE_VERSION" ]]; then
        printf 'Built app version %s does not match requested %s\n' "$version" "$GBOARD_RELEASE_VERSION" >&2
        return 1
    fi
    if [[ -n "${GBOARD_RELEASE_BUILD_NUMBER:-}" && "$build_number" != "$GBOARD_RELEASE_BUILD_NUMBER" ]]; then
        printf 'Built app build number %s does not match requested %s\n' "$build_number" "$GBOARD_RELEASE_BUILD_NUMBER" >&2
        return 1
    fi
    architecture=$(/usr/bin/lipo -archs "$built_app/Contents/MacOS/Gboard")
    archive="Gboard-v$version-macos-$architecture.zip"
    /usr/bin/ditto -c -k --norsrc --keepParent "$built_app" "$output_dir/$archive"
    sha256=$(/usr/bin/shasum -a 256 "$output_dir/$archive" | /usr/bin/cut -d' ' -f1)
    printf '%s  %s\n' "$sha256" "$archive" > "$output_dir/SHA256SUMS"
    write_metadata "$output_dir/${archive%.zip}.json" "$archive" "$sha256" "$version" "$build_number" "$commit" \
        "$release_identity" "$architecture" "$(deployment_target)" "$signing_identity" "$(xcode_version)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    python3 "$project_dir/scripts/release_state.py" record-package \
        --output-dir "$output_dir" \
        --commit "$commit" \
        --version "$version" \
        --build-number "$build_number" \
        --archive "$archive" \
        --sha256 "$sha256"
    printf 'Packaged %s\n' "$output_dir/$archive"
}

deployment_target() {
    sed -n 's/^ *MACOSX_DEPLOYMENT_TARGET: *"\(.*\)" *$/\1/p' "$project_dir/project.yml"
}

xcode_version() {
    /usr/bin/xcodebuild -version | head -n 1
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then package_release "$@"; fi
