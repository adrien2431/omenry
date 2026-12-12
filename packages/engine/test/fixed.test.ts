// Runes, implicits, enchants and unique mods count in the item stats (weapon DPS like the in-game tooltip).
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { parseItemText, resolveItem, totals, weaponDps, GOALS, score, type ItemState } from '../src/index.ts';
import { RARE_CROSSBOW, RARE_RING, RARE_BODY, RUNE_HAMMER, UNIQUE_RING } from './samples.ts';

const state = (txt: string) => resolveItem(game, parseItemText(txt)).state!;

describe('fixed stats', () => {
  // The samples are 0.5 copies; 1.0 rebalanced their bases, so the tooltip numbers come from the base's current stats.
  // 0.5 check against the real tooltip: Gemini Crossbow 28-112 at 1.6 APS showed 74-231 phys and 1.89 APS.
  it('crossbow: rune, enchant and implicit are read, DPS follows the tooltip formula', () => {
    const s = state(RARE_CROSSBOW);
    expect(s.fixed).toMatchObject({ 'local_physical_damage_+%': 18, 'elemental_damage_with_attack_skills_+%': 45, base_mana_gained_on_enemy_death: 30, base_number_of_crossbow_bolts: 1 });
    const b = game.base(s.base)!.props!;
    const d = weaponDps(game, s)!;
    expect(d.aps).toBeCloseTo(b.aps! * 1.18, 6); // 18% increased Attack Speed
    // added 24-51, 18% increased physical from the rune, 20% quality
    expect(d.phys / d.aps).toBeCloseTo(((b.physMin! + 24) + (b.physMax! + 51)) / 2 * 1.18 * 1.2, 6);
    expect(d.ele / d.aps).toBeCloseTo((10 + 273) / 2, 5);
    const noRune = weaponDps(game, { ...s, fixed: {} })!;
    expect(noRune.phys / noRune.aps).toBeCloseTo(d.phys / d.aps / 1.18, 6);
  });

  it('rune "Adds 7 to 11 Fire Damage" adds to weapon DPS', () => {
    const s = state(RUNE_HAMMER);
    expect(s.fixed).toEqual({ local_minimum_added_fire_damage: 7, local_maximum_added_fire_damage: 11 });
    const b = game.base(s.base)!.props!;
    const d = weaponDps(game, s)!;
    expect(d.ele).toBeCloseTo(9 * b.aps!, 6);
    expect(d.phys).toBeCloseTo((b.physMin! + b.physMax!) / 2 * 1.1 * b.aps!, 6); // 10% quality (0.5 tooltip: 66-80 on 60-73)
  });

  it('armour rune and ring implicit use the local / global stat as fits the item', () => {
    expect(state(RARE_BODY).fixed).toEqual({ 'local_armour_and_evasion_and_energy_shield_+%': 54 });
    const ring = state(RARE_RING);
    expect(ring.fixed).toEqual({ 'base_resist_all_elements_%': 8 });
    expect(totals(game, ring)['base_resist_all_elements_%']).toBe(8);
  });

  it('hybrid mod values follow the mod stat order, not the game line order', () => {
    const ring = state(RARE_RING);
    // the game prints "8% increased Mana Regeneration Rate" before "5% increased Light Radius"; the stats are light radius first
    expect(ring.mods.find((m) => m.id === 'LightRadiusAndManaRegeneration1')!.values).toEqual([5, 8]);
    expect(totals(game, ring)).toMatchObject({ 'light_radius_+%': 5, 'mana_regeneration_rate_+%': 8 });
  });

  it('unique mods land in fixed, per-second regen in per-minute stat units', () => {
    const s = state(UNIQUE_RING);
    expect(s.unique).toBe(true);
    expect(s.fixed).toMatchObject({ base_life_regeneration_rate_per_minute: 180, 'base_chaos_damage_resistance_%': 17 });
    const lr = GOALS.find((g) => g.id === 'life-res')!;
    expect(score(game, s, lr)).toBeCloseTo(17 * 1.5 + 3 * 0.3, 6);
  });
});

describe('catalyst quality', () => {
  const amu = (mods: ItemState['mods'], extra: Partial<ItemState> = {}): ItemState => ({ base: game.base('Gold Amulet')!.id, pool: 'Amulets', ilvl: 82, rarity: 'rare', mods, ...extra });
  const st = game.mod('IncreasedLife8').stats[0], mid = (st.min + st.max) / 2;
  const life = { id: 'IncreasedLife8', side: 'prefix' as const }, res = { id: 'FireResist8', side: 'suffix' as const };

  it('scales mods with the catalyst tag', () => {
    const t = totals(game, amu([life, res], { quality: 20, catalyst: ['life'] }));
    expect(t.base_maximum_life).toBeCloseTo(mid * 1.2, 6);
    expect(t['base_fire_damage_resistance_%']).toBe(43); // no life tag
    expect(totals(game, amu([life], { quality: 20 })).base_maximum_life).toBe(mid); // quality without catalyst tags
  });

  it('values copied from the game are already boosted', () => {
    expect(totals(game, amu([{ ...life, values: [130] }], { quality: 20, catalyst: ['life'] })).base_maximum_life).toBe(130);
  });
});
