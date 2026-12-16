"""WebUI 零构建源码清单（供 verify-source.py 的静态检查使用）。

打包一律走 Vite 离线产物（scripts/package-webui-vite.sh），本模块不再负责打包。
清单与源码树自动比对，不手工维护第二份清单：`WebUI/dev/` 下的调试资源与 `WebUI/src/` 下的
Vite + React 源目录都不属于旧零构建源码面，只继续比对既有零散源码的语法、依赖与引用。

用法：
  python3 scripts/webui_resources.py --self-test        # 运行清单分离契约自测
"""
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WEBUI = ROOT / 'WebUI'
MANIFEST = ROOT / 'scripts' / 'webui-resources.txt'
DEV_PREFIX = 'dev/'
# Vite + React 源目录由 Vite 编译进离线产物，不属于旧零构建源码清单。
VITE_SOURCE_PREFIX = 'src/'


def resource_suffixes():
    return {'.html', '.js', '.css'}


def tree_files(webui):
    files = set()
    for path in webui.rglob('*'):
        if not path.is_file():
            continue
        name = path.relative_to(webui).as_posix()
        if name.startswith(VITE_SOURCE_PREFIX):
            continue
        if path.suffix in resource_suffixes() or path.name.endswith('-LICENSE'):
            files.add(name)
    return files


def dev_files(webui=WEBUI):
    return sorted(name for name in tree_files(webui) if name.startswith(DEV_PREFIX))


def read_manifest(manifest=MANIFEST):
    paths = manifest.read_text().splitlines()
    if len(paths) != len(set(paths)):
        raise ValueError('Duplicate WebUI resources')
    return paths


def resources(webui=WEBUI, manifest=MANIFEST):
    paths = read_manifest(manifest)
    leaked = sorted(name for name in paths if name.startswith(DEV_PREFIX))
    if leaked:
        raise ValueError(f'Dev-only resources must stay out of the release manifest: {leaked}')
    for name in paths:
        path = webui / name
        if not path.is_file() or not path.resolve().is_relative_to(webui.resolve()):
            raise ValueError(f'Missing or invalid WebUI resource: {name}')
    expected = {name for name in tree_files(webui) if not name.startswith(DEV_PREFIX)}
    if set(paths) != expected:
        raise ValueError(f'WebUI manifest differs from source: {set(paths) ^ expected}')
    return paths


def self_test() -> bool:
    """清单分离契约：dev 资源不进清单、清单必须收录全部生产源码。"""
    cases: list[tuple[str, bool, str]] = []

    def write_tree(root: Path) -> Path:
        webui = root / 'WebUI'
        for name in ('index.html', 'modules/app.js', 'styles/app.css', 'dev/panel.html', 'dev/panel.js', 'src/components/Button.jsx'):
            path = webui / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f'/* {name} */\n')
        (webui / 'vendor' / 'lib-LICENSE').parent.mkdir(parents=True, exist_ok=True)
        (webui / 'vendor' / 'lib-LICENSE').write_text('license\n')
        return webui

    def manifest_file(root: Path, names: list[str]) -> Path:
        path = root / f"manifest-{len(list(root.glob('manifest-*.txt')))}.txt"
        path.write_text('\n'.join(names) + '\n')
        return path

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        webui = write_tree(root)
        source_names = ['index.html', 'modules/app.js', 'styles/app.css', 'vendor/lib-LICENSE']

        label = 'manifest excludes dev resources and Vite source'
        try:
            paths = resources(webui, manifest_file(root, source_names))
            cases.append((label, paths == source_names, f'got {paths}'))
        except ValueError as error:
            cases.append((label, False, str(error)))

        label = 'manifest still requires production files'
        try:
            resources(webui, manifest_file(root, ['index.html']))
            cases.append((label, False, 'missing module/app.js was accepted'))
        except ValueError as error:
            cases.append((label, 'modules/app.js' in str(error), str(error)))

        label = 'manifest rejects dev entries'
        try:
            resources(webui, manifest_file(root, source_names + ['dev/panel.html']))
            cases.append((label, False, 'dev/panel.html was accepted'))
        except ValueError as error:
            cases.append((label, 'Dev-only' in str(error), str(error)))

    ok_all = True
    for label, ok, detail in cases:
        status = 'ok' if ok else 'FAIL'
        print(f'self-test {status}: {label}' + ('' if ok else f' -> {detail}'))
        ok_all = ok_all and ok
    return ok_all


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        raise SystemExit(0 if self_test() else 1)
    raise SystemExit('webui_resources.py only supports --self-test; packaging is owned by scripts/package-webui-vite.sh')
