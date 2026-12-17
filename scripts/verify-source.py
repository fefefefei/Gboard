from pathlib import Path
from html.parser import HTMLParser
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
WEBUI = ROOT / 'WebUI'
DEV_PREFIX = 'dev/'
VITE_SOURCE_PREFIX = 'src/'
RESOURCE_SUFFIXES = {'.html', '.js', '.css'}


def tree_files(webui):
    files = set()
    for path in webui.rglob('*'):
        if not path.is_file():
            continue
        name = path.relative_to(webui).as_posix()
        if name.startswith(VITE_SOURCE_PREFIX):
            continue
        if path.suffix in RESOURCE_SUFFIXES or path.name.endswith('-LICENSE'):
            files.add(name)
    return files


def prod_files(webui=WEBUI):
    return sorted(name for name in tree_files(webui) if not name.startswith(DEV_PREFIX))


def dev_files(webui=WEBUI):
    return sorted(name for name in tree_files(webui) if name.startswith(DEV_PREFIX))


def check_reference(webui, source, reference, failures, packaged_targets=None, face='dev'):
    """校验 source 对 reference 的本地引用：返回目标相对路径，失败时记录并返回 None。

    packaged_targets 给定时目标必须在生产文件集合内（非 dev/ 与 src/）；缺省只要求文件存在
    （dev/ 展示资源与 src/ Vite 源面，按 face 区分提示语）。
    """
    url = urlsplit(reference)
    if reference.startswith(('#', 'data:')):
        return None
    if url.scheme or url.netloc:
        failures.append(f'Nonlocal resource in {source}: {reference}')
        return None
    target = (webui / source).parent / unquote(url.path)
    try:
        name = target.resolve().relative_to(webui.resolve()).as_posix()
    except ValueError:
        failures.append(f'Resource escapes WebUI in {source}: {reference}')
        return None
    if packaged_targets is not None and name not in packaged_targets:
        failures.append(f'Unpackaged resource in {source}: {reference}')
        return None
    if packaged_targets is None and not (webui / name).is_file():
        failures.append(f'Missing {face} resource in {source}: {reference}')
        return None
    return name


def css_references(source):
    return ([m[1] for m in re.findall(r'url\(\s*([\'"]?)(.*?)\1\s*\)', source)]
            + re.findall(r'@import\s+[\'"]([^\'"]+)', source))


def js_references(source):
    return re.findall(r'\b(?:from\s*|import\s*(?:\(\s*)?)[\'"]([^\'"]+)', source)


def js_named_imports(source, name, imports):
    for names, target in re.findall(r'import\s*\{([^}]+)\}\s*from\s*[\'"]([^\'"]+)', source):
        # 裸包名（react 等依赖）由 Vite/node_modules 解析，不在 WebUI 文件图内
        if not target.startswith('.'):
            continue
        imports.append((name, target, [n.strip().split(" as ")[0] for n in names.split(',')]))


