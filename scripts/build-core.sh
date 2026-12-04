project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"

build_signed_app() {
    local build_root="$1"
    command -v xcodegen >/dev/null
    xcodegen generate --spec "$project_dir/project.yml"
    /usr/bin/xcodebuild -project "$project_dir/Gboard.xcodeproj" -scheme Gboard -configuration Release -derivedDataPath "$build_root/DerivedData" CODE_SIGNING_ALLOWED=NO build
    built_app="$build_root/DerivedData/Build/Products/Release/Gboard.app"
    /usr/bin/codesign --force --deep --options runtime --timestamp=none --sign "$signing_identity" "$built_app"
    verify_bundle "$built_app"
}

verify_bundle() {
    candidate="$1"
    actual_identifier=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$candidate/Contents/Info.plist")
    [[ "$actual_identifier" == com.fefefefei.Gboard ]]
    /usr/bin/codesign --verify --deep --strict --verbose=2 "$candidate"
    /usr/bin/codesign --display --verbose=4 "$candidate" 2>&1 | /usr/bin/grep -Fx "Authority=$signing_identity" >/dev/null
    python3 "$project_dir/scripts/verify-source.py" "$candidate/Contents/Resources/WebUI"
}
