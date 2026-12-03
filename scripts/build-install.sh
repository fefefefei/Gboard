#!/bin/bash
set -Eeuo pipefail

project_dir="$(cd "$(dirname "$0")/.." && pwd)"
install_dir="${GBOARD_INSTALL_DIR:-/Applications}"
destination="$install_dir/Gboard.app"
signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"
build_root="$project_dir/build"
backup=""
staging=""
installation_started=0
was_running=0

rollback() {
    status=$?
    trap - ERR
    if [[ "$installation_started" == 1 ]]; then
        rm -rf "$destination"
        if [[ -n "$backup" ]]; then
            /usr/bin/ditto "$backup" "$destination"
            printf 'Restored %s\n' "$backup" >&2
            if [[ "$was_running" == 1 ]]; then /usr/bin/open "$destination"; fi
        fi
    fi
    if [[ -n "$staging" ]]; then rm -rf "$staging"; fi
    exit "$status"
}
trap rollback ERR

verify_bundle() {
    candidate="$1"
    actual_identifier=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$candidate/Contents/Info.plist")
    [[ "$actual_identifier" == com.fefefefei.Gboard ]]
    /usr/bin/codesign --verify --deep --strict --verbose=2 "$candidate"
    /usr/bin/codesign --display --verbose=4 "$candidate" 2>&1 | /usr/bin/grep -Fx "Authority=$signing_identity" >/dev/null
    [[ -s "$candidate/Contents/Resources/WebUI/index.html" ]]
    [[ -s "$candidate/Contents/Resources/WebUI/vendor/markdown-it-14.1.0.min.js" ]]
}

mkdir -p "$build_root/backups"
if [[ -e "$destination" ]]; then
    backup="$build_root/backups/Gboard-$(date -u +%Y%m%dT%H%M%SZ)-$$.app"
    /usr/bin/ditto "$destination" "$backup"
    printf 'Backup: %s\n' "$backup"
fi

command -v xcodegen >/dev/null
cd "$project_dir"
xcodegen generate --spec project.yml
/usr/bin/xcodebuild -project Gboard.xcodeproj -scheme Gboard -configuration Release -derivedDataPath "$build_root/DerivedData" CODE_SIGNING_ALLOWED=NO build
built_app="$build_root/DerivedData/Build/Products/Release/Gboard.app"
/usr/bin/codesign --force --deep --options runtime --timestamp=none --sign "$signing_identity" "$built_app"
verify_bundle "$built_app"

staging=$(mktemp -d "$install_dir/.gboard-install.XXXXXX")
/usr/bin/ditto "$built_app" "$staging/Gboard.app"
verify_bundle "$staging/Gboard.app"
if /usr/bin/pgrep -x Gboard >/dev/null; then
    was_running=1
    /usr/bin/osascript -e 'tell application id "com.fefefefei.Gboard" to quit'
fi
installation_started=1
rm -rf "$destination"
mv "$staging/Gboard.app" "$destination"
verify_bundle "$destination"
rm -rf "$staging"
staging=""
installation_started=0
trap - ERR
/usr/bin/open "$destination"
printf 'Installed %s\n' "$destination"
