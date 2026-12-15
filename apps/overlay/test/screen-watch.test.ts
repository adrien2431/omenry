// The screen watcher on recorded captures, with the Runic Remnant scanner: it reads a panel once it has settled, not
// again while it stays the same, hides its marks while it scrolls and lets go when it closes.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { emptyPrices, RECIPES, recipeKey, type OcrLine, type Pixels, type Rect, type WellReading } from '@omenry/engine';
import { ScreenWatcher } from '../src/main/screen-watch.ts';
import { remnantMarks, remnantScanner } from '../src/main/scanners/remnant.ts';
import { wellMarks, wellScanner } from '../src/main/scanners/well.ts';
import type { Mark } from '../src/shared/types.ts';

const DIR = fileURLToPath(new URL('../../../packages/engine/test/fixtures/screen/', import.meta.url));
const capture = (name: string): Pixels => {
  const file = readdirSync(DIR).find((f) => f.startsWith(`${name}.`))!;
  const [, w, h] = /\.(\d+)x(\d+)\./.exec(file)!;
  return { data: gunzipSync(readFileSync(DIR + file)), width: Number(w), height: Number(h), channels: 3 };
};

const prices = () => {
  const p = emptyPrices();
  Object.assign(p.ex, { "Uhtred's Saga": 39.81, "Artificer's Orb": 1.14 });
  return p;
};

/** A game window at x 100, 4000 physical pixels wide at 2 pixels per DIP; the Remnant looks at its left half. */
function watcher(frames: string[], on = () => true) {
  const drawn: { id: string; marks: Mark[] }[] = [];
  const ocr: { r: Rect; scale: number }[] = [];
  let i = 0;
  const w = new ScreenWatcher({
    game: () => ({ rect: { x: 100, y: 0, w: 4000, h: 2240 }, k: 2 }),
    grab: async () => capture(frames[Math.min(i++, frames.length - 1)]),
    ocr: async (r, { scale }) => { ocr.push({ r, scale }); return [{ text: '1x Uhtred’s Saga', x: 10, y: 20, w: 200, h: 30 }]; },
    draw: (id, marks) => drawn.push({ id, marks }),
    log: () => undefined,
  }, [remnantScanner(() => ({ on: on(), minEx: 10, prices: prices(), overrides: {} }))]);
  return { w, drawn, ocr };
}

