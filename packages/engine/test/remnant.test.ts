import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { emptyPrices, findRemnantPanel, matchItemName, pickRemnant, readRemnantRewards, signature, signatureDiff, type OcrLine, type Pixels } from '../src/index.ts';

// Windows OCR of a 2000x1119 screenshot of the Runeshape Combinations panel (1.0, December 2026), cropped to the lines.
const LINES: OcrLine[] = [
  { text: 'Convimüou', x: 413, y: 127, w: 138, h: 24 },
  { text: "IX Olroth's Saga", x: 593, y: 244, w: 197, h: 29 },
  { text: "IX Vorana's Saga", x: 584, y: 365, w: 206, h: 29 },
  { text: "lx Uhtred's Saga", x: 587, y: 486, w: 204, h: 29 },
  { text: "lx Medved's Saga", x: 575, y: 607, w: 215, h: 29 },
  { text: "3x Artificer's Orb", x: 576, y: 672, w: 213, h: 25 },
  { text: 'IX Greater Robust Rune', x: 492, y: 743, w: 297, h: 23 },
  { text: 'IX Greater Resolve Rune', x: 485, y: 814, w: 305, h: 23 },
  { text: 'IX Greater Adept Rune', x: 506, y: 885, w: 283, h: 29 },
  { text: '@ $CoW_NgocTao: 4th Trial of ascendancy I-8th point I AFK run I Boss Ready I HP/ES 500+', x: 37, y: 1034, w: 958, h: 26 },
  { text: '2x Divine Orb for your trial carry', x: 81, y: 1061, w: 580, h: 25 },
  { text: 'GAME PAUSED', x: 1245, y: 155, w: 356, h: 40 },
];

const prices = () => {
  const p = emptyPrices();
  Object.assign(p.ex, {
    "Olroth's Saga": 18.95, "Vorana's Saga": 17.31, "Uhtred's Saga": 39.81, "Medved's Saga": 15.3, "Artificer's Orb": 1.14,
    'Greater Robust Rune': 3.05, 'Greater Resolve Rune': 2.4, 'Greater Adept Rune': 3, 'Divine Orb': 169,
  });
  return p;
};

describe('runic remnant', () => {
  it('reads every reward of the panel, 1 read as I or l, and drops the chat line', () => {
    const r = readRemnantRewards(LINES, prices());
    expect(r.map((x) => `${x.count}x ${x.name}`)).toEqual([
      "1x Olroth's Saga", "1x Vorana's Saga", "1x Uhtred's Saga", "1x Medved's Saga", "3x Artificer's Orb",
      '1x Greater Robust Rune', '1x Greater Resolve Rune', '1x Greater Adept Rune',
    ]);
    expect(r[4].value).toBeCloseTo(3.42, 2);
  });

  it('picks the most valuable reward', () => {
    const p = pickRemnant(readRemnantRewards(LINES, prices()), 10);
    expect(p.best?.name).toBe("Uhtred's Saga");
    expect(p.skip).toBe(false);
  });

  it('says skip when the best reward is under the threshold', () => {
    const runes = readRemnantRewards(LINES.filter((l) => /Rune|Orb/.test(l.text)), prices());
    const p = pickRemnant(runes, 10);
    expect(p.best?.name).toBe("Artificer's Orb");
    expect(p.skip).toBe(true);
  });

  it('prices an uncut gem at its own level', () => {
    const p = prices();
    Object.assign(p.ex, { 'Uncut Spirit Gem (Level 18)': 7.42, 'Uncut Spirit Gem (Level 19)': 12.21, 'Greater Orb of Augmentation': 0.51 });
    // Windows OCR, read 2x larger, of a panel with 5 rewards (December 2026).
    const r = readRemnantRewards([
      { text: '3x Greater Orb of Augmentation', x: 570, y: 50, w: 500, h: 39 },
      { text: 'lx Uncut spirit Gem (Level 19)', x: 563, y: 145, w: 507, h: 39 },
    ], p);
    expect(r.map((x) => `${x.count}x ${x.name} ${x.value}`)).toEqual(['3x Greater Orb of Augmentation 1.53', '1x Uncut Spirit Gem (Level 19) 12.21']);
    // A level with no price is unknown, never priced as the level next to it.
    expect(matchItemName('Uncut Spirit Gem (Level 20)', Object.keys(p.ex))).toBeUndefined();
    expect(matchItemName('Uncut Spirit Gem (Level 1)', Object.keys(p.ex))).toBeUndefined();
  });

  it('matches names despite OCR misreads, and nothing for noise', () => {
    const names = Object.keys(prices().ex);
    expect(matchItemName("Artificer' s 0rb", names)).toBe("Artificer's Orb");
    expect(matchItemName('Uhtred’s Saga', names)).toBe("Uhtred's Saga");
    expect(matchItemName('Convimüou', names)).toBeUndefined();
  });

  it('keeps an unknown reward unpriced, and skips when nothing has a price', () => {
    const r = readRemnantRewards([{ text: '2x Mystery Relic Thing', x: 500, y: 100, w: 200, h: 25 }, { text: '1x Another Unknown', x: 520, y: 200, w: 180, h: 25 }], prices());
    expect(r.map((x) => x.known)).toEqual([false, false]);
    expect(pickRemnant(r, 10)).toMatchObject({ best: undefined, skip: true });
  });
});

