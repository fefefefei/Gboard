from pathlib import Path
import subprocess
import tempfile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / 'Resources' / 'icon.png'
APPICONSET = ROOT / 'Resources' / 'Assets.xcassets' / 'AppIcon.appiconset'
ICNS = ROOT / 'Resources' / 'AppIcon.icns'
CANVAS = 1024
TILE = 824
FULL_BLEED_SIZES = (16, 32, 64, 128, 256, 512, 1024)
ICNS_FILES = {
    'icon_16x16.png': 16,
    'icon_16x16@2x.png': 32,
    'icon_32x32.png': 32,
    'icon_32x32@2x.png': 64,
    'icon_128x128.png': 128,
    'icon_128x128@2x.png': 256,
    'icon_256x256.png': 256,
    'icon_256x256@2x.png': 512,
    'icon_512x512.png': 512,
    'icon_512x512@2x.png': 1024,
}


def load_master():
    image = Image.open(MASTER)
    if image.size != (CANVAS, CANVAS):
        raise ValueError(f'Expected a {CANVAS}x{CANVAS} master icon, got {image.size[0]}x{image.size[1]}')
    return image.convert('RGBA')


def scaled(rgb, alpha, size):
    return Image.merge('RGBA', (
        *(channel.resize((size, size), Image.LANCZOS) for channel in rgb.split()),
        alpha.resize((size, size), Image.LANCZOS),
    ))


def render_full_bleed(image):
    offset = (CANVAS - TILE) // 2
    rgb = image.convert('RGB').crop((offset, offset, offset + TILE, offset + TILE))
    for size in FULL_BLEED_SIZES:
        rgb.resize((size, size), Image.LANCZOS).save(APPICONSET / f'icon_{size}.png', optimize=True)


def render_icns(image):
    rgb = image.convert('RGB')
    alpha = image.getchannel('A')
    with tempfile.TemporaryDirectory(suffix='.iconset') as directory:
        iconset = Path(directory)
        for name, size in ICNS_FILES.items():
            scaled(rgb, alpha, size).save(iconset / name, optimize=True)
        subprocess.run(['iconutil', '-c', 'icns', str(iconset), '-o', str(ICNS)], check=True)


if __name__ == '__main__':
    master = load_master()
    render_full_bleed(master)
    render_icns(master)
