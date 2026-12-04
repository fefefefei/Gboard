#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app="$PWD/build/GlassPrototype.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
ditto WebUI "$app/Contents/Resources/WebUI"
python3 Sources/GboardApp/Prototype/prepare.py "$app/Contents/Resources/WebUI/index.html"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>GlassPrototype</string>
<key>CFBundleIdentifier</key><string>com.fefefefei.Gboard.GlassPrototype</string>
<key>CFBundleName</key><string>GlassPrototype</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
prototype_arch="$(uname -m)"
xcrun swiftc -swift-version 5 -target "${prototype_arch}-apple-macos15.0" Sources/GboardApp/Prototype/main.swift -o "$app/Contents/MacOS/GlassPrototype" -framework AppKit -framework SwiftUI -framework WebKit
if [ "${1:-}" != "--build-only" ]; then
  exec "$app/Contents/MacOS/GlassPrototype"
fi
