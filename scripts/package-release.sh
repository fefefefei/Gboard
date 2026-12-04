#!/bin/bash
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"

output_dir="${GBOARD_OUTPUT_DIR:-$project_dir/build/release}"
mkdir -p "$output_dir"
temp_root="${TMPDIR:-/tmp}"
temp_root="${temp_root%/}"
build_root=$(mktemp -d "$temp_root/gboard-package.XXXXXX")
trap 'rm -rf "$build_root"' EXIT
build_signed_app "$build_root"

version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$built_app/Contents/Info.plist")
arch=$(/usr/bin/lipo -archs "$built_app/Contents/MacOS/Gboard")
archive="Gboard-v$version-macos-$arch.zip"
/usr/bin/ditto -c -k --norsrc --keepParent "$built_app" "$output_dir/$archive"
(cd "$output_dir" && /usr/bin/shasum -a 256 "$archive" > SHA256SUMS)
printf 'Packaged %s\n' "$output_dir/$archive"
