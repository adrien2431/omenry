import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { parseItemText, resolveItem, qualityTip, qualityPerUse, qualityCurrency, GOALS, score, type ItemState } from '../src/index.ts';
import { MAGIC_MACE, RARE_CROSSBOW, RARE_BODY, RARE_RING } from './samples.ts';

const state = (txt: string) => resolveItem(game, parseItemText(txt)).state!;
const goal = (id: string) => GOALS.find((g) => g.id === id)!;

describe('quality tip', () => {
  it('per use falls with item level (20% on very low items, ~1.65% at 82)', () => {
    expect(qualityPerUse(5)).toBe(20);
    expect(qualityPerUse(32)).toBeCloseTo(10.03, 1);
    expect(qualityPerUse(82)).toBeCloseTo(1.65, 1);
    expect(qualityPerUse(100)).toBe(1);
  });

  it('weapon: whetstones to 20%, gain = DPS gained', () => {
    const s = state(MAGIC_MACE), b = game.base(s.base)!.props!;
    const t = qualityTip(game, s, goal('attack-dps'))!;
    expect(t).toMatchObject({ currency: "Blacksmith's Whetstone", uses: 2, to: 20 });
    expect(t.gain).toBeCloseTo((b.physMin! + b.physMax!) / 2 * b.aps! * 0.2, 6); // quality is 20% more physical damage
  });

  it('armour: scraps raise the defence score', () => {
    const body = { ...state(RARE_BODY), quality: 0 };
    const t = qualityTip(game, body, goal('defences'))!;
    expect(t.currency).toBe("Armourer's Scrap");
    expect(t.uses).toBe(Math.ceil(20 / qualityPerUse(80)));
    expect(t.gain).toBeGreaterThan(0.05 * score(game, body, goal('defences')));
  });

  it('nothing when maxed, corrupted, on jewellery, or without gain (wand quality only feeds its skill)', () => {
    expect(qualityTip(game, state(RARE_BODY), goal('defences'))).toBeUndefined(); // already 20%
    expect(qualityTip(game, { ...state(RARE_CROSSBOW), quality: 5 }, goal('attack-dps'))).toBeUndefined(); // corrupted
    expect(qualityTip(game, state(RARE_RING), goal('life-res'))).toBeUndefined();
    const wandBase = game.data.bases.find((b) => b.itemClass === 'Wand')!;
    const wand: ItemState = { base: wandBase.id, pool: wandBase.pool, ilvl: 80, rarity: 'normal', mods: [] };
    expect(qualityCurrency(game, wand)).toBe("Arcanist's Etcher");
    expect(qualityTip(game, wand, goal('spell'))).toBeUndefined();
  });
});
