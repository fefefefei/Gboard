#!/bin/bash
set -Eeuo pipefail

# Vite 离线产物打包：Xcode postBuildScript（Debug/Release）、开发版资源刷新与发布打包的唯一 WebUI 来源。
# configuration=Debug 在生产入口之外多出原生调色盘；Release 仅含生产 WebUI。
# 打包后立即自检隔离：预览外壳、工作台、源码与调试资源一旦泄漏即失败。
project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
destination="${1:?Usage: package-webui-vite.sh DESTINATION [Debug|Release]}"
configuration="${2:?Usage: package-webui-vite.sh DESTINATION [Debug|Release]}"
source "$(dirname "${BASH_SOURCE[0]}")/build-core.sh"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

cd "$project_dir"
ensure_webui_deps
case "$configuration" in
    Debug)
        node_modules/.bin/vite build --mode debug
        source_dir="$project_dir/build/webui-vite/debug"
        check=(--debug)
        ;;
    Release)
        node_modules/.bin/vite build --mode release
        source_dir="$project_dir/build/webui-vite/release"
        check=()
        ;;
    *)
        printf 'Unsupported configuration: %s\n' "$configuration" >&2
        exit 1
        ;;
esac

rm -rf "$destination"
mkdir -p "$destination"
cp -R "$source_dir/." "$destination/"
python3 "$project_dir/scripts/verify-vite-bundle.py" "$destination" ${check[@]+"${check[@]}"}
printf 'Packaged Vite WebUI (%s) to %s\n' "$configuration" "$destination"
