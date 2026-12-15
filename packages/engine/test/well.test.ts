// Well of Souls: the options read on screen, matched against the game data (PoE2 1.0).
import { describe, expect, it } from 'vitest';
import { defaultGoal, GOALS, rateWellOptions, readWellPanel, VEILED, type ItemState, type OcrLine } from '../src/index.ts';
import { game } from './load.ts';

// Windows OCR (read 2x larger) of a 1337x1392 screenshot of the panel on a body armour, December 2026.
const LINES: OcrLine[] = [
  { text: 'THE WELL OF SOULS', x: 508, y: 124, w: 294, h: 38 },
  { text: '25% REDUCED ATTRIBUTE REQUIREMENTS', x: 326, y: 743, w: 661, h: 33 },
  { text: '35% REDUCED EFFECT OF CURSES ON YOU', x: 330, y: 905, w: 651, h: 31 },
  { text: '+33% TO LIGHTNING RESISTANCE', x: 392, y: 1067, w: 528, h: 31 },
  { text: 'CONFIRM', x: 576, y: 1206, w: 158, h: 23 },
];
const panel = readWellPanel(LINES)!;
const goal = (s: ItemState) => defaultGoal(game, s);

/** A rare robe whose suffix is still unrevealed. */
const robe = (pool = 'Body_Armours_int', base = 'Metadata/Items/Armours/BodyArmours/FourBodyInt5'): ItemState => ({
  base, pool, ilvl: 80, rarity: 'rare',
  mods: [{ id: VEILED, side: 'suffix', desecrated: true, unrevealed: true, veil: { bone: 'preserved' } }],
});

describe('well of souls', () => {
  it('reads the three options under the title, not the title or the button', () => {
    expect(panel.title.text).toBe('THE WELL OF SOULS');
    expect(panel.options.map((o) => o.map((l) => l.text))).toEqual([
      ['25% REDUCED ATTRIBUTE REQUIREMENTS'], ['35% REDUCED EFFECT OF CURSES ON YOU'], ['+33% TO LIGHTNING RESISTANCE'],
    ]);
  });

  it('keeps the two lines of one option together, and drops text off the panel', () => {
    const p = readWellPanel([
      ...LINES.slice(0, 2),
      { text: '+(41-45) TO ARMOUR', x: 520, y: 890, w: 270, h: 31 },
      { text: '+(20-24) TO MAXIMUM ENERGY SHIELD', x: 400, y: 926, w: 510, h: 31 },
      { text: 'Hello from chat 12', x: 20, y: 1000, w: 300, h: 25 },
      LINES[4],
    ])!;
    expect(p.options.map((o) => o.length)).toEqual([1, 2]);
  });

  it('takes only the panel title for the title, never the words in a chat line', () => {
    expect(readWellPanel([{ text: '#Exile42: anyone selling well of souls?', x: 20, y: 120, w: 400, h: 25 }, ...LINES.slice(1)])).toBeUndefined();
    expect(readWellPanel([{ ...LINES[0], text: 'WTB WELL OF SOULS CARRY' }, ...LINES.slice(1)])).toBeUndefined();
    // Read on a 4K screen: marks of the frame before the title.
    expect(readWellPanel([{ ...LINES[0], text: "it' THE WELL OF SOULS" }, ...LINES.slice(1)])?.options).toHaveLength(3);
  });

  it('offers no option before the game does: an empty slot, or an item not yet revealed', () => {
    const help = { text: 'Place an item with an Unrevealed Desecrated Modifier into the slot to reveal its options,', x: 330, y: 700, w: 650, h: 25 };
    const reveal = { text: 'REVEAL', x: 586, y: 1206, w: 138, h: 23 };
    expect(readWellPanel([LINES[0], help, reveal])).toEqual({ title: LINES[0], options: [] });
    expect(readWellPanel([LINES[0], reveal])).toEqual({ title: LINES[0], options: [] });
    expect(readWellPanel(LINES.slice(1))).toBeUndefined();
  });

  it('tells each option apart on every item that can offer all three: tier, roll, the exclusive one', () => {
    const r = rateWellOptions(game, panel, undefined, goal);
    expect(r.basis).toBe('class');
    expect(r.copied).toBe('none');
    // The curse modifier rolls on body armours and shields only; their tiers agree.
    expect(r.classes.sort()).toEqual(['Body Armour', 'Buckler', 'CrestShield', 'Targe', 'TowerShield']);
    const [attr, curse, light] = r.choices;
    expect(attr).toMatchObject({ mod: { id: 'ReducedLocalAttributeRequirements3' }, tier: { best: 3, worst: 3, of: 5 } });
    expect(attr.roll).toBeUndefined(); // a fixed 25%
    expect(curse).toMatchObject({ mod: { id: 'AbyssModBodyShieldAmanamuSuffixReducedCursedEffectSelf' }, exclusive: { lich: 'amanamu' }, roll: { value: 35, min: 25, max: 35 } });
    expect(curse.tier).toBeUndefined();
    expect(light).toMatchObject({ mod: { id: 'LightningResist6' }, tier: { best: 3, worst: 3, of: 8 }, roll: { value: 33, min: 31, max: 35 } });
  });

  it('picks the lightning resistance for the Defences goal on every base', () => {
    const r = rateWellOptions(game, panel, undefined, goal);
    expect(r.goal?.id).toBe('defences');
    expect(r.best).toBe(2);
    expect(r.choices[2].gain).toBeCloseTo(33 * 1.2, 6);
    expect(r.choices[0].gain).toBe(0);
  });

  it('judges on the copied item when it is the one in the Well', () => {
    const r = rateWellOptions(game, panel, robe(), goal);
    expect(r.basis).toBe('item');
    expect(r.copied).toBe('used');
    expect(r.best).toBe(2);
  });

  it('ignores a copied item that has nothing to reveal', () => {
    const r = rateWellOptions(game, panel, { ...robe(), mods: [] }, goal);
    expect(r).toMatchObject({ basis: 'class', copied: 'other', best: 2 });
  });

  it('makes no pick when the goal values none of them', () => {
    const spell = GOALS.find((g) => g.id === 'spell')!;
    const r = rateWellOptions(game, { ...panel, options: panel.options.slice(0, 2) }, undefined, () => spell);
    expect(r.best).toBeUndefined();
    expect(r.note).toBe('None of them adds to this goal.');
  });

  it('says so when an option is no modifier it knows, and picks nothing', () => {
    const r = rateWellOptions(game, { ...panel, options: [...panel.options.slice(0, 2), [{ text: '+33% TO LIGHTNlNG RESISTANCE AND MORE', x: 0, y: 0, w: 1, h: 1 }]] }, undefined, goal);
    expect(r.best).toBeUndefined();
    expect(r.note).toBe('Omenry cannot tell which modifiers these are.');
  });

  it('reads through an OCR slip in a letter, never in a number', () => {
    const slip = (text: string) => rateWellOptions(game, { ...panel, options: [[{ text, x: 0, y: 0, w: 1, h: 1 }]] }, undefined, goal).choices[0];
    expect(slip('+33% TO LIGHTNlNG RESISTANCE').mod?.id).toBe('LightningResist6');
    expect(slip('•33% TO LIGHTNING RESISTANCE').mod?.id).toBe('LightningResist6');
    // 38 is a T2 roll: a misread number gives another tier, so it must match exactly what is shown.
    expect(slip('+38% TO LIGHTNING RESISTANCE').tier).toMatchObject({ best: 2 });
  });
});
