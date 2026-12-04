from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
WEBUI = ROOT / 'WebUI'
MANIFEST = ROOT / 'scripts' / 'webui-resources.txt'


def resources():
    paths = MANIFEST.read_text().splitlines()
    if len(paths) != len(set(paths)):
        raise ValueError('Duplicate WebUI resources')
    for name in paths:
        path = WEBUI / name
        if not path.is_file() or not path.resolve().is_relative_to(WEBUI.resolve()):
            raise ValueError(f'Missing or invalid WebUI resource: {name}')
    expected = {p.relative_to(WEBUI).as_posix() for p in WEBUI.rglob('*')
                if p.is_file() and (p.suffix in {'.html', '.js', '.css'} or p.name.endswith('-LICENSE'))}
    if set(paths) != expected:
        raise ValueError(f'WebUI manifest differs from source: {set(paths) ^ expected}')
    return paths


def package(destination):
    paths = resources()
    if destination.exists():
        shutil.rmtree(destination)
    for name in paths:
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(WEBUI / name, target)


if __name__ == '__main__':
    package(Path(sys.argv[1]))
