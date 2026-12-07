# Builds the app's icon files from the brand sources.
#   small sizes (16-32 px): the flat glyph, bone with an ink outline and an ink needle, readable on dark and light taskbars
#   large sizes (40-256 px): the Omen render (mark/omenry-omen.png, cut out by cutout.py)
# Usage: python -I icons.py <apps/overlay/build>
import math, sys
from PIL import Image, ImageDraw, ImageEnhance

BUILD = sys.argv[1]
HERE = sys.argv[0].rsplit("/", 1)[0] if "/" in sys.argv[0] else "."
BONE, INK = (230, 222, 206, 255), (19, 16, 12, 255)
A, B, N = 262, 330, 2.7                       # same glyph as mark.py: half-width, half-height, superellipse exponent
APEX, BASE, HALF = 286 - 512, 712 - 512, 96   # wedge, relative to the glyph centre

def superellipse(cx, cy, a, b, steps=720):
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        pts.append((cx + a * math.copysign(abs(c) ** (2 / N), c), cy + b * math.copysign(abs(s) ** (2 / N), s)))
    return pts

def flat(size, ss=16):
    """The glyph filling a size x size box, 1 px ink outline at the target size."""
    S = size * ss
    k = (S - 2 * ss * 0.25) / (2 * B)         # glyph height = box height, a quarter pixel of air
    cx = cy = S / 2
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.polygon(superellipse(cx, cy, A * k, B * k), fill=INK)
    o = ss * 1.0                              # outline width: one target pixel
    d.polygon(superellipse(cx, cy, A * k - o, B * k - o), fill=BONE)
    w = [(cx, cy + APEX * k), (cx + HALF * k, cy + BASE * k), (cx - HALF * k, cy + BASE * k)]
    d.polygon(w, fill=INK)
    return im.resize((size, size), Image.LANCZOS)

omen = Image.open(f"{HERE}/mark/omenry-omen.png").convert("RGBA")
def render(size):
    im = omen.resize((size, size), Image.LANCZOS)
    if size <= 64:                            # small renders: lift the dark iron so it holds on a dark taskbar
        a = im.getchannel("A")
        im = ImageEnhance.Contrast(ImageEnhance.Brightness(im.convert("RGB")).enhance(1.35)).enhance(1.1).convert("RGBA")
        im.putalpha(a)
    return im

SMALL, LARGE = (16, 20, 24, 32), (40, 48, 64, 96, 128, 256)
images = [flat(s) for s in SMALL] + [render(s) for s in LARGE]
big = images[-1]
big.save(f"{BUILD}/icon.ico", sizes=[im.size for im in images], append_images=images[:-1])
render(512).save(f"{BUILD}/icon.png")
for scale, s in (("", 16), ("@1.25x", 20), ("@1.5x", 24), ("@2x", 32)):
    flat(s).save(f"{BUILD}/tray{scale}.png")
print("ok")
