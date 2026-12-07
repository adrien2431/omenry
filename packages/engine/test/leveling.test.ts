// Leveling: what a player picking up low-level items needs to read right.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { parseItemText, resolveItem, gradeItem, essenceMods, apply, improveActions, defaultGoal, score, GOALS, type ItemState } from '../src/index.ts';

const CLASS: Record<string, string> = {
  Quiver: 'Quivers', Belt: 'Belts', Wand: 'Wands', 'Body Armour': 'Body Armours', LifeFlask: 'Life Flasks', UtilityFlask: 'Charms',
};

/** Clipboard text of `baseName` with, per wanted [side, text], the highest-level matching mod rollable at `ilvl`, at max roll. */
function itemText(baseName: string, rarity: string, ilvl: number, want: [string, RegExp][] = []): string {
  const b = game.base(baseName)!;
  let body = '';
  for (const [side, re] of want) {
    const m = game.pool(b.pool).normal.map((x) => game.mod(x.mod))
      .filter((m) => m.side === side && m.level <= ilvl && re.test(m.text)).sort((a, z) => z.level - a.level)[0];
    if (!m) throw new Error(`no ${re} on ${baseName}`);
    body += `{ ${side === 'prefix' ? 'Prefix' : 'Suffix'} Modifier "${m.affix}" (Tier: ${game.tier(b.pool, m.id)!.tier}) }\n`
      + `${m.text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, _a: string, c: string) => `${c}(${_a}-${c})`)}\n`;
  }
  return `Item Class: ${CLASS[b.itemClass]}\nRarity: ${rarity}\n${rarity === 'Rare' ? 'Doom Song\n' : ''}${baseName}\n--------\nItem Level: ${ilvl}\n--------\n${body}`;
}
const stateOf = (...a: Parameters<typeof itemText>): ItemState => resolveItem(game, parseItemText(itemText(...a))).state!;

describe('leveling', () => {
  it('Essence of Enhancement on an evasion base adds evasion, not armour or energy shield', () => {
    const s = stateOf('Leather Vest', 'Magic', 10, [['prefix', /Evasion Rating$/]]);
    const ess = game.pool(s.pool).essences.find((e) => /Enhancement/.test(e.essence))!.essence;
    const mods = essenceMods(game, s, ess);
    expect(mods.length).toBeGreaterThan(0);
    expect(mods.every((m) => /Evasion/.test(m.text) && !/Armour|Energy Shield/.test(m.text))).toBe(true);
  });

  it('a white belt is graded for life and resistances', () => {
    const s = stateOf('Rawhide Belt', 'Normal', 9);
    expect(defaultGoal(game, s).id).toBe('life-res');
    expect(gradeItem(game, s).goal.id).toBe('life-res');
  });

  it('a quiver with attack damage scores on the attack goal', () => {
    const s = stateOf('Broadhead Quiver', 'Rare', 30, [['prefix', /Physical Damage to Attacks/], ['suffix', /Attack Speed/]]);
    expect(defaultGoal(game, s).id).toBe('attack');
    const g = gradeItem(game, s);
    expect(g.goal.id).toBe('attack');
    expect(g.score).toBeGreaterThan(0);
    expect(g.verdict).toBe('Usable while leveling');
  });

  it('a magic wand with a good spell damage roll for its level is usable while leveling', () => {
    const g = gradeItem(game, stateOf('Bone Wand', 'Magic', 14, [['prefix', /Spell Damage/]]));
    expect(g.goal.id).toBe('spell');
    expect(g.verdict).toBe('Usable while leveling');
  });

  it('flasks stay magic: no Regal, Alchemy or essence, one prefix and one suffix', () => {
    const s = stateOf('Greater Life Flask', 'Magic', 14, [['prefix', /Life Recovered/i]]);
    expect(resolveItem(game, parseItemText(itemText('Greater Life Flask', 'Magic', 14))).warnings.join()).toMatch(/equally likely/);
    expect(apply(game, s, { kind: 'regal', strength: 'normal', omens: [] }).legal).toBe(false);
    expect(apply(game, { ...s, rarity: 'normal', mods: [] }, { kind: 'alchemy', omens: [] }).legal).toBe(false);
    expect(improveActions(game, s).some((a) => a.kind === 'regal' || a.kind === 'essence')).toBe(false);
    expect(apply(game, s, { kind: 'augment', strength: 'normal', omens: [] }).legal).toBe(true);
  });

  it('flask and charm goals; a perfect low flask is a leveling flask, not a valuable one', () => {
    const low = stateOf('Greater Life Flask', 'Magic', 14, [['prefix', /Life Recovered/i], ['suffix', /Charges per use/]]);
    expect(defaultGoal(game, low).id).toBe('flask');
    const g = gradeItem(game, low);
    expect(g.goal.id).toBe('flask');
    expect(g.verdict).toBe('Usable while leveling');
    // The best flask prefix is the plain "% increased Amount Recovered" (Instant Recovery halves the amount).
    const top = gradeItem(game, stateOf('Transcendent Life Flask', 'Magic', 82, [['prefix', /^\(\d+-\d+\)% increased Amount Recovered$/], ['suffix', /Charges per use/]]));
    expect(top.tier).toBe('S');
    const charm = stateOf('Thawing Charm', 'Magic', 20, [['prefix', /Duration/]]);
    expect(gradeItem(game, charm).goal.id).toBe('charm');
    expect(score(game, charm, GOALS.find((x) => x.id === 'charm')!)).toBeGreaterThan(0);
  });

  it('gems and waystones get a clear message instead of "unknown base"', () => {
    const gem = resolveItem(game, parseItemText('Item Class: Skill Gems\nRarity: Gem\nFireball\n--------\nLevel: 5\n'));
    expect(gem.state).toBeUndefined();
    expect(gem.warnings[0]).toMatch(/^Gems are levelled/);
    const way = resolveItem(game, parseItemText('Item Class: Waystones\nRarity: Normal\nWaystone (Tier 3)\n--------\nItem Level: 67\n'));
    expect(way.warnings[0]).toMatch(/not supported/);
  });
});