describe('screen watcher', () => {
  it('reads a panel once it holds still, once, and lets go when it closes', async () => {
    const { w, drawn, ocr } = watcher(['world-1', 'panel-1', 'panel-1', 'panel-1', 'panel-1', 'world-1']);
    for (let k = 0; k < 6; k++) await w.step();
    expect(drawn.map((d) => d.marks.length > 0)).toEqual([true, false]);
    expect(ocr).toHaveLength(1);
    // The OCR box is the panel in physical pixels (capture scale 2000 / 200 = 10, from x 100), read 2x larger.
    expect(ocr[0].r.x).toBe(100);
    expect(ocr[0].r.w).toBeGreaterThan(1000);
    expect(ocr[0].r.w).toBeLessThan(2000);
    expect(ocr[0].scale).toBe(2);
    // Marks are in window DIP: the reward line at (box + 10 - 100) / 2.
    const frame = drawn[0].marks.find((m) => m.kind === 'frame');
    expect(frame).toMatchObject({ tone: 'good', box: { x: (ocr[0].r.x + 10 - 100) / 2 - 12 } });
  });

  it('hides the marks while the panel changes, then reads the new one', async () => {
    const { w, drawn, ocr } = watcher(['panel-2', 'panel-2', 'panel-3', 'panel-3', 'panel-3']);
    for (let k = 0; k < 5; k++) await w.step();
    expect(drawn.map((d) => d.marks.length > 0)).toEqual([true, false, true]);
    expect(ocr).toHaveLength(2);
  });

  it('draws the marks again when the panel comes back as it was read', async () => {
    // A tooltip over the cards for a moment: the marks hide, then show again.
    const { w, drawn, ocr } = watcher(['panel-2', 'panel-2', 'panel-3', 'panel-2', 'panel-2']);
    for (let k = 0; k < 5; k++) await w.step();
    expect(drawn.map((d) => d.marks.length > 0)).toEqual([true, false, true]);
    expect(ocr).toHaveLength(2);
  });

  it('draws nothing once the game is gone, even from a read on its way', async () => {
    let finish!: () => void;
    const drawn: Mark[][] = [];
    const w = new ScreenWatcher({
      game: () => ({ rect: { x: 0, y: 0, w: 4000, h: 2240 }, k: 2 }),
      grab: async () => capture('panel-4'),
      ocr: () => new Promise((r) => { finish = () => r([{ text: '1x Uhtred’s Saga', x: 10, y: 20, w: 200, h: 30 }]); }),
      draw: (_id, marks) => drawn.push(marks),
      log: () => undefined,
    }, [remnantScanner(() => ({ on: true, minEx: 10, prices: prices(), overrides: {} }))]);
    await w.step();
    const step = w.step();
    await new Promise((r) => setTimeout(r, 0));
    w.forgetAll();
    finish();
    await step;
    expect(drawn.flat()).toEqual([]);
  });

  it('on a window wider than 16:9, looks at the left of the 16:9 frame the game docks the panel in', async () => {
    const grabs: { r: Rect; width: number }[] = [];
    const w = new ScreenWatcher({
      game: () => ({ rect: { x: 0, y: 0, w: 5120, h: 1440 }, k: 1 }),
      grab: async (r, width) => { grabs.push({ r, width }); return capture('world-1'); },
      ocr: async () => [],
      draw: () => undefined,
      log: () => undefined,
    }, [remnantScanner(() => ({ on: true, minEx: 10, prices: prices(), overrides: {} }))]);
    await w.step();
    expect(grabs).toEqual([{ r: { x: 0, y: 0, w: 1280, h: 1440 }, width: 200 }]);
  });

  it('never reads game scenes', async () => {
    const { w, drawn, ocr } = watcher(['world-1', 'world-2', 'world-3', 'world-4', 'world-5']);
    for (let k = 0; k < 5; k++) await w.step();
    expect(drawn).toEqual([]);
    expect(ocr).toHaveLength(0);
  });

  it('clears the marks of a scanner turned off', async () => {
    let on = true;
    const { w, drawn } = watcher(['panel-4'], () => on);
    // The first capture has nothing to compare with: the panel may still be opening.
    await w.step();
    await w.step();
    on = false;
    w.update(false);
    expect(drawn.map((d) => d.marks.length > 0)).toEqual([true, false]);
  });
});

