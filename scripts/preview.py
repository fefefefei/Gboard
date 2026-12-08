#!/usr/bin/env python3
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess


def git_commit(repo_root: Path) -> str:
    try:
        sha = subprocess.check_output(
            ['git', '-C', str(repo_root), 'rev-parse', '--short', 'HEAD'],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        dirty = subprocess.check_output(
            ['git', '-C', str(repo_root), 'status', '--porcelain'],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        return f'{sha}-dirty' if dirty else sha
    except Exception:
        return 'unknown'


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


def make_handler(directory: str):
    class BoundHandler(NoCacheHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=directory, **kwargs)

    return BoundHandler


parser = argparse.ArgumentParser(description='Preview Gboard with in-memory data.')
parser.add_argument('--port', type=int, default=4173)
args = parser.parse_args()
repo_root = Path(__file__).resolve().parents[1]
webui = repo_root / 'WebUI'
commit = git_commit(repo_root)
with ThreadingHTTPServer(('127.0.0.1', args.port), make_handler(str(webui))) as server:
    print(f'Gboard preview: http://127.0.0.1:{server.server_port}/index.html (dir={webui}, commit={commit})', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
