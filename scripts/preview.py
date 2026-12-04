#!/usr/bin/env python3
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

parser = argparse.ArgumentParser(description='Preview Gboard with in-memory data.')
parser.add_argument('--port', type=int, default=4173)
args = parser.parse_args()
webui = Path(__file__).resolve().parents[1] / 'WebUI'
handler = partial(SimpleHTTPRequestHandler, directory=str(webui))
with ThreadingHTTPServer(('127.0.0.1', args.port), handler) as server:
    print(f'Gboard preview: http://127.0.0.1:{server.server_port}/index.html', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
