// Scenario tests from two Fubgun crafting videos (Gemling +4 amulet, mirror Warmonger Bow), patch 0.5.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { apply, revealCandidates, type ItemMod, type ItemState } from '../src/index.ts';

const P = (id: string, extra: Partial<ItemMod> = {}): ItemMod => ({ id, side: game.mod(id).side as 'prefix', ...extra });
const pOf = (outs: { state: ItemState; p: number }[], f: (s: ItemState) => boolean) => outs.filter((o) => f(o.state)).reduce((a, o) => a + o.p, 0);
const has = (id: string) => (s: ItemState) => s.mods.some((m) => m.id === id);
const offered = (offers: { options: ItemState[]; p: number }[], f: (m: ItemMod) => boolean) =>
  offers.filter((o) => o.options.some((x) => x.mods.some(f))).reduce((a, o) => a + o.p, 0);

const bowBase = () => game.base('Warmonger Bow')!.id;
const amu = (mods: ItemMod[], extra: Partial<ItemState> = {}): ItemState => ({ base: game.base('Gold Amulet')!.id, pool: 'Amulets', ilvl: 82, rarity: 'rare', mods, ...extra });

describe('mirror bow', () => {
  it('weights quoted in the video', () => {
    const w = (id: string) => game.weightOf('Bows', id);
    expect(w('LocalIncreasedPhysicalDamagePercent8')).toBe(25); // "that 25 weight"
    expect(w('LocalIncreasedPhysicalDamagePercent7')).toBe(50); // "tier 2 is only twice the weight of tier one"
    expect(w('LocalAddedPhysicalDamage8')).toBe(2 * w('LocalAddedPhysicalDamage9'));
  });

  it('Ancient Jawbone + Abyssal Echoes for T1 flat phys: "should have hit this in like 40 jawbones"', () => {
    const bow: ItemState = { base: bowBase(), pool: 'Bows', ilvl: 82, rarity: 'rare', quality: 30, mods: [
      P('LocalIncreasedPhysicalDamagePercent8'), P('LocalIncreasedPhysicalDamagePercentAndAccuracyRating8'),
      P('LocalCriticalStrikeChance6', { fractured: true }), P('LocalCriticalMultiplier4'), P('LocalIncreasedAttackSpeed3')] };
    const veiled = apply(game, bow, { kind: 'desecrate', bone: 'ancient', omens: [] }).outcomes[0].state;
    const r = apply(game, veiled, { kind: 'reveal', omens: [] }, { samples: 20000, rng: seeded(7) });
    const look = offered(r.offers!, (m) => m.id === 'LocalAddedPhysicalDamage9');
    const perJawbone = 1 - (1 - look) ** 2; // Echoes: a second look
    expect(1 / perJawbone).toBeGreaterThan(30);
    expect(1 / perJawbone).toBeLessThan(55);
  });
});

describe('Gemling amulet', () => {
  const spirit = P('IncreasedSpirit5'), plus3 = P('GlobalSpellGemsLevel3', { fractured: true });

  it('Dextral Crystallisation + Essence of the Breach swaps the random suffix for the quality prefix', () => {
    const r = apply(game, amu([spirit, plus3, P('LightningResist5')]), { kind: 'essence', essence: 'Essence of the Breach', omens: ['dextral-crystallisation'] });
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0].state.mods.map((m) => m.id).sort()).toEqual(['EssenceBreach', 'GlobalSpellGemsLevel3', 'IncreasedSpirit5']);
  });

  it('40% life quality + Catalysing + Perfect Exalt: only T1/T2 flat or % life among life mods, far more likely than without', () => {
    const s = amu([spirit, P('EssenceBreach', { crafted: true }), plus3], { quality: 40, catalyst: ['life'] });
    const life = (x: ItemState) => x.mods.some((m) => /^(IncreasedLife|MaximumLifeIncrease)/.test(m.id));
    const plain = pOf(apply(game, s, { kind: 'exalt', strength: 'perfect', omens: ['sinistral-exaltation'] }).outcomes, life);
    const r = apply(game, s, { kind: 'exalt', strength: 'perfect', omens: ['sinistral-exaltation', 'catalysing-exaltation'] });
    const cat = pOf(r.outcomes, life);
    expect(cat).toBeGreaterThan(3 * plain);
    // "after exalting life, you either get a tier one or tier two"
    const lifeIds = new Set(r.outcomes.flatMap((o) => o.state.mods.map((m) => m.id)).filter((id) => /^(IncreasedLife|MaximumLifeIncrease)/.test(id)));
    for (const id of lifeIds) expect(game.tier('Amulets', id)!.tier).toBeLessThanOrEqual(2);
  });

  it('Whittling chaos removes the level-1 Breach mod', () => {
    const s = amu([spirit, P('MaximumLifeIncrease3'), P('EssenceBreach', { crafted: true }), plus3], { quality: 40 });
    const r = apply(game, s, { kind: 'chaos', strength: 'normal', omens: ['whittling'] });
    expect(pOf(r.outcomes, has('EssenceBreach'))).toBe(0);
    expect(pOf(r.outcomes, has('IncreasedSpirit5'))).toBeCloseTo(1);
  });

  it('fracture with three visible mods and a veiled one: "one in three"', () => {
    const s = amu([P('IncreasedSpirit5'), P('GlobalSpellGemsLevel3'), P('LightningResist5'),
      { id: '#veiled', side: 'suffix', desecrated: true, unrevealed: true, veil: { bone: 'preserved' } }]);
    const r = apply(game, s, { kind: 'fracture', omens: [] });
    expect(pOf(r.outcomes, (x) => x.mods.some((m) => m.id === 'GlobalSpellGemsLevel3' && !!m.fractured))).toBeCloseTo(1 / 3);
  });

  it('Blackblooded forces a Kurgal option and the quality-of-skills mod is one of them', () => {
    const fin = amu([spirit, P('MaximumLifeIncrease3'), P('EssenceGlobalDefences1', { crafted: true }), plus3, P('FireResist5')]);
    const st = apply(game, fin, { kind: 'desecrate', bone: 'preserved', omens: ['blackblooded', 'dextral-necromancy'] }).outcomes[0].state;
    const kurgal = revealCandidates(game, st)!.exclusive.filter((m) => m.lich === 'kurgal').map((m) => m.id);
    expect(kurgal).toContain('AbyssModAmuletKurgalSuffixQualityofAllSkills');
  });
});

function seeded(seed: number) {
  let a = seed;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
