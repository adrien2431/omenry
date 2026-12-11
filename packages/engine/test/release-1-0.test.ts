// Path of Exile 2 1.0 (patch notes of 2026-12-08): what the engine handles before the 1.0 game data is published,
// and keeps handling after. See docs/1.0-update.md.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { defaultGoal, gradeGoals, isArmourClass, isArmourPool, isTrapClass, parseItemText, resolveItem, score, weaponDps, type ItemState } from '../src/index.ts';

const wand = (header: string, affix: string, line: string) => [
  'Item Class: Wands', 'Rarity: Rare', 'Doom Song', 'Withered Wand', '--------', 'Item Level: 80', '--------',
  `{ ${header} "${affix}" (Tier: 1) — Caster, Gem }`, line,
  '{ Prefix Modifier "Mystic" (Tier: 1) }', '+50(45-50) to maximum Mana', '',
].join('\n');

describe('1.0 items read with older game data', () => {
  it('a spell level mod copied as a prefix (1.0 moved them from suffixes) is still recognised, side from the copy', () => {
    const r = resolveItem(game, parseItemText(wand('Prefix Modifier', 'of the Wizard', '+4 to Level of all Spell Skills')));
    const m = r.state!.mods.find((x) => x.id === 'GlobalSpellGemsLevelWeapon4');
    expect(m).toBeDefined();
    expect(m!.side).toBe('prefix');
    expect(r.unmatched).toEqual([]);
    expect(r.warnings.some((w) => /changed side since the game data/.test(w))).toBe(true);
  });

  it('an affix name that is another mod of the copy\'s side in the old data (Archmage\'s: spell damage and mana) still matches by text', () => {
    const r = resolveItem(game, parseItemText(wand('Prefix Modifier', 'Archmage\'s', '+4 to Level of all Spell Skills')));
    expect(r.state!.mods.some((x) => x.id === 'GlobalSpellGemsLevelWeapon4' && x.side === 'prefix')).toBe(true);
  });

  it('the same copy as a suffix (the data\'s side) gives no warning', () => {
    const r = resolveItem(game, parseItemText(wand('Suffix Modifier', 'of the Wizard', '+4 to Level of all Spell Skills')));
    expect(r.state!.mods.some((x) => x.id === 'GlobalSpellGemsLevelWeapon4' && x.side === 'suffix')).toBe(true);
    expect(r.warnings.some((w) => /changed side/.test(w))).toBe(false);
  });

  it('a base new in 1.0 says the data does not list it yet, with the data patch', () => {
    const txt = ['Item Class: One Hand Swords', 'Rarity: Rare', 'Grim Edge', 'Oriathan Sabre (made up)', '--------', 'Item Level: 80', ''].join('\n');
    const r = resolveItem(game, parseItemText(txt));
    expect(r.state).toBeUndefined();
    const patch = game.data.meta.patch;
    expect(r.warnings[0]).toBe(`Unknown base type "Oriathan Sabre (made up)": not in the game data${patch ? ` (patch ${patch})` : ''} yet, or not an English client.`);
  });
});

describe('1.0 shield classes', () => {
  it('Tower Shields, Crest Shields and Targes are armour, as are their pools under either name', () => {
    for (const c of ['Shield', 'Tower Shields', 'Crest Shields', 'Targes', 'Targe', 'Bucklers', 'Tower Shield']) expect(isArmourClass(c), c).toBe(true);
    for (const p of ['Shields_str', 'Tower_Shields', 'Crest_Shields', 'Targes', 'Bucklers']) expect(isArmourPool(p), p).toBe(true);
    expect(isArmourClass('Wands')).toBe(false);
  });

  it('a shield copied with its 1.0 item class resolves by base name and gets the defences goal', () => {
    const txt = ['Item Class: Tower Shields', 'Rarity: Rare', 'Grim Wall', 'Painted Tower Shield', '--------', 'Item Level: 70', '--------',
      '{ Prefix Modifier "Virile" (Tier: 5) — Life }', '+70(70-84) to maximum Life', ''].join('\n');
    const s = resolveItem(game, parseItemText(txt)).state!;
    expect(s.pool).toBe('Shields_str');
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
    '{ Prefix Modifier "Crippling" (Tier: 6) — Damage }', '50(45-54)% increased Trap Damage', '',
  ].join('\n');

  it('traps are graded on trap damage first, then life and resistances, not on life alone', () => {
    expect(isTrapClass('Traps')).toBe(true);
    expect(isTrapClass('TrapTool')).toBe(true);
    const r = resolveItem(game, parseItemText(trap));
    expect(r.unmatched).toEqual([]);
    const s = r.state!;
    expect(s.pool).toBe('Traps');
    const goal = defaultGoal(game, s);
    expect(goal.id).toBe('trap');
    expect(gradeGoals(game, s).map((g) => g.id)).toEqual(['trap', 'life-res']);
    expect(score(game, s, goal)).toBeCloseTo(50);
  });
});
