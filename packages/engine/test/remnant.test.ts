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
