"""Fingerprints of every item the Currency Exchange trades, so a stack in the stash is known by its icon (engine
stash.ts). Writes dist/stash-icons.json. Needs Pillow and numpy.

    python packages/data/src/stash_icons.py

The fingerprint is the icon's mean colour over 14 x 14 blocks, over the slot's blue, at the game's brightness, without the
blocks the stack count, the tier numeral and the slot's frame cover."""
import base64, io, json, re, time, urllib.parse, urllib.request
from pathlib import Path
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / 'cache'
ICONS = CACHE / 'exchange-icons'
UA = {'User-Agent': 'omenry/0.1 (personal crafting assistant; non-commercial)'}
TYPES = re.findall(r"'(\w+)'", re.search(r'NINJA_TYPES = \[(.*?)\]', (HERE / '../../engine/src/prices.ts').read_text('utf8')).group(1))
SIZE, BLOCK = 70, 5
SLOT_BLUE = np.array([14, 14, 47.0])  # measured around the icons
GAIN = 1.39                           # the game shows its icons brighter than the files


def get(url, file=None):
    if file and file.exists():
        return file.read_bytes()
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
        data = r.read()
    if file:
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
    return data


def kept():
    """The blocks compared (engine stash.ts lists the same ones): under the count, left of the numeral, off the frame."""
    n = SIZE // BLOCK
    return [(r, c) for r in range(n) for c in range(n) if 5 <= r < 13 and c < 13 and not (r >= 9 and c >= 9)]


def fingerprint(image):
    im = Image.open(io.BytesIO(image)).convert('RGBA')
    side = max(im.size)
    square = Image.new('RGBA', (side, side))
    square.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
    a = np.asarray(square.resize((SIZE, SIZE), Image.LANCZOS)).astype(float)
    alpha = a[..., 3:] / 255
    shown = np.clip(a[..., :3] * alpha * GAIN + SLOT_BLUE * (1 - alpha), 0, 255)
    n = SIZE // BLOCK
    blocks = shown.reshape(n, BLOCK, n, BLOCK, 3).mean((1, 3))
    return base64.b64encode(bytes(int(round(v)) for r, c in kept() for v in blocks[r, c])).decode()


base = json.loads(get('https://repoe-fork.github.io/poe2/base_items.min.json', CACHE / 'repoe/base_items.min.json'))
ids = {}
for key, item in base.items():
    ids.setdefault(item['name'], []).append(key)
# A name can belong to several items (quest copies): the one meant is the one that trades.
last = int(time.time()) // 3600 * 3600 - 7200
traded = {key for h in range(24) for m in json.loads(get(f'https://web.poecdn.com/api/currency-exchange/poe2/{last - h * 3600}'))['markets'] for key in m['market_pair']}
leagues = json.loads(get('https://poe.ninja/poe2/api/data/index-state'))['economyLeagues']
league = next(x['name'] for x in leagues if not x.get('hardcore'))

by_image, missing = {}, []
for kind in TYPES:
    q = urllib.parse.urlencode({'league': league, 'type': kind})
    for it in json.loads(get(f'https://poe.ninja/poe2/api/economy/exchange/current/overview?{q}')).get('items', []):
        if not it.get('image'):
            missing.append(it['name'])
            continue
        found = ids.get(it['name'], [])
        if len(found) > 1:
            found = [key for key in found if key in traded]
        url = it['image'] if it['image'].startswith('http') else 'https://web.poecdn.com' + it['image']
        by_image.setdefault(url, {})[it['name']] = (found[0] if len(found) == 1 else None, it['id'])

out, unsure = [], []
for url, items in by_image.items():
    look = fingerprint(get(url, ICONS / f'{next(iter(items.values()))[1]}.img'))
    names = list(items)
    if len(names) == 3:  # one drawing, told apart by the numeral in the corner: none, II, III
        plain = min(names, key=len)
        names = [plain, f'Greater {plain}', f'Perfect {plain}'] if set(names) == {plain, f'Greater {plain}', f'Perfect {plain}'} else names
    tiers = len(names) == 1 or names[1] == f'Greater {names[0]}'
    tiers = tiers and all(items[n][0] for n in names)
    if not tiers:
        unsure.append(names)
    # No item: nothing tells apart the items of this drawing, so it is never valued, only recognised.
    out.append({'items': [{'id': items[n][0], 'name': n} for n in names] if tiers else [], 'look': look})
(HERE / '../dist/stash-icons.json').resolve().write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), 'utf8')
print(f'{len(out)} drawings, {sum(len(o["items"]) for o in out)} items, league {league}')
print('No image:', missing)
print('Not valued:', [n[0] if len(n) == 1 else f'{n[0]} + {len(n) - 1}' for n in unsure])
