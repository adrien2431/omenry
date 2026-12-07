# Builds the Omenry glyph: a squared O (superellipse) whose counter is one upward wedge.
# Writes SVG masters and PNG renders (supersampled with Pillow).
import math, sys
from PIL import Image, ImageDraw
OUT = sys.argv[1]
BONE, INK = (230, 222, 206), (19, 16, 12)
C, A, B, N = 512, 262, 330, 2.7          # centre, half-width, half-height, superellipse exponent

def outer(steps=720):
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        x = A * math.copysign(abs(c) ** (2 / N), c)
        y = B * math.copysign(abs(s) ** (2 / N), s)
        pts.append((C + x, C + y))
    return pts

def wedge(apex_y, base_y=712, half=96):
    return [(C, apex_y), (C + half, base_y), (C - half, base_y)]

def svg(path, apex_y, fill="#e6dece", bg=None):
    o = " ".join(f"{x:.1f},{y:.1f}" for x, y in outer(240))
    w = " ".join(f"{x:.1f},{y:.1f}" for x, y in wedge(apex_y))
    rect = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    open(path, "w").write(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">{rect}'
        f'<path fill="{fill}" fill-rule="evenodd" d="M{o}Z M{w}Z"/></svg>\n')

def png(path, apex_y, size=1024, bg=INK, fg=BONE, ss=4):
    S = 1024 * ss
    im = Image.new("RGBA", (S, S), bg + (255,) if bg else (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.polygon([(x * ss, y * ss) for x, y in outer()], fill=fg + (255,))
    d.polygon([(x * ss, y * ss) for x, y in wedge(apex_y)], fill=bg + (255,) if bg else (0, 0, 0, 0))
    im.resize((size, size), Image.LANCZOS).save(path)

CLOSED, PIERCED = 286, 150
svg(f"{OUT}/omenry-mark.svg", CLOSED)
svg(f"{OUT}/omenry-mark-pierced.svg", PIERCED)
png(f"{OUT}/omenry-mark.png", CLOSED)
png(f"{OUT}/omenry-mark-pierced.png", PIERCED)

# size test: the mark at 16, 24, 32, 48, 64 px, shown 1:1 and upscaled x8 nearest-neighbour
sheet = Image.new("RGB", (1180, 560), INK)
x = 20
for s in (16, 24, 32, 48, 64):
    png(f"{OUT}/_tmp.png", CLOSED, size=1024)
    im = Image.open(f"{OUT}/_tmp.png").convert("RGB").crop((C - B - 8, C - B - 8, C + B + 8, C + B + 8)).resize((s, s), Image.LANCZOS)
    sheet.paste(im, (x, 20))
    big = im.resize((s * 8 if s <= 24 else s * 4,) * 2, Image.NEAREST)
    sheet.paste(big, (x, 100))
    x += big.size[0] + 20
sheet.save(f"{OUT}/size-test.png")
import os; os.remove(f"{OUT}/_tmp.png")
print("ok")
