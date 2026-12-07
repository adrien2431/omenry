# Cuts the Omen render (explore/j-1.png) out of its near-black background: flood fill from the border
# and from inside the wedge, then a smoothed outline (blur and re-threshold) for a clean edge.
import sys
from collections import deque
from PIL import Image, ImageFilter, ImageChops
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB"); W, H = im.size
L = im.convert("L"); lp = L.load()
LIMIT = 21
bg = Image.new("L", (W, H), 0); bp = bg.load()
seeds = [(x, 0) for x in range(W)] + [(x, H - 1) for x in range(W)] + [(0, y) for y in range(H)] + [(W - 1, y) for y in range(H)]
seeds.append((W // 2, int(H * 0.6)))                      # inside the wedge
q = deque(s for s in seeds if lp[s] <= LIMIT)
for s in q: bp[s] = 255
while q:
    x, y = q.popleft()
    for nx, ny in ((x+1,y),(x-1,y),(x,y+1),(x,y-1)):
        if 0 <= nx < W and 0 <= ny < H and not bp[nx, ny] and lp[nx, ny] <= LIMIT:
            bp[nx, ny] = 255; q.append((nx, ny))
alpha = ImageChops.invert(bg)
# smooth the outline: blur the binary mask, re-threshold at half, pull in by 1px, then light anti-aliasing
alpha = alpha.filter(ImageFilter.GaussianBlur(5)).point(lambda v: 255 if v >= 128 else 0)
alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.1))
rgba = im.copy(); rgba.putalpha(alpha)
rgba = rgba.crop(rgba.getbbox())
w, h = rgba.size; s = max(w, h)
sq = Image.new("RGBA", (s, s), (0, 0, 0, 0)); sq.paste(rgba, ((s - w) // 2, (s - h) // 2))
sq.save(out); print("ok", sq.size)
