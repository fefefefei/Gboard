#!/bin/bash
set -Eeuo pipefail

# 可选 Vite 离线产物打包：GBOARD_WEBUI_SOURCE=vite 时由 Xcode postBuildScript 调用。
# configuration=Debug 包含 Debug 调色盘与 Component Workbench；Release 仅生产 WebUI。
project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
destination="${1:?Usage: package-webui-vite.sh DESTINATION [Debug|Release]}"
configuration="${2:-Release}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

cd "$project_dir"
if [[ ! -x node_modules/.bin/vite ]]; then
    printf 'Missing Vite dependencies. Run npm install in %s first.\n' "$project_dir" >&2
    exit 1
fi

if [[ "$configuration" == "Debug" ]]; then
    node_modules/.bin/vite build --mode debug
    source_dir="$project_dir/build/webui-vite/debug"
else
    node_modules/.bin/vite build --mode release
    source_dir="$project_dir/build/webui-vite/release"
fi

rm -rf "$destination"
mkdir -p "$destination"
cp -R "$source_dir/." "$destination/"
printf 'Packaged Vite WebUI (%s) to %s\n' "$configuration" "$destination"
