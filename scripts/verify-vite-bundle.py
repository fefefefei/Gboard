#!/usr/bin/env python3
"""Vite 离线产物隔离校验（GBOARD_WEBUI_SOURCE=vite）。

用法：
  python3 scripts/verify-vite-bundle.py DIR              # Release：生产产物 + 零开发资源泄漏
  python3 scripts/verify-vite-bundle.py DIR --debug      # Debug：含调色盘与 Component Workbench
  python3 scripts/verify-vite-bundle.py --self-test

Release 断言：入口与本地资源引用全部存在于包内，且不包含 dev/ 目录、Component Workbench、
Debug 调色盘或浏览器预览面板（preview-chrome）代码与标记。Debug 断言必需资源齐全。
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
DEBUG_ONLY = (
    'dev/workbench.html',
    'dev/palette.html',
    'dev/palette.js',
    'dev/palette-values.js',
)
FORBIDDEN_RELEASE_PATH = re.compile(r'(^|/)(dev/|.*(workbench|palette|preview-chrome).*)', re.IGNORECASE)
FORBIDDEN_RELEASE_MARKERS = (
    'Gboard Component Workbench',
    'data-workbench',
    'installPreviewChrome',
    'Gboard State & Spring Telemetry',
    'proto-bar',
    'preview-chrome',
    'Gboard 调色盘',
    'data-dev-preview-switch',
)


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
    required = ['index.html', *PRODUCTION_CLASSIC]
    if debug:
        required.extend(DEBUG_ONLY)
    for name in required:
        if not (root / name).is_file():
            failures.append(f'Missing required WebUI resource: {name}')
    html = (root / 'index.html').read_text() if (root / 'index.html').is_file() else ''
    if not re.search(r'<script[^>]+src="/assets/[^"]+\.js"', html):
        failures.append('index.html 缺少 Vite 模块入口脚本')
    if not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="/assets/[^"]+\.css"', html):
        failures.append('index.html 缺少 Vite 样式产物')
    if not debug:
        for path in sorted(root.rglob('*')):
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if FORBIDDEN_RELEASE_PATH.search(rel):
                failures.append(f'Release 包含开发专用资源路径：{rel}')
        for path in text_files(root):
            content = path.read_text(errors='replace')
            rel = path.relative_to(root).as_posix()
            for marker in FORBIDDEN_RELEASE_MARKERS:
                if marker in content:
                    failures.append(f'Release 包含开发专用标记 {marker!r}：{rel}')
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
            for name in DEBUG_ONLY:
                (root / 'dev' / Path(name).name).write_text('<html></html>\n')

    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        release = base / 'release'
        release.mkdir()
        write_tree(release, False)
        cases.append(('release clean bundle passes', verify(release) == [], verify(release)))

        leak = base / 'leak'
        leak.mkdir()
        write_tree(leak, False)
        (leak / 'dev').mkdir()
        (leak / 'dev/workbench.html').write_text('<html></html>\n')
        failures = verify(leak)
        cases.append(('release rejects dev/workbench.html', any('开发专用资源路径' in item for item in failures), failures))

        marker = base / 'marker'
        marker.mkdir()
        write_tree(marker, False)
        (marker / 'assets/index-abc.js').write_text('const x = "installPreviewChrome";\n')
        failures = verify(marker)
        cases.append(('release rejects preview-chrome marker', any('installPreviewChrome' in item for item in failures), failures))

        debug = base / 'debug'
        debug.mkdir()
        write_tree(debug, True)
        cases.append(('debug bundle with workbench palette passes', verify(debug, debug=True) == [], verify(debug, debug=True)))

        external = base / 'external'
        external.mkdir()
        write_tree(external, False)
        (external / 'index.html').write_text('<script src="https://cdn.example.com/x.js"></script>\n')
        failures = verify(external)
        cases.append(('external resource rejected', any('External resource' in item for item in failures), failures))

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