class HTMLResources(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if not value:
                continue
            if key in {'src', 'poster'} or (key == 'href' and tag != 'a') or (key == 'data' and tag == 'object'):
                self.references.append(value)
            elif key == 'srcset':
                candidates = re.sub(r'data:[^\s]+', 'data:', value)
                self.references.extend(re.findall(r'(?:^|,)\s*([^\s,]+)', candidates))
            elif key == 'style':
                self.references.extend(css_references(value))


def scan_file_set(webui, names, packaged_targets, failures, face='dev'):
    """扫描一组 WebUI 源文件（生产源面或 dev/ 展示面）：语法、引用存在性与 dev 隔离。

    packaged_targets 给定时按生产源面检查：dev/ 只允许被 JS 动态 import（预览专用加载），
    静态引用——含 .html/.css——会在发行包运行时缺文件，一律失败；
    dev/ 展示面内部引用只要求文件存在。JS 对 src/（Vite 源面）的引用按 Vite 图解析：
    只要求目标存在并参与依赖环检查。返回 (exports, imports, module_dependencies)。
    """
    exports = {}
    imports = []
    module_dependencies = {}
    dynamic_imports: set[str] = set()
    for name in names:
        path = webui / name
        if path.suffix not in {'.html', '.css', '.js', '.jsx'}:
            continue
        source = path.read_text()
        references = []
        if path.suffix == '.html':
            parser = HTMLResources()
            parser.feed(source)
            references += parser.references
            if re.search(r'<style\b|<script\b[^>]*>\s*[^<\s]', source):
                failures.append(f'Inline stylesheet or script in {name}')
        elif path.suffix == '.css':
            references += css_references(source)
            if source.count('{') != source.count('}'):
                failures.append(f'Unbalanced stylesheet in {name}')
        else:
            if path.suffix != '.jsx':
                # JSX 语法由 Vitest/Vite/biome 校验，node --check 只覆盖纯 JS。
                result = subprocess.run(['node', '--input-type=module', '--check'], input=source, capture_output=True, text=True)
                if result.returncode:
                    failures.append(f'{name}: {result.stderr}')
            references += [item for item in js_references(source) if item.startswith('.')]
            dynamic_imports = set(re.findall(r'\bimport\s*\(\s*[\'"]([^\'"]+)[\'"]', source))
            js_named_imports(source, name, imports)
            exports[name] = set(n.strip() for group in re.findall(r'export\s*\{([^}]+)\}', source) for n in group.split(','))
            exports[name] |= set(re.findall(r'export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)', source))
            exports[name] |= set(re.findall(r'export\s+const\s+([A-Za-z_$][\w$]*)', source))
        if packaged_targets is not None and path.suffix == '.js':
            module_dependencies[name] = []
        for reference in references:
            resolved = ((webui / name).parent / unquote(urlsplit(reference).path)).resolve()
            try:
                relative = resolved.relative_to(webui.resolve()).as_posix()
            except ValueError:
                relative = None
            if relative is not None and relative.startswith(DEV_PREFIX) and packaged_targets is not None:
                # dev/ 只允许被动态 import（预览专用加载）；静态引用会在发行包运行时缺文件。
                if path.suffix not in {'.js', '.jsx'} or reference not in dynamic_imports:
                    failures.append(f'Static reference of dev-only resource in {name}: {reference}')
                continue
            if relative is not None and relative.startswith(VITE_SOURCE_PREFIX) and packaged_targets is not None:
                # src/ 经 Vite 图编译进离线产物：要求存在并参与依赖环检查。
                target = check_reference(webui, name, reference, failures, None, face='Vite source')
                if target:
                    module_dependencies[name].append(target)
                continue
            target = check_reference(webui, name, reference, failures, packaged_targets, face=face)
            if packaged_targets is not None and path.suffix in {'.js', '.jsx'} and target:
                module_dependencies[name].append(target)
    return exports, imports, module_dependencies


def check_module_dependencies(name, module_dependencies, visited, trail, failures):
    if name in trail:
        failures.append('Circular module dependency: ' + ' -> '.join(trail + [name]))
        return
    if name in visited:
        return
    visited.add(name)
    for dependency in module_dependencies.get(name, []):
        check_module_dependencies(dependency, module_dependencies, visited, trail + [name], failures)


def check_named_imports(webui, imports, exports, failures):
    for source, reference, names in imports:
        target = ((webui / source).parent / reference).resolve().relative_to(webui.resolve()).as_posix()
        if target.startswith(DEV_PREFIX):
            continue
        for name in names:
            if name not in exports.get(target, set()):
                failures.append(f'Missing export {name} in {target}, imported by {source}')


def vite_source_files(webui):
    src = webui / VITE_SOURCE_PREFIX.rstrip('/')
    if not src.is_dir():
        return
    for path in sorted(src.rglob('*')):
        if path.suffix in {'.js', '.jsx'}:
            yield path.relative_to(webui).as_posix()


def run_checks(webui):
    failures = []
    paths = prod_files(webui)
    packaged_targets = set(paths)
    exports, imports, module_dependencies = scan_file_set(webui, paths, packaged_targets, failures)
    dev_exports, dev_imports, _ = scan_file_set(webui, dev_files(webui), None, failures)
    exports.update(dev_exports)
    imports += dev_imports
    vite_files = sorted(name for name in vite_source_files(webui))
    vite_exports, vite_imports, _ = scan_file_set(webui, vite_files, None, failures, face='Vite source')
    exports.update(vite_exports)
    imports += vite_imports
    visited = set()
    for name in module_dependencies:
        check_module_dependencies(name, module_dependencies, visited, [], failures)
    check_named_imports(webui, imports, exports, failures)
    return failures, paths


def check_swift_sources(webui, failures):
    sources_dir = webui.parent / 'Sources'
    for swift_file in sorted(sources_dir.rglob('*.swift')):
        swift_src = swift_file.read_text()
        if 'kCGWindowOwnerName' in swift_src and re.search(r'"(?:Dock|程序坞)"', swift_src):
            failures.append(
                f'Localized Dock owner-name match in {swift_file.relative_to(webui.parent).as_posix()}: match com.apple.dock PID instead of kCGWindowOwnerName'
            )


def self_test() -> bool:
    """内嵌夹具自测：dev 引用存在性、打包面 dev 隔离（含 html/css）、缺失导出与合法组合。"""
    cases: list[tuple[str, bool, str]] = []

    def write_tree(root: Path, overrides: dict[str, str] | None = None) -> Path:
        webui = root / 'WebUI'
        files = {
            'index.html': '<!DOCTYPE html><html><head><link rel="stylesheet" href="styles/app.css" /></head>'
                          '<body><script type="module" src="modules/app.js"></script></body></html>\n',
            'styles/app.css': '.app { color: red; }\n',
            'modules/app.js': "import { gone } from './util.js';\n"
                              "export async function load() { return import('../dev/panel.js'); }\n",
            'modules/util.js': 'const gone = 1;\nexport { gone };\n',
            'dev/panel.html': '<!DOCTYPE html><html><head><link rel="stylesheet" href="panel.css" /></head><body></body></html>\n',
            'dev/panel.css': '.panel { color: blue; }\n',
            'dev/panel.js': "import { gone } from '../modules/util.js';\nconst panel = gone;\nexport { panel };\n",
        }
        for rel, content in {**files, **(overrides or {})}.items():
            path = webui / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)
        (webui / 'vendor' / 'lib-LICENSE').parent.mkdir(parents=True, exist_ok=True)
        (webui / 'vendor' / 'lib-LICENSE').write_text('license\n')
        return webui

    def expect(label, overrides, want_failures):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            webui = write_tree(Path(tmp), overrides)
            failures, _ = run_checks(webui)
        if want_failures:
            ok = all(any(w in f for f in failures) for w in want_failures) and bool(failures)
        else:
            ok = not failures
        cases.append((label, ok, ' | '.join(failures) if failures else 'PASS'))

    expect('valid tree passes (dev dynamic import, dev internal refs)', {}, [])
    expect('missing dev import target fails',
           {'dev/panel.js': "import { gone } from '../modules/ghost.js';\nconst panel = 1;\nexport { panel };\n"},
           ['Missing dev resource in dev/panel.js'])
    expect('missing named export from packaged module fails (dev importer)',
           {'dev/panel.js': "import { absent } from '../modules/util.js';\nconst panel = 1;\nexport { panel };\n"},
           ['Missing export absent in modules/util.js, imported by dev/panel.js'])
    expect('packaged html referencing dev fails',
           {'index.html': '<!DOCTYPE html><html><head><link rel="stylesheet" href="dev/panel.css" /></head><body></body></html>\n'},
           ['Static reference of dev-only resource in index.html'])
    expect('packaged css referencing dev fails',
           {'styles/app.css': "@import '../dev/panel.css';\n.app { color: red; }\n"},
           ['Static reference of dev-only resource in styles/app.css'])
    expect('packaged static script referencing dev fails',
           {'index.html': '<!DOCTYPE html><html><body><script src="dev/panel.js"></script></body></html>\n'},
           ['Static reference of dev-only resource in index.html'])

    def write_tree_with_vite_src(root, src_overrides):
        webui = write_tree(root)
        components = webui / 'src' / 'components'
        components.mkdir(parents=True, exist_ok=True)
        (components / 'thing.module.css').write_text('.thing { color: green; }\n')
        sources = {
            'modules/app.js': "import { thing } from '../src/components/thing.jsx';\nconst app = thing;\n",
            'src/components/thing.jsx': "import { gone } from '../../modules/util.js';\nimport styles from './thing.module.css';\nimport { jsx as _jsx } from 'react/jsx-runtime';\nconst thing = gone;\nexport { thing };\n",
            **src_overrides,
        }
        for rel, content in sources.items():
            (webui / rel).write_text(content)
        return webui

    def expect_vite(label, src_overrides, want_failures):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            webui = write_tree_with_vite_src(Path(tmp), src_overrides)
            failures, _ = run_checks(webui)
        if want_failures:
            ok = all(any(w in f for f in failures) for w in want_failures) and bool(failures)
        else:
            ok = not failures
        cases.append((label, ok, ' | '.join(failures) if failures else 'PASS'))

    expect_vite('prod module may import Vite src component (existence, exports, cross-graph cycle check)', {}, [])
    expect_vite('missing named export from Vite src component fails',
                {'src/components/thing.jsx': "import { util } from '../../modules/util.js';\nconst thing = util;\nexport { other };\n"},
                ['Missing export thing in src/components/thing.jsx, imported by modules/app.js'])
    expect_vite('missing Vite src target fails',
                {'modules/app.js': "import { thing } from '../src/components/ghost.jsx';\nconst app = thing;\n"},
                ['Missing Vite source resource in modules/app.js'])
    expect_vite('Vite src component missing prod export fails',
                {'src/components/thing.jsx': "import { absent } from '../../modules/util.js';\nconst thing = absent;\nexport { thing };\n"},
                ['Missing export absent in modules/util.js, imported by src/components/thing.jsx'])

    ok_all = True
    for label, ok, detail in cases:
        status = 'ok' if ok else 'FAIL'
        print(f'self-test {status}: {label}' + ('' if ok else f' -> {detail}'))
        ok_all = ok_all and ok
    return ok_all


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        raise SystemExit(0 if self_test() else 1)
    failures, paths = run_checks(WEBUI)
    check_swift_sources(WEBUI, failures)
    if failures:
        raise SystemExit('\n'.join(failures))
    print(f'JavaScript syntax, acyclic modules, exports and source references: PASS ({len(paths)} files)')
