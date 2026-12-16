#!/bin/bash
set -Eeuo pipefail

# Dev Preview（开发预览）根目录统一命令行入口：默认打开 Web Preview（/），
# 可从页面切换控件或 /workbench 直达路由进入 Component Workbench。
project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_dir"

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
    printf 'Usage: bash scripts/dev-preview.sh [--port N] [--host ADDR]\n'
    printf '  Starts the Vite Dev Preview; / is Web Preview, /workbench is Component Workbench.\n'
    exit 0
fi

if ! command -v node >/dev/null 2>&1; then
    printf 'Missing node. Install Node.js 20.19+ first (brew install node).\n' >&2
    exit 1
fi
# 首次启动按锁文件自举 Vite 依赖，根目录入口对维护者与 Agent 都是一步到位。
source "$project_dir/scripts/build-core.sh"
ensure_webui_deps

port=5173
host=127.0.0.1
while (( $# )); do
    case "$1" in
        --port) port="${2:-}"; shift 2 ;;
        --host) host="${2:-}"; shift 2 ;;
        *) printf 'Unknown argument: %s\n' "$1" >&2; exit 1 ;;
    esac
done

exec node_modules/.bin/vite --host "$host" --port "$port" --strictPort