describe('remnant marks', () => {
  const line = (text: string, y: number): OcrLine => ({ text, x: 300, y, w: 200, h: 20 });

  const saga = { line: line("1x Uhtred's Saga", 100), count: 1, name: "Uhtred's Saga", known: true, each: 39.81, value: 39.81 };
  const orbs = { line: line("3x Artificer's Orb", 140), count: 3, name: "Artificer's Orb", known: true, each: 1.14, value: 3.42 };

  it('frames the reward to take and prices every row', () => {
    const marks = remnantMarks([saga, orbs], { minEx: 10, prices: prices() });
    expect(marks.filter((m) => m.kind === 'frame')).toEqual([{ kind: 'frame', tone: 'good', box: { x: 288, y: 94, w: 218, h: 32 } }]);
    expect(marks.filter((m) => m.kind === 'tag').map((m) => m.kind === 'tag' && [m.tone, m.parts.map((x) => x.text).join(' ')])).toEqual([
      ['good', 'Take 40 ex'], ['plain', '3.4 ex 3 × 1.1 ex'],
    ]);
    expect(marks.some((m) => m.kind === 'sign')).toBe(false);
  });

  it('picks nothing while a reward has no price: it may be the best', () => {
    const marks = remnantMarks([saga, orbs, { line: line('1x Mystery', 180), count: 1, name: 'Mystery', known: false }], { minEx: 10, prices: prices() });
    expect(marks.some((m) => m.kind === 'frame')).toBe(false);
    expect(marks.filter((m) => m.kind === 'tag').map((m) => m.kind === 'tag' && [m.tone, m.parts.map((x) => x.text).join(' ')])).toEqual([
      ['plain', '40 ex'], ['plain', '3.4 ex 3 × 1.1 ex'], ['muted', 'no price'],
    ]);
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ tone: 'plain', title: 'No pick', text: 'No price for Mystery.' });
  });

  it('says skip when even the best reward is worth too little', () => {
    const marks = remnantMarks([{ line: line("3x Artificer's Orb", 140), count: 3, name: "Artificer's Orb", known: true, each: 1.14, value: 3.42 }], { minEx: 10, prices: prices() });
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ tone: 'bad', title: 'Skip', text: "Best: Artificer's Orb 3.4 ex, under 10 ex" });
    expect(marks.some((m) => m.kind === 'frame')).toBe(false);
  });

  /** A row with the runes of its recipe. */
  const runed = (name: string, value: number, y: number) =>
    ({ line: line(`1x ${name}`, y), count: 1, name, known: true, each: value, value, runes: RECIPES.get(recipeKey(name, 1))!.runes });
  const tags = (marks: Mark[]) => marks.flatMap((m) => m.kind === 'tag' ? [m.parts.map((x) => x.tier ? `[${x.tier} ${x.text}]` : x.text).join(' ')] : []);

  it('names the runes that matter on each row, best tier first', () => {
    const marks = remnantMarks([runed("Olroth's Saga", 15, 100), runed("Uhtred's Saga", 40, 140)], { minEx: 10, prices: prices() });
    expect(tags(marks)).toEqual(['Take 15 ex 6 runes [S Power] [A Time] +4', '40 ex 6 runes [A Time] +5']);
  });

  it('frames an early and a late pick when the best runes are on a short row', () => {
    const marks = remnantMarks([runed('Celestial Alloy', 20, 100), runed('Void Flux', 10, 140)], { minEx: 10, prices: prices() });
    expect(marks.filter((m) => m.kind === 'frame').map((m) => m.kind === 'frame' && m.tone)).toEqual(['plain', 'good']);
    expect(tags(marks)[0]).toMatch(/^Late 20 ex 7 runes \[S Power\] \[A Rebirth\]/);
    expect(tags(marks)[1]).toMatch(/^Early 10 ex 6 runes \[S Power\] \[S Death\] \[A Time\]/);
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ title: 'Early or late?' });
  });

  it('says reroll for a short Remnant without a good purple rune', () => {
    const marks = remnantMarks([runed('Masterwork Rune', 5, 100), runed('Warding Rune of Obsession', 2, 140)], { minEx: 10, prices: prices() });
    expect(marks.some((m) => m.kind === 'frame')).toBe(false);
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ tone: 'bad', title: 'Reroll', text: '5 runes at most, no good purple rune. Best: Masterwork Rune 5.0 ex.' });
  });

  it('shows Opulent and says the expedition can end on an 8-rune Opulent row', () => {
    const marks = remnantMarks([runed("Katla's Gloom", 18, 100), runed("Olroth's Saga", 15, 140)], { minEx: 10, prices: prices() });
    expect(tags(marks)[0]).toBe('Take 18 ex 8 runes [SS Opulent] [S Bond] [S Death] [S Power] [A Rebirth] +3 end here');
  });

  it('picks by price and hides the runes when the settings say so', () => {
    const rows = [runed("Katla's Gloom", 18, 100), runed("Olroth's Saga", 25, 140)];
    expect(tags(remnantMarks(rows, { minEx: 10, prices: prices(), byRunes: false, showRunes: false }))).toEqual(['18 ex', 'Take 25 ex']);
    // Price pick, runes still shown: no "end here", which only an Opulent pick says.
    expect(tags(remnantMarks(rows, { minEx: 10, prices: prices(), byRunes: false }))[1]).toBe('Take 25 ex 6 runes [S Power] [A Time] +4');
    const junk = [runed('Masterwork Rune', 5, 100), runed('Warding Rune of Obsession', 2, 140)];
    expect(remnantMarks(junk, { minEx: 10, prices: prices(), byRunes: false }).find((m) => m.kind === 'sign')).toMatchObject({ title: 'Skip' });
  });
});

