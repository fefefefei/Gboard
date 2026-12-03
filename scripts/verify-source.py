from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
prototype = root / '.scratch/gboard-mvp/prototype'
html = (prototype / 'board-layouts-prototype.html').read_text()
failures = []
if '<!--' in html:
    failures.append('HTML comments present')
for path in [*root.glob('Sources/**/*.swift'), *root.glob('Tests/**/*.swift'), prototype / 'GboardBridge.js']:
    source = path.read_text()
    stripped = re.sub(r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|`(?:\\.|[^`\\])*`', '', source, flags=re.S)
    if re.search(r'/\*|(^|\s)//', stripped):
        failures.append(f'Comment found: {path.relative_to(root)}')
for name in re.findall(r'<script[^>]*src="([^"]+)"', html):
    if re.match(r'^(https?:)?//', name) or not (prototype / name).is_file():
        failures.append(f'Nonlocal or missing resource: {name}')
for index, source in enumerate(re.findall(r'<script(?:\s[^>]*)?>([\s\S]*?)</script>', html)):
    with tempfile.NamedTemporaryFile(suffix='.js', mode='w') as script:
        script.write(source)
        script.flush()
        result = subprocess.run(['node', '--check', script.name], capture_output=True, text=True)
        if result.returncode:
            failures.append(f'Inline script {index}: {result.stderr}')
result = subprocess.run(['node', '--check', str(prototype / 'GboardBridge.js')], capture_output=True, text=True)
if result.returncode:
    failures.append(result.stderr)
if failures:
    raise SystemExit('\n'.join(failures))
print('Source comments, JavaScript syntax and offline script resources: PASS')
