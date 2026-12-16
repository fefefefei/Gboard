#!/usr/bin/env python3
"""Vite 离线产物隔离校验（打包自测）。

用法：
  python3 scripts/verify-vite-bundle.py DIR              # Release：仅生产 WebUI
  python3 scripts/verify-vite-bundle.py DIR --debug      # Debug：生产 WebUI + 原生调色盘
  python3 scripts/verify-vite-bundle.py --self-test

包内只允许出现白名单文件：生产入口、Vite 资源分片、随包复制的经典脚本；Debug 另加调色盘。
Vite 资源分片按名字主干设期望清单：Release 仅 `index-*`，Debug 另加 `palette-*`，
其余主干判失败（不依赖内容标记，未来新增分片即被拦截）。白名单之外的任何文件都判泄漏
（源码、sourcemap、清单、工作台、预览外壳、调试资源），不依赖逐个枚举泄漏形态。
两个变体都检查文本内容不含工作台、Dev Preview 壳层与浏览器预览面板标记；
Release 另查调色盘标记，Debug 要求调色盘齐全（原生调色盘仅 Debug 可用）。
"""
import argparse
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import unquote, urlsplit

PRODUCTION_CLASSIC = (
    'GboardBridge.js',
    'vendor/markdown-it-14.1.0.min.js',
    'vendor/markdown-it-LICENSE',
    'vendor/useanimations-calendar-LICENSE',
)
PALETTE_REQUIRED = ('dev/palette.html', 'dev/palette.js', 'dev/palette-values.js')
ASSET = re.compile(r'assets/[A-Za-z0-9_.-]+\.(js|css)$')
SOURCE_LEAK = re.compile(r'(^|/)(src|modules|styles|layers|node_modules)/|\.(jsx|tsx|ts|map|json|module\.css|sh|command|py|swift)$|(^|/)package(-lock)?\.json$|vite\.config')
DEV_RESOURCE = re.compile(r'(^|/)(dev/|.*(workbench|palette|preview|showcase).*)', re.IGNORECASE)
WORKBENCH_MARKERS = (
    'Gboard Component Workbench',
    'data-workbench',
    'data-wb-',
    'gboard-component-workbench',
)
PREVIEW_SHELL_MARKERS = (
    'installPreviewChrome',
    'Gboard State & Spring Telemetry',
    'proto-bar',
    'preview-chrome',
    'data-dev-preview',
    'Dev Preview 页面切换',
    'sourceMappingURL',
)
PALETTE_MARKERS = ('Gboard 调色盘', '__paletteEvent', 'palette-values')


class ResourceParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if not value:
                continue
            if key in {'src', 'href', 'poster'} and tag != 'a':
                self.refs.append(value)


def text_files(root: Path):
    for path in sorted(root.rglob('*')):
        if path.is_file() and path.suffix in {'.html', '.js', '.css'}:
            yield path


def asset_stem(rel: str) -> str:
    name = rel.rsplit('/', 1)[-1]
    return name.rsplit('.', 1)[0].split('-', 1)[0]


def check_layout(root: Path, debug: bool, failures: list[str]) -> None:
    allowed = {'index.html', *PRODUCTION_CLASSIC}
    if debug:
        # Debug 只放行调色盘的精确文件，dev/ 下其余任何文件都按泄漏处理。
        allowed |= set(PALETTE_REQUIRED)
    allowed_stems = ('index', 'palette') if debug else ('index',)
    for path in sorted(root.rglob('*')):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        if rel in allowed:
            continue
        if ASSET.match(rel):
            stem = asset_stem(rel)
            if stem not in allowed_stems:
                failures.append(
                    f'非期望的 Vite 分片主干 {stem!r}：{rel}（Release 仅 index-*，Debug 另加 palette-*）')
            continue
        if SOURCE_LEAK.search(rel):
            failures.append(f'源码泄漏：{rel}')
        elif DEV_RESOURCE.search(rel):
            failures.append(f'开发专用资源泄漏：{rel}')
        else:
            failures.append(f'白名单之外的文件：{rel}')


def check_markers(root: Path, debug: bool, failures: list[str]) -> None:
    markers = WORKBENCH_MARKERS + PREVIEW_SHELL_MARKERS
    if not debug:
        markers += PALETTE_MARKERS
    for path in text_files(root):
        content = path.read_text(errors='replace')
        rel = path.relative_to(root).as_posix()
        for marker in markers:
            if marker in content:
                failures.append(f'包内含开发专用标记 {marker!r}：{rel}')


def check_local_references(root: Path, failures: list[str]) -> None:
    for path in sorted(root.rglob('*.html')):
        parser = ResourceParser()
        parser.feed(path.read_text())
        rel = path.relative_to(root).as_posix()
        for reference in parser.refs:
            if reference.startswith(('data:', '#')):
                continue
            parsed = urlsplit(reference)
            if parsed.scheme or parsed.netloc:
                failures.append(f'External resource in {rel}: {reference}')
                continue
            raw = unquote(parsed.path)
            target = (root / raw.lstrip('/')).resolve() if raw.startswith('/') else (path.parent / raw).resolve()
            try:
                target_rel = target.relative_to(root.resolve()).as_posix()
            except ValueError:
                failures.append(f'Resource escapes bundle in {rel}: {reference}')
                continue
            if not target.is_file():
                failures.append(f'Missing bundle resource in {rel}: {reference}')
            if rel == 'index.html' and not target_rel.startswith('assets/') and target_rel not in PRODUCTION_CLASSIC:
                failures.append(f'Unexpected index resource (not Vite asset): {reference}')


