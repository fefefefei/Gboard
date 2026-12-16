"""WebUI 资源清单与打包（spec #88/#96）。

生产/开发资源分离：`WebUI/dev/` 下的展示环境与调试资源只进 Debug 构建与浏览器预览，
正式发行包（webui-resources.txt）不得包含；清单与源码树自动比对，不手工维护第二份清单。

用法：
  python3 scripts/webui_resources.py DIR                # 按 webui-resources.txt 打包发行资源
  python3 scripts/webui_resources.py DIR --include-dev  # Debug 构建：发行资源 + dev/ 展示资源
  python3 scripts/webui_resources.py --self-test        # 运行清单分离契约自测
"""
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
WEBUI = ROOT / 'WebUI'
MANIFEST = ROOT / 'scripts' / 'webui-resources.txt'
DEV_PREFIX = 'dev/'
# Vite + React 源目录由 Vite 编译进离线产物，不属于旧零构建资源清单；src/ 下源码、
# CSS Modules 与 JSX 不得混入旧发行包，旧打包面只继续比对既有零散源码。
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


def package(destination, webui=WEBUI, manifest=MANIFEST, include_dev=False):
    paths = resources(webui, manifest)
    if include_dev:
        paths = sorted(set(paths) | set(dev_files(webui)))
    if destination.exists():
        shutil.rmtree(destination)
    for name in paths:
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(webui / name, target)


def self_test() -> bool:
    """清单分离契约：dev 资源不进发行清单、必须收录生产资源、打包行为随 include_dev 切换。"""
    cases: list[tuple[str, bool, str]] = []

    def write_tree(root: Path) -> Path:
        webui = root / 'WebUI'
        for name in ('index.html', 'modules/app.js', 'styles/app.css', 'dev/showcase.html', 'dev/showcase.js'):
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
        release_names = ['index.html', 'modules/app.js', 'styles/app.css', 'vendor/lib-LICENSE']
        manifest = manifest_file(root, release_names)

        label = 'release manifest excludes dev resources'
        try:
            paths = resources(webui, manifest)
            cases.append((label, paths == release_names, f'got {paths}'))
        except ValueError as error:
            cases.append((label, False, str(error)))

        label = 'release manifest still requires production files'
        incomplete = manifest_file(root, ['index.html'])
        try:
            resources(webui, incomplete)
            cases.append((label, False, 'missing module/app.js was accepted'))
        except ValueError as error:
            cases.append((label, 'modules/app.js' in str(error), str(error)))

        label = 'release manifest rejects dev entries'
        leaked = manifest_file(root, release_names + ['dev/showcase.html'])
        try:
            resources(webui, leaked)
            cases.append((label, False, 'dev/showcase.html was accepted'))
        except ValueError as error:
            cases.append((label, 'Dev-only' in str(error), str(error)))

        label = 'package omits dev resources for release'
        target = root / 'bundle-release'
        package(target, webui=webui, manifest=manifest)
        packaged = {p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}
        cases.append((label, packaged == set(release_names), f'got {sorted(packaged)}'))

        label = 'package copies dev resources only with include-dev'
        target = root / 'bundle-debug'
        package(target, webui=webui, manifest=manifest, include_dev=True)
        packaged = {p.relative_to(target).as_posix() for p in target.rglob('*') if p.is_file()}
        expected_debug = set(release_names) | {'dev/showcase.html', 'dev/showcase.js'}
        cases.append((label, packaged == expected_debug, f'got {sorted(packaged)}'))

    ok_all = True
    for label, ok, detail in cases:
        status = 'ok' if ok else 'FAIL'
        print(f'self-test {status}: {label}' + ('' if ok else f' -> {detail}'))
        ok_all = ok_all and ok
    return ok_all


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        raise SystemExit(0 if self_test() else 1)
    destination = Path(next(arg for arg in sys.argv[1:] if not arg.startswith('--')))
    package(destination, include_dev='--include-dev' in sys.argv)