// The Well of Souls on a 3840x2160 window at 1.5 pixels per DIP: found by its title, then read where it is.
const TITLE: OcrLine = { text: 'THE WELL OF SOULS', x: 1108, y: 430, w: 292, h: 28 };
const OPTIONS: OcrLine[] = [
  { text: '25% REDUCED ATTRIBUTE REQUIREMENTS', x: 926, y: 1048, w: 662, h: 34 },
  { text: '+33% TO LIGHTNING RESISTANCE', x: 992, y: 1372, w: 528, h: 32 },
];
const CONFIRM: OcrLine = { text: 'CONFIRM', x: 1176, y: 1560, w: 158, h: 24 };
const REVEAL: OcrLine = { text: 'REVEAL', x: 1186, y: 1560, w: 138, h: 24 };
const READING: WellReading = {
  basis: 'class', copied: 'none', classes: ['Body Armour'], goal: { id: 'defences', label: 'Defences' }, best: 1,
  choices: [
    { lines: [], text: '', mod: { id: 'ReducedLocalAttributeRequirements3', affix: 'of the Talented', text: '' }, tier: { best: 3, worst: 3, of: 5 }, gain: 0 },
    { lines: [], text: '', mod: { id: 'LightningResist6', affix: 'of the Maelstrom', text: '' }, tier: { best: 3, worst: 3, of: 8 }, roll: { value: 33, min: 31, max: 35 }, gain: 39.6 },
  ],
};

function wellWatcher(frames: string[]) {
  const drawn: Mark[][] = [];
  const ocr: { r: Rect; scale: number }[] = [];
  // What the panel shows: its options, an item not yet revealed, or nothing (closed).
  let i = 0, shows: 'options' | 'reveal' | 'closed' = 'options', clock = 0;
  const w = new ScreenWatcher({
    game: () => ({ rect: { x: 0, y: 0, w: 3840, h: 2160 }, k: 1.5 }),
    grab: async () => capture(frames[Math.min(i++, frames.length - 1)]),
    // The search (half size) finds the title; the read of the panel gives it with the options, relative to the box.
    ocr: async (r, { scale }) => {
      ocr.push({ r, scale });
      if (shows === 'closed') return [];
      const rel = (l: OcrLine) => ({ ...l, x: l.x - r.x, y: l.y - r.y });
      return scale < 1 ? [TITLE] : (shows === 'options' ? [TITLE, ...OPTIONS, CONFIRM] : [TITLE, REVEAL]).map(rel);
    },
    draw: (_id, marks) => drawn.push(marks),
    log: () => undefined,
  }, [wellScanner({ on: () => true, rate: async (panel) => ({ ...READING, choices: READING.choices.map((c, k) => ({ ...c, lines: panel.options[k] })) }) })], () => (clock += 1000));
  return { w, drawn, ocr, show: (what: typeof shows) => { shows = what; } };
}