def verify(root: Path, debug: bool = False, failures: list[str] | None = None) -> list[str]:
    failures = [] if failures is None else failures
    if not root.is_dir():
        failures.append(f'Missing WebUI bundle directory: {root}')
        return failures
    required = ['index.html', *PRODUCTION_CLASSIC, *(PALETTE_REQUIRED if debug else ())]
    for name in required:
        if not (root / name).is_file():
            failures.append(f'Missing required WebUI resource: {name}')
    html = (root / 'index.html').read_text() if (root / 'index.html').is_file() else ''
    if not re.search(r'<script[^>]+src="/assets/[^"]+\.js"', html):
        failures.append('index.html 缺少 Vite 模块入口脚本')
    if not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="/assets/[^"]+\.css"', html):
        failures.append('index.html 缺少 Vite 样式产物')
    check_layout(root, debug, failures)
    check_markers(root, debug, failures)
    check_local_references(root, failures)
    return failures


def self_test() -> bool:
    cases = []

    def write_tree(root: Path, debug: bool) -> None:
        (root / 'assets').mkdir(parents=True, exist_ok=True)
        (root / 'vendor').mkdir(parents=True, exist_ok=True)
        (root / 'index.html').write_text(
            '<link rel="stylesheet" href="/assets/index-abc.css">\n'
            '<script type="module" src="/assets/index-abc.js"></script>\n'
            '<script src="GboardBridge.js"></script><script src="vendor/markdown-it-14.1.0.min.js"></script>\n')
        (root / 'assets/index-abc.js').write_text('console.log("ok");\n')
        (root / 'assets/index-abc.css').write_text('body{}\n')
        for name in PRODUCTION_CLASSIC:
            (root / name).write_text('/* classic */\n')
        if debug:
            (root / 'dev').mkdir()
            (root / 'dev/palette.html').write_text('<title>Gboard 调色盘</title><script src="palette-values.js"></script>'
                                                   '<script src="palette.js"></script>\n')
            (root / 'dev/palette.js').write_text('window.__paletteEvent = () => {};\n')
            (root / 'dev/palette-values.js').write_text('window.__paletteValues = {};\n')

    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)

        def expect(label: str, debug: bool, mutate=None, want: str | None = None) -> None:
            root = base / f'case-{len(cases)}'
            root.mkdir()
            write_tree(root, debug)
            if mutate:
                mutate(root)
            failures = verify(root, debug=debug)
            passed = any(want in item for item in failures) if want else not failures
            cases.append((label, passed, 'PASS' if passed else f'{failures} (want {want!r})'))

        def put(rel: str, content: str):
            def apply(root: Path) -> None:
                target = root / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content)
            return apply

        def remove(rel: str):
            def apply(root: Path) -> None:
                (root / rel).unlink()
            return apply

        expect('release clean bundle passes', False)
        expect('release rejects workbench chunk', False,
               put('assets/workbench-abc.js', 'export const t = "Gboard Component Workbench";\n'), 'Gboard Component Workbench')
        expect('release rejects unknown asset stem', False,
               put('assets/custom-abc.js', 'export const a = 1;\n'), '非期望的 Vite 分片主干')
        expect('release rejects palette asset stem', False,
               put('assets/palette-abc.css', 'body{}\n'), '非期望的 Vite 分片主干')
        expect('release rejects raw JSX source', False,
               put('src/components/BaseButton.jsx', 'export const a = 1;\n'), '源码泄漏')
        expect('release rejects sourcemap', False, put('assets/index-abc.js.map', '{}\n'), '源码泄漏')
        expect('release rejects palette (Debug only)', False,
               put('dev/palette.html', '<title>Gboard 调色盘</title>\n'), '开发专用资源泄漏')
        expect('release rejects preview shell marker', False,
               put('assets/index-abc.js', 'const x = "installPreviewChrome";\n'), 'installPreviewChrome')
        expect('release rejects unknown extra file', False, put('notes.txt', 'x\n'), '白名单之外的文件')
        expect('debug bundle with palette passes', True)
        expect('debug accepts palette asset stem', True,
               put('assets/palette-abc.css', 'body{}\n'))
        expect('debug missing palette rejected', True, remove('dev/palette.html'), 'Missing required WebUI resource: dev/palette.html')
        expect('debug rejects palette name outside manifest', True,
               put('dev/palette-extra.js', 'window.x = 1;\n'), '开发专用资源泄漏')
        expect('debug rejects unknown asset stem', True,
               put('assets/workbench-abc.js', 'export const a = 1;\n'), '非期望的 Vite 分片主干')
        expect('debug rejects workbench marker', True,
               put('assets/index-abc.js', 'const x = "data-workbench";\n'), 'data-workbench')
        expect('debug rejects dev-preview source', True, put('src/dev-preview/registry.json', '[]\n'), '源码泄漏')
        expect('external resource rejected', False,
               put('index.html', '<script src="https://cdn.example.com/x.js"></script>\n'), 'External resource')

    ok = True
    for label, passed, detail in cases:
        print(('PASS' if passed else 'FAIL') + f' {label}' + ('' if passed else f': {detail}'))
        ok = ok and passed
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(description='Verify Vite WebUI offline bundle isolation.')
    parser.add_argument('bundle', nargs='?')
    parser.add_argument('--debug', action='store_true')
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    if args.self_test:
        return 0 if self_test() else 1
    if not args.bundle:
        parser.error('bundle directory is required')
    failures = verify(Path(args.bundle), debug=args.debug)
    if failures:
        for failure in failures:
            print(failure, file=sys.stderr)
        return 1
    mode = 'Debug' if args.debug else 'Release'
    print(f'Vite WebUI bundle ({mode}) isolation checks: PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
