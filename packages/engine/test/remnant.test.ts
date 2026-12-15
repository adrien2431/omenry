import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { emptyPrices, findRemnantPanel, matchItemName, pickRemnant, readRemnantRewards, RECIPES, recipeKey, runePoints, runeTier, signature, signatureDiff, type OcrLine, type Pixels, type RemnantReward } from '../src/index.ts';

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

  it('knows the runes of each reward from its recipe', () => {
    const r = readRemnantRewards(LINES, prices());
    // The panel shows them as icons: Vision, the Remnant's own rune, second on every row.
    expect(r[0].runes).toEqual(['Tempest', 'Vision', 'Time', 'Celestial', 'Wisdom', 'Power']);
    expect(r[4].runes).toEqual(['Stone', 'Vision', 'Prismatic']);
    expect(r.every((x) => x.runes?.[1] === 'Vision')).toBe(true);
  });

  it('picks the best runes when no reward is worth 3 div', () => {
    // Olroth's Saga brings Power and Time; Uhtred's Saga is worth twice as much but brings only Time and Ward.
    const p = pickRemnant(readRemnantRewards(LINES, prices()), 10);
    expect(p).toMatchObject({ why: 'runes', skip: false });
    expect(p.best?.name).toBe("Olroth's Saga");
    expect(p.late).toBeUndefined();
  });

  it('says reroll when the Remnant has 5 runes at most, no good purple one, nothing worth the threshold', () => {
    const runes = readRemnantRewards(LINES.filter((l) => /Rune|Orb/.test(l.text)), prices());
    const p = pickRemnant(runes, 10);
    expect(p).toMatchObject({ why: 'runes', skip: true });
    // Earth, a purple rune of tier B, puts the Resolve Rune first.
    expect(p.best?.name).toBe('Greater Resolve Rune');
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

  it('keeps an unknown reward unpriced, and picks nothing while one has no price', () => {
    const r = readRemnantRewards([{ text: '2x Mystery Relic Thing', x: 500, y: 100, w: 200, h: 25 }, { text: "1x Uhtred's Saga", x: 560, y: 200, w: 140, h: 25 }], prices());
    expect(r.map((x) => x.known)).toEqual([false, true]);
    // The unknown one may be worth more than the saga: neither take nor skip.
    expect(pickRemnant(r, 10)).toMatchObject({ skip: false, unpriced: [r[0]] });
    expect(pickRemnant(r, 10).best).toBeUndefined();
    // The saga brings Time: worth running whatever its price.
    expect(pickRemnant(r.slice(1), 100)).toMatchObject({ best: r[1], skip: false, unpriced: [] });
    // No recipe known for a reward: the price alone decides.
    const bare = { ...r[1], runes: undefined };
    expect(pickRemnant([bare], 100)).toMatchObject({ best: bare, why: 'price', skip: true });
  });

  it('drops a mark of the frame the OCR reads after a name, and keeps the reward in line', () => {
    const p = prices();
    Object.assign(p.ex, { 'Perfect Orb of Transmutation': 12.78, 'Perfect Orb of Augmentation': 29.94, 'Masterwork Rune': 39.31 });
    // Windows OCR, read 2x larger, of a 3-reward panel on a 4K screen (December 2026): the first line ends in "f;".
    const r = readRemnantRewards([
      { text: 'lx Perfect Orb Of Transmutation f;', x: 524, y: 50, w: 615, h: 41 },
      { text: 'lx Perfect Orb of Augmentation', x: 534, y: 145, w: 535, h: 39 },
      { text: 'lx Masterwork Rune', x: 722, y: 240, w: 348, h: 30 },
    ], p);
    expect(r.map((x) => `${x.count}x ${x.name}`)).toEqual(['1x Perfect Orb of Transmutation', '1x Perfect Orb of Augmentation', '1x Masterwork Rune']);
    // Its box ends about where the name does (cut by letter count), in line with the others (1069-1070).
    expect(Math.abs(r[0].line.x + r[0].line.w - 1069)).toBeLessThan(0.6 * 41);
    // Only a scrap of 1-2 letters goes, never a word: "Orb of Transmutation" is not cut to "Orb of".
    expect(readRemnantRewards([{ text: '1x Masterwork Rune ab', x: 700, y: 0, w: 380, h: 30 }], p).map((x) => x.name)).toEqual(['Masterwork Rune']);
    expect(readRemnantRewards([{ text: '1x Perfect Orb of Nothing', x: 600, y: 0, w: 470, h: 30 }], p).map((x) => x.known)).toEqual([]);
  });

  it('cuts a line at the end of its last kept word when the OCR gives word boxes', () => {
    const p = prices();
    Object.assign(p.ex, { 'Greater Regal Orb': 1.82, 'Greater Chaos Orb': 18.93, 'Greater Exalted Orb': 12.81 });
    // Windows OCR, read 2x larger, of a 6-reward panel at 2000x1113 (December 2026): a rune's edge is read as "C" a
    // gap after the name, so cutting by letter count would end it 17 px past the others and drop the best reward.
    const r = readRemnantRewards([
      { text: 'Ruweshape Combinatjows', x: 222, y: 42, w: 194, h: 31, ends: [82, 194] },
      { text: '3x Greater Regal Orb', x: 402, y: 140, w: 200, h: 22, ends: [20, 100, 156, 200] },
      { text: '3x Greater Chaos Orb C', x: 395, y: 234, w: 247, h: 22, ends: [20, 99, 164, 206, 247] },
      { text: '3x Greater Exalted Orb', x: 384, y: 328, w: 218, h: 19, ends: [20, 99, 176, 218] },
      { text: 'lx Greater Chaos Orb', x: 398, y: 378, w: 204, h: 18, ends: [17, 96, 161, 204] },
      { text: 'lx Greater Exalted Orb', x: 386, y: 432, w: 214, h: 18, ends: [17, 96, 173, 214] },
      { text: 'lx Greater Regal Orb', x: 404, y: 487, w: 196, h: 22, ends: [17, 96, 154, 196] },
    ], p);
    expect(r.map((x) => `${x.count}x ${x.name}`)).toEqual([
      '3x Greater Regal Orb', '3x Greater Chaos Orb', '3x Greater Exalted Orb', '1x Greater Chaos Orb', '1x Greater Exalted Orb', '1x Greater Regal Orb',
    ]);
    expect(r[1].line.x + r[1].line.w).toBe(601);
    expect(pickRemnant(r, 10).best?.name).toBe('Greater Chaos Orb');
    expect(pickRemnant(r, 10).best?.count).toBe(3);
  });
});

