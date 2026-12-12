// Path of Exile 2 1.0 (patch notes of 2026-12-08, game data 1.0.0.2.4). See docs/1.0-update.md.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { GOALS, defaultGoal, isArmourClass, isArmourPool, parseItemText, resolveItem, score, weaponDps, type ItemState } from '../src/index.ts';

const wand = (header: string, affix: string, line: string) => [
  'Item Class: Wands', 'Rarity: Rare', 'Doom Song', 'Withered Wand', '--------', 'Item Level: 80', '--------',
  `{ ${header} "${affix}" (Tier: 1) — Caster, Gem }`, line,
  '{ Prefix Modifier "Mystic" (Tier: 1) }', '+50(45-50) to maximum Mana', '',
].join('\n');

describe('1.0 wand spell levels', () => {
  it('a spell level prefix resolves with no warning', () => {
    const r = resolveItem(game, parseItemText(wand('Prefix Modifier', "Sorceror's", '+3 to Level of all Spell Skills')));
    expect(r.state!.mods.some((x) => x.id === 'GlobalSpellGemsLevelWeaponPrefix3' && x.side === 'prefix')).toBe(true);
    expect(r.unmatched).toEqual([]);
    expect(r.warnings.some((w) => /changed side/.test(w))).toBe(false);
  });

  it("an affix name two prefixes share (Mage's: +1 spell levels, or more spell damage and mana) is told apart by the text", () => {
    const r = resolveItem(game, parseItemText(wand('Prefix Modifier', "Mage's", '+1 to Level of all Spell Skills')));
    expect(r.state!.mods.some((x) => x.id === 'GlobalSpellGemsLevelWeaponPrefix1')).toBe(true);
  });

  it('a 0.5 wand kept in Standard (spell levels as a suffix) is still read, with a warning', () => {
    const r = resolveItem(game, parseItemText(wand('Suffix Modifier', 'of the Wizard', '+3 to Level of all Spell Skills')));
    const m = r.state!.mods.find((x) => x.id === 'GlobalSpellGemsLevelWeaponPrefix3');
    expect(m).toBeDefined();
    expect(m!.side).toBe('suffix');
    expect(r.warnings.some((w) => /changed side since the game data/.test(w))).toBe(true);
  });

  it('"% more Spell Damage" counts on the spell goal', () => {
    const r = resolveItem(game, parseItemText(wand('Prefix Modifier', 'Runic', '55(52-57)% more Spell Damage')));
    expect(r.unmatched).toEqual([]);
    expect(defaultGoal(game, r.state!).id).toBe('spell');
    expect(score(game, r.state!, defaultGoal(game, r.state!))).toBeGreaterThan(55);
  });

  it('a base the data does not list says so, with the data patch', () => {
    const txt = ['Item Class: One Hand Swords', 'Rarity: Rare', 'Grim Edge', 'Zzyzx Edge (made up)', '--------', 'Item Level: 80', ''].join('\n');
    const r = resolveItem(game, parseItemText(txt));
    expect(r.state).toBeUndefined();
    const patch = game.data.meta.patch;
    expect(r.warnings[0]).toBe(`Unknown base type "Zzyzx Edge (made up)": not in the game data${patch ? ` (patch ${patch})` : ''} yet, or not an English client.`);
  });
});

describe('1.0 shield classes', () => {
  it('Tower Shields, Crest Shields and Targes are armour, as are their pools under either name', () => {
    for (const c of ['Shield', 'Tower Shields', 'Crest Shields', 'Targes', 'Targe', 'Bucklers', 'Tower Shield']) expect(isArmourClass(c), c).toBe(true);
    for (const p of ['Shields_str', 'Tower_Shields', 'Crest_Shields', 'Targes', 'Bucklers']) expect(isArmourPool(p), p).toBe(true);
    expect(isArmourClass('Wands')).toBe(false);
  });

  // poe2db had no modifier table for the 1.0 shield pages on 2026-12-12, so shield bases are left out until it has.
  it.skipIf(!game.data.pools.Tower_Shields)('a shield copied with its 1.0 item class resolves by base name and gets the defences goal', () => {
    const txt = ['Item Class: Tower Shields', 'Rarity: Rare', 'Grim Wall', 'Painted Tower Shield', '--------', 'Item Level: 70', '--------',
      '{ Prefix Modifier "Virile" (Tier: 5) — Life }', '+70(70-84) to maximum Life', ''].join('\n');
    const s = resolveItem(game, parseItemText(txt)).state!;
    expect(s.pool).toBe('Tower_Shields');
    expect(defaultGoal(game, s).id).toBe('defences');
  });
});

describe('1.0 martial weapon crit', () => {
  it('"% increased Critical Hit Chance" (local) scales the base crit chance in the weapon DPS', () => {
    const base = game.data.bases.find((b) => b.itemClass === 'Spear' && b.props?.crit)!;
    const s: ItemState = { base: base.id, pool: base.pool, ilvl: 80, rarity: 'rare', mods: [], fixed: { 'local_critical_strike_chance_+%': 60 } };
    expect(weaponDps(game, s)!.crit).toBeCloseTo(base.props!.crit! * 1.6, 6);
  });
});

describe('1.0 Shadow trap weapons', () => {
  const trap = [
    'Item Class: Traps', 'Rarity: Rare', 'Sly Snare', 'Clay Trap', '--------', 'Item Level: 20', '--------',
    '{ Prefix Modifier "Smouldering" (Tier: 7) — Damage, Elemental, Fire, Attack }', 'Adds 7(5-9) to 12(9-15) Fire Damage',
    '{ Suffix Modifier "of Shrapnel" (Tier: 4) — Gem }', '+2 to Level of all Trap Skills', '',
  ].join('\n');

  it('a trap is a weapon: weapon DPS with its local added damage, and its trap levels count', () => {
    const r = resolveItem(game, parseItemText(trap));
    expect(r.unmatched).toEqual([]);
    const s = r.state!;
    expect(s.pool).toBe('Traps');
    expect(defaultGoal(game, s).id).toBe('attack-dps');
    const b = game.base(s.base)!.props!;
    expect(weaponDps(game, s)!.ele).toBeCloseTo((7 + 12) / 2 * b.aps!, 6);
    const dps = GOALS.find((g) => g.id === 'attack-dps')!;
    const noLevels = { ...s, mods: s.mods.filter((m) => m.side === 'prefix') };
    expect(score(game, s, dps)).toBeGreaterThan(score(game, noLevels, dps));
  });
});
