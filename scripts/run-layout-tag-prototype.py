import argparse
import http.server
from pathlib import Path
import platform
import shutil
import subprocess

parser = argparse.ArgumentParser(description='THROWAWAY #30/#31: three layout and Tag Picker variants on the existing WebUI route.')
parser.add_argument('--browser', action='store_true')
parser.add_argument('--build-only', action='store_true')
parser.add_argument('--port', type=int, default=4174)
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
app = repo / 'build/FlatTagPrototype.app'
resources = repo / 'build/layout-tag-browser/WebUI' if args.browser else app / 'Contents/Resources/WebUI'
resources.mkdir(parents=True, exist_ok=True)
shutil.copytree(repo / 'WebUI', resources, dirs_exist_ok=True)
html = (repo / 'WebUI/index.html').read_text()
html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-prototype' + (' data-native' if not args.browser else '') + '>')
html = html.replace('</head>', '<link rel="stylesheet" href="prototype-30-31/prototype.css"></head>', 1)
html = html.replace('<script src="GboardBridge.js"></script>', '<script src="GboardBridge.js"></script><script src="prototype-30-31/prototype.js"></script>', 1)
html = html.replace('        renderTagPickerSection();', '        window.mountPrototypeTagPicker({ store, ui, d, getTagIconSvg, makeOrbBackground, ICONS, TAG_ICON_KEYS, mk, TOKENS, engine, runFlip, bindOrbDragDeleteItem, viewDisposers });', 1)
html = html.replace('      setInterval(refreshCalendar, 1000);', '''      window.startLayoutTagPrototype({ store, ui, engine, openEditor: openUnifiedEditor, switchView: switchWindowView, setReducedMotion, setTheme, render: renderCurrentView, remeasure: () => focusDeck.remeasureTargets() });
      setInterval(refreshCalendar, 1000);''', 1)
html = html.replace("theme: 'system',", "theme: 'dark',")
(resources / 'index.html').write_text(html)
if args.browser:
    print(f'THROWAWAY #30/#31: http://127.0.0.1:{args.port}/index.html?variant=A', flush=True)
    if not args.build_only:
        from functools import partial
        http.server.ThreadingHTTPServer(('127.0.0.1', args.port), partial(http.server.SimpleHTTPRequestHandler, directory=str(resources))).serve_forever()
else:
    executable = app / 'Contents/MacOS/FlatTagPrototype'
    executable.parent.mkdir(parents=True, exist_ok=True)
    (app / 'Contents/Info.plist').write_text('''<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>FlatTagPrototype</string>
<key>CFBundleIdentifier</key><string>com.fefefefei.Gboard.FlatTagPrototype</string>
<key>CFBundleName</key><string>FlatTagPrototype</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>''')
    subprocess.run(['xcrun', 'swiftc', '-swift-version', '5', '-target', f'{platform.machine()}-apple-macos15.0', str(repo / 'WebUI/prototype-30-31/Host.prototype.swift'), '-o', str(executable), '-framework', 'AppKit', '-framework', 'WebKit'], check=True)
    if not args.build_only:
        subprocess.run([str(executable)], check=True)
