from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class OfflineResourceTests(unittest.TestCase):
    def test_external_html_image_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ROOT / 'scripts', root / 'scripts', ignore=shutil.ignore_patterns('__pycache__'))
            webui = root / 'WebUI'
            webui.mkdir()
            (webui / 'index.html').write_text('<img src="https://example.com/image.png">')
            (root / 'scripts/webui-resources.txt').write_text('index.html\n')
            result = subprocess.run([sys.executable, str(root / 'scripts/verify-source.py')], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Nonlocal resource in index.html: https://example.com/image.png', result.stderr)

    def test_circular_module_imports_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(ROOT / 'scripts', root / 'scripts', ignore=shutil.ignore_patterns('__pycache__'))
            webui = root / 'WebUI'
            webui.mkdir()
            (webui / 'a.js').write_text('import "./b.js";')
            (webui / 'b.js').write_text('import "./a.js";')
            (root / 'scripts/webui-resources.txt').write_text('a.js\nb.js\n')
            result = subprocess.run([sys.executable, str(root / 'scripts/verify-source.py')], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Circular module dependency: a.js -> b.js -> a.js', result.stderr)


if __name__ == '__main__':
    unittest.main()