describe('screen watcher, panel spotted by its title', () => {
  it('searches a 1080p window at its own size: a smaller title would not read', async () => {
    const scales: number[] = [];
    const w = new ScreenWatcher({
      game: () => ({ rect: { x: 0, y: 0, w: 1920, h: 1080 }, k: 1 }),
      grab: async () => capture('world-4'),
      ocr: async (_r, { scale, keep }) => { scales.push(scale); expect(keep).toBe(false); return []; },
      draw: () => undefined,
      log: () => undefined,
    }, [wellScanner({ on: () => true, rate: async () => undefined })]);
    for (let k = 0; k < 2; k++) await w.step();
    expect(scales).toEqual([1]);
  });

  it('searches the whole window at half size, then reads the panel around the title, larger', async () => {
    const { w, drawn, ocr } = wellWatcher(['well-1']);
    for (let k = 0; k < 4; k++) await w.step();
    expect(ocr.map((o) => o.scale)).toEqual([0.5, 2]);
    // The search: the top half of the window, where the title is, read at 1920 wide.
    expect(ocr[0].r).toEqual({ x: 0, y: 0, w: 3840, h: 1080 });
    // The panel: 2.1 title widths each side of its centre, from just above it to 4.3 widths down.
    const read = ocr[1].r;
    expect(read.x).toBeLessThan(TITLE.x + TITLE.w / 2 - 1.8 * TITLE.w);
    expect(read.x + read.w).toBeGreaterThan(TITLE.x + TITLE.w / 2 + 1.8 * TITLE.w);
    expect(read.y).toBeLessThan(TITLE.y);
    expect(read.y + read.h).toBeGreaterThan(OPTIONS[1].y + OPTIONS[1].h);
    // Marks in window DIP (physical / 1.5): the lightning resistance framed, both options tiered.
    expect(drawn).toHaveLength(1);
    const frame = drawn[0].find((m) => m.kind === 'frame');
    expect(frame?.kind === 'frame' && frame.box.y).toBeCloseTo(OPTIONS[1].y / 1.5 - 6, 0);
    expect(drawn[0].filter((m) => m.kind === 'tag').map((m) => m.kind === 'tag' && m.parts.map((p) => p.text).join(' '))).toEqual([
      'T3 of 5', 'Take T3 of 8 33 (31–35) best for Defences on every base',
    ]);
  });

  it('lets go when the panel closes, and looks for the title again', async () => {
    const { w, drawn, ocr, show } = wellWatcher(['well-1', 'well-1', 'well-1', 'world-4', 'world-4', 'world-4', 'world-4']);
    for (let k = 0; k < 3; k++) await w.step();
    show('closed');
    for (let k = 0; k < 4; k++) await w.step();
    expect(drawn.map((d) => d.length > 0)).toEqual([true, false]);
    // After the close: one read of the panel (nothing there), then searches of the whole window again.
    expect(ocr.map((o) => o.scale)).toEqual([0.5, 2, 2, 0.5]);
  });

  it('marks nothing until the item is revealed, and keeps the panel meanwhile', async () => {
    const { w, drawn, ocr, show } = wellWatcher(['well-1', 'well-1', 'world-4', 'world-4', 'world-4']);
    show('reveal');
    for (let k = 0; k < 2; k++) await w.step();
    expect(drawn.flat()).toEqual([]);
    // Revealed: the picture changes, the panel already known is read again (no new search) and marked.
    show('options');
    for (let k = 0; k < 3; k++) await w.step();
    expect(ocr.map((o) => o.scale)).toEqual([0.5, 2, 2]);
    expect(drawn.at(-1)!.some((m) => m.kind === 'frame')).toBe(true);
  });
});

describe('well marks', () => {
  const panel = { title: { ...TITLE, y: 100 }, options: [[OPTIONS[0]], [OPTIONS[1]]] };
  const value = { panel, reading: { ...READING, choices: READING.choices.map((c, k) => ({ ...c, lines: panel.options[k] })) } };

  it('marks the exclusive desecrated option and its roll', () => {
    const v = { ...value, reading: { ...value.reading, best: undefined, note: 'Equal for this goal.', choices: [
      { ...value.reading.choices[0], tier: undefined, exclusive: { lich: 'amanamu' }, roll: { value: 35, min: 25, max: 35 } }, value.reading.choices[1],
    ] } };
    const marks = wellMarks(v);
    expect(marks.find((m) => m.kind === 'tag')).toMatchObject({ parts: [{ text: 'Desecrated' }, { text: 'Amanamu' }, { text: '35 (25–35)' }] });
    expect(marks.some((m) => m.kind === 'frame')).toBe(false);
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ title: 'No pick', text: 'Equal for this goal. Goal: Defences.' });
  });

  it('says when the copied item is another one', () => {
    const marks = wellMarks({ ...value, reading: { ...value.reading, best: undefined, copied: 'other', note: undefined, goal: undefined } });
    expect(marks.find((m) => m.kind === 'sign')).toMatchObject({ text: 'The copied item is not the one in the Well.' });
  });
});
