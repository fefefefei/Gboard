from pathlib import Path
from html.parser import HTMLParser
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit

from webui_resources import WEBUI, resources

failures = []
paths = resources()
manifest = set(paths)


def check_reference(source, reference):
    url = urlsplit(reference)
    if reference.startswith(('#', 'data:')):
        return
    if url.scheme or url.netloc:
        failures.append(f'Nonlocal resource in {source}: {reference}')
        return
    target = (WEBUI / source).parent / unquote(url.path)
    try:
        name = target.resolve().relative_to(WEBUI.resolve()).as_posix()
    except ValueError:
        failures.append(f'Resource escapes WebUI in {source}: {reference}')
        return
    if name not in manifest:
        failures.append(f'Unpackaged resource in {source}: {reference}')
        return
    return name


def css_references(source):
    return ([m[1] for m in re.findall(r'url\(\s*([\'"]?)(.*?)\1\s*\)', source)]
            + re.findall(r'@import\s+[\'"]([^\'"]+)', source))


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


exports = {}
imports = []
module_dependencies = {}
for name in paths:
    path = WEBUI / name
    if path.suffix not in {'.html', '.css', '.js'}:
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
        result = subprocess.run(['node', '--input-type=module', '--check'], input=source, capture_output=True, text=True)
        if result.returncode:
            failures.append(f'{name}: {result.stderr}')
        references += re.findall(r'\b(?:from\s*|import\s*(?:\(\s*)?)[\'"]([^\'"]+)', source)
        for names, target in re.findall(r'import\s*\{([^}]+)\}\s*from\s*[\'"]([^\'"]+)', source):
            imports.append((name, target, [n.strip().split(" as ")[0] for n in names.split(',')]))
        exports[name] = set(n.strip() for group in re.findall(r'export\s*\{([^}]+)\}', source) for n in group.split(','))
    if path.suffix == '.js':
        module_dependencies[name] = []
    for reference in references:
        target = check_reference(name, reference)
        if path.suffix == '.js' and target:
            module_dependencies[name].append(target)

visited = set()


def check_module_dependencies(name, trail):
    if name in trail:
        failures.append('Circular module dependency: ' + ' -> '.join(trail + [name]))
        return
    if name in visited:
        return
    visited.add(name)
    for dependency in module_dependencies.get(name, []):
        check_module_dependencies(dependency, trail + [name])


for name in module_dependencies:
    check_module_dependencies(name, [])

for source, reference, names in imports:
    target = ((WEBUI / source).parent / reference).resolve().relative_to(WEBUI.resolve()).as_posix()
    for name in names:
        if name not in exports.get(target, set()):
            failures.append(f'Missing export {name} in {target}, imported by {source}')

if len(sys.argv) > 1:
    bundle = Path(sys.argv[1])
    for name in paths:
        target = bundle / name
        if not target.is_file() or target.read_bytes() != (WEBUI / name).read_bytes():
            failures.append(f'Missing or stale packaged resource: {name}')
    extras = {p.relative_to(bundle).as_posix() for p in bundle.rglob('*') if p.is_file()} - manifest
    if extras:
        failures.append(f'Unexpected packaged resources: {extras}')
else:
    sources_dir = WEBUI.parent / 'Sources'
    for swift_file in sorted(sources_dir.rglob('*.swift')):
        swift_src = swift_file.read_text()
        if 'kCGWindowOwnerName' in swift_src and re.search(r'"(?:Dock|程序坞)"', swift_src):
            failures.append(
                f'Localized Dock owner-name match in {swift_file.relative_to(WEBUI.parent).as_posix()}: match com.apple.dock PID instead of kCGWindowOwnerName'
            )

if failures:
    raise SystemExit('\n'.join(failures))
print(f'JavaScript syntax, acyclic modules, exports and offline resources: PASS ({len(paths)} files)')