describe('remnant runes, by the Grand Expedition guide', () => {
  /** A priced row of the panel with its recipe's runes (a divine is 80 ex here). */
  const row = (name: string, count: number, value: number): RemnantReward => {
    const recipe = RECIPES.get(recipeKey(name, count));
    if (!recipe) throw new Error(`no recipe ${count}x ${name}`);
    return { line: { text: `${count}x ${name}`, x: 500, y: 0, w: 200, h: 25 }, count, name, known: true, each: value / count, value, runes: recipe.runes };
  };

  it('ranks runes by the guide, each counted once', () => {
    expect(['Opulent', 'Power', 'Death', 'Bond', 'Time', 'Oath', 'Rebirth', 'Sky', 'Fire'].map(runeTier)).toEqual(['SS', 'S', 'S', 'S', 'A', 'A', 'A', 'B', 'C']);
    // Runes do not stack: a second Time adds nothing.
    expect(runePoints(['Time', 'Time', 'Power'])).toBe(runePoints(['Time', 'Power']));
  });

  it('keeps a reward of 3 div or more whatever the runes', () => {
    const divines = row('Divine Orb', 3, 240), opulent = row('Greater Chaos Orb', 3, 45);
    expect(pickRemnant([opulent, divines], 10)).toMatchObject({ best: divines, why: 'value' });
  });

  it('rushes Opulent over a better reward under 3 div, and ends on an Opulent row of 8 runes or more', () => {
    const opulent = row('Greater Chaos Orb', 3, 45), divines = row('Divine Orb', 2, 160);
    expect(pickRemnant([divines, opulent], 10)).toMatchObject({ best: opulent, why: 'opulent', end: false });
    const long = row('Perfect Orb of Transmutation', 3, 30);
    expect(pickRemnant([opulent, long], 10)).toMatchObject({ best: long, why: 'opulent', end: true });
  });

  it('weighs a good reward against runes: 1 div is about an A rune', () => {
    // Uhtred's Saga (Time, Ward) at 2 div beats Olroth's Saga (Power, Time) at 15 ex.
    const olroth = row("Olroth's Saga", 1, 15), uhtred = row("Uhtred's Saga", 1, 160);
    expect(pickRemnant([olroth, uhtred], 10).best).toBe(uhtred);
    expect(pickRemnant([olroth, row("Uhtred's Saga", 1, 40)], 10).best).toBe(olroth);
  });

  it('does not reroll a short Remnant with a good purple rune, nor one with 6 runes', () => {
    const junk = [row('Masterwork Rune', 1, 5), row('Warding Rune of Obsession', 1, 2)];
    expect(pickRemnant(junk, 10).skip).toBe(true);
    const chaos = row('Chaos Orb', 3, 1);
    expect(pickRemnant([...junk, chaos], 10)).toMatchObject({ best: chaos, skip: false });
    expect(pickRemnant([...junk, row('Blazing Flux', 1, 3)], 10).skip).toBe(false);
    // A reward worth the threshold is worth running even then.
    expect(pickRemnant([row('Masterwork Rune', 1, 39)], 10).skip).toBe(false);
  });

  it('names a late pick of 7 runes or more when the early one is shorter', () => {
    const voidFlux = row('Void Flux', 1, 10), alloy = row('Celestial Alloy', 1, 20);
    const p = pickRemnant([alloy, voidFlux], 10);
    expect(p).toMatchObject({ best: voidFlux, late: alloy, why: 'runes' });
    // A 7-rune row picked early anyway: no second pick.
    expect(pickRemnant([row('Astrid\'s Creativity', 1, 10), alloy], 10).late).toBeUndefined();
  });

  it('picks by price alone when runes are turned off', () => {
    const opulent = row('Greater Chaos Orb', 3, 45), divines = row('Divine Orb', 2, 160);
    expect(pickRemnant([divines, opulent], 10, 80, false)).toMatchObject({ best: divines, why: 'price', skip: false, end: false });
    const junk = [row('Masterwork Rune', 1, 5), row('Warding Rune of Obsession', 1, 2)];
    expect(pickRemnant(junk, 10, 80, false)).toMatchObject({ why: 'price', skip: true });
    expect(pickRemnant([row('Void Flux', 1, 10), row('Celestial Alloy', 1, 20)], 10, 80, false).late).toBeUndefined();
  });

  it('reads the runes of a reward that has no price', () => {
    const r = readRemnantRewards([{ text: 'lx Very Rare Unique item', x: 500, y: 0, w: 260, h: 25 }, { text: "1x Uhtred's Saga", x: 560, y: 60, w: 200, h: 25 }], prices());
    expect(r[0]).toMatchObject({ known: false, name: 'Very Rare Unique item' });
    expect(r[0].runes).toHaveLength(9);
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

  it('finds a panel drawn bright, its page and the gaps between cards of the cards\' colour', () => {
    // 2000x1113, December 2026: 6 cards (three of two rows: runes, then the reward) from row 28 to 115, the page under
    // them nearly as light as the cards; the whole capture brighter than usual.
    const r = findRemnantPanel(fixture('panel-7'))!;
    // The last card starts with two highlighted runes: it joins the stack as the band just below it.
    expect(r.cards).toBeGreaterThanOrEqual(5);
    expect(r.x).toBe(0);
    expect(r.y).toBeLessThanOrEqual(28);
    expect(r.y + r.h).toBeGreaterThan(115);
    expect(r.y + r.h).toBeLessThan(125);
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
    for (const name of ['panel-1', 'panel-2', 'panel-3', 'panel-4', 'panel-5', 'panel-6', 'panel-7']) expect(findRemnantPanel(look(fixture(name))), name).toBeDefined();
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