// Small GDI-like captures (200 px wide, blue first) of the left half of the game window: Runeshape Combinations panels
// at different UI scales offering 2 to 10 rewards, and scenes without it (sand, fire, forest, caves, minimap, quests).
const fixture = (name: string): Pixels => {
  const dir = fileURLToPath(new URL('./fixtures/screen/', import.meta.url));
  const file = readdirSync(dir).find((f) => f.startsWith(`${name}.`))!;
  const [, w, h] = /\.(\d+)x(\d+)\./.exec(file)!;
  return { data: gunzipSync(readFileSync(dir + file)), width: Number(w), height: Number(h), channels: 3 };
};

describe('runic remnant panel on screen', () => {
  it('finds the reward list of the panel at every UI scale', () => {
    for (const name of ['panel-1', 'panel-2', 'panel-3', 'panel-5']) {
      const r = findRemnantPanel(fixture(name));
      expect(r, name).toBeDefined();
      expect(r!.cards, name).toBeGreaterThanOrEqual(5);
      // The list sits in the left half of the capture, from near the top.
      expect(r!.w, name).toBeGreaterThan(60);
      expect(r!.w, name).toBeLessThan(200);
      expect(r!.y, name).toBeLessThan(60);
    }
  });

  it('finds a panel offering only two rewards', () => {
    // 2 cards, rows 31-46 and 48-63, right edge at 112-113.
    const r = findRemnantPanel(fixture('panel-4'))!;
    expect(r).toMatchObject({ cards: 2, x: 0, w: 117 });
    expect(r.y).toBeLessThanOrEqual(31);
    expect(r.y + r.h).toBeGreaterThan(63);
  });

  it('finds a panel whose runes are highlighted (purple icons at the start of every card)', () => {
    // 4K, December 2026: 3 cards, rows 31-39, 41-49, 51-59, from x 11 to 113; the empty panel below.
    const r = findRemnantPanel(fixture('panel-6'))!;
    expect(r).toMatchObject({ cards: 3, x: 0 });
    expect(r.w).toBeGreaterThan(113);
    expect(r.w).toBeLessThan(125);
    expect(r.y).toBeLessThanOrEqual(31);
    expect(r.y + r.h).toBeGreaterThan(59);
  });

  // The game's brightness and gamma settings, HDR, and a smaller UI change the capture; the panel stays a panel.
  const LOOKS: [string, (img: Pixels) => Pixels][] = [
    ['darker', (img) => tone(img, (v) => v * 0.7)],
    ['brighter', (img) => tone(img, (v) => v * 1.2)],
    ['gamma 0.8', (img) => tone(img, (v) => 255 * (v / 255) ** 0.8)],
    ['gamma 1.25', (img) => tone(img, (v) => 255 * (v / 255) ** 1.25)],
    ['much darker', (img) => tone(img, (v) => v * 0.6)],
    ['washed out (HDR)', (img) => tone(img, (v) => 40 + v * 0.8)],
    ['UI 85%', (img) => shrink(img, 0.85)],
    ['UI 75%', (img) => shrink(img, 0.75)],
  ];
  it.each(LOOKS)('finds every panel %s', (_, look) => {
    for (const name of ['panel-1', 'panel-2', 'panel-3', 'panel-4', 'panel-5', 'panel-6']) expect(findRemnantPanel(look(fixture(name))), name).toBeDefined();
  });
  it.each(LOOKS)('finds nothing in game scenes %s', (_, look) => {
    for (const name of ['world-1', 'world-2', 'world-3', 'world-4', 'world-5']) expect(findRemnantPanel(look(fixture(name))), name).toBeUndefined();
  });

  it('finds nothing in game scenes without the panel', () => {
    for (const name of ['world-1', 'world-2', 'world-3', 'world-4', 'world-5']) expect(findRemnantPanel(fixture(name)), name).toBeUndefined();
  });

  it('tells a still panel from a changed one', () => {
    const a = fixture('panel-2'), b = fixture('panel-3');
    const r = findRemnantPanel(a)!;
    expect(signatureDiff(signature(a, r), signature(a, r))).toBe(0);
    expect(signatureDiff(signature(a, r), signature(b, findRemnantPanel(b)!))).toBeGreaterThan(8);
    expect(signatureDiff(undefined, signature(a, r))).toBe(Infinity);
  });
});

/** Every channel through `f`, kept in 0-255. */
function tone(img: Pixels, f: (v: number) => number): Pixels {
  return { ...img, data: Uint8Array.from(img.data, (v) => Math.max(0, Math.min(255, Math.round(f(v))))) };
}

/** The picture drawn `k` times smaller from the top left (each pixel the mean of what it covers), the rest the dark of
 *  the game's frame: the UI at a smaller size. */
function shrink(img: Pixels, k: number): Pixels {
  const { width: w, height: h, channels: c } = img;
  const data = new Uint8Array(w * h * c).fill(30);
  const sw = Math.floor(w * k), sh = Math.floor(h * k);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const x0 = Math.floor(x / k), x1 = Math.max(x0 + 1, Math.floor((x + 1) / k)), y0 = Math.floor(y / k), y1 = Math.max(y0 + 1, Math.floor((y + 1) / k));
    for (let ch = 0; ch < c; ch++) {
      let t = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) t += img.data[(yy * w + xx) * c + ch];
      data[(y * w + x) * c + ch] = Math.round(t / ((x1 - x0) * (y1 - y0)));
    }
  }
  return { ...img, data };
}
