from pathlib import Path
import re
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
webui = root / 'WebUI'
html = (webui / 'index.html').read_text()
failures = []
for name in re.findall(r'<script[^>]*src="([^"]+)"', html):
    if re.match(r'^(https?:)?//', name) or not (webui / name).is_file():
        failures.append(f'Nonlocal or missing resource: {name}')
for index, source in enumerate(re.findall(r'<script(?:\s[^>]*)?>([\s\S]*?)</script>', html)):
    with tempfile.NamedTemporaryFile(suffix='.js', mode='w') as script:
        script.write(source)
        script.flush()
        result = subprocess.run(['node', '--check', script.name], capture_output=True, text=True)
        if result.returncode:
            failures.append(f'Inline script {index}: {result.stderr}')
result = subprocess.run(['node', '--check', str(webui / 'GboardBridge.js')], capture_output=True, text=True)
if result.returncode:
    failures.append(result.stderr)
if failures:
    raise SystemExit('\n'.join(failures))
print('JavaScript syntax and offline script resources: PASS')
