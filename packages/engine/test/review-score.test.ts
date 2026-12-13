// Scoring, grading and advice on the Path of Exile 2 1.0 data (RePoE 1.0.0.2.4): goal weights, weapon DPS with the 1.0
// "% increased Critical Hit Chance" suffix, goals per item class (jewels, foci, belts, amulets), ideal items, prices.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import {
  GOALS, defaultGoal, gradeGoals, gradeItem, idealItem, score, weaponDps, specialBase, caps, isFlaskPool, spawnable,
  parseNinja, priceOf, emptyPrices, Advisor, resolveTarget, plan, type ItemState, type Goal, type Side,
} from '../src/index.ts';

const goal = (id: string) => GOALS.find((g) => g.id === id)!;
/** A rare (or `rarity`) item of `base` with these mod ids at mid roll. */
const item = (base: string, ids: string[], o: Partial<ItemState> = {}): ItemState => {
  const b = game.base(base)!;
  expect(b, base).toBeDefined();
  return { base: b.id, pool: b.pool, ilvl: 82, rarity: 'rare', mods: ids.map((id) => ({ id, side: game.mod(id).side as Side })), ...o };
};
const ids = (s: ItemState) => gradeGoals(game, s).map((g) => g.id);
/** Top tier of the single-stat mod `stat` in a pool's normal mods. */
const top = (pool: string, stat: string) => game.pool(pool).normal.map((e) => game.mod(e.mod))
  .filter((m) => m.stats.length === 1 && m.stats[0].id === stat).sort((a, b) => b.level - a.level)[0].id;

describe('goal weights on the 1.0 data', () => {
  it('every weighted stat id exists in the 1.0 game data (no weight left on a renamed or removed stat)', () => {
    const stats = new Set(Object.values(game.data.mods).flatMap((m) => m.stats.map((s) => s.id)));
    const dead = GOALS.flatMap((g) => Object.keys(g.weights).filter((k) => !stats.has(k)).map((k) => `${g.id}: ${k}`));
    expect(dead).toEqual([]);
  });

  it('the new 1.0 stats count: belt flask charge prefix, trap levels on amulets, wand projectile suffix, sceptre added damage', () => {
    for (const id of ['BeltFlaskChargeGeneration5', 'GlobalTrapSkillGemLevel3', 'SpellChanceForTwoAdditionalProjectiles2', 'NearbyAlliesAddedFireDamage9']) expect(game.hasMod(id), id).toBe(true);
    expect(score(game, item('Rawhide Belt', ['BeltFlaskChargeGeneration5']), goal('life-res'))).toBeGreaterThan(20);
    expect(score(game, item('Gold Amulet', ['GlobalTrapSkillGemLevel3']), goal('attack'))).toBeCloseTo(3 * 7.2, 6); // measured: +7.2% damage per trap level
    expect(score(game, item('Bone Wand', ['SpellChanceForTwoAdditionalProjectiles2']), goal('spell'))).toBeGreaterThan(5);
    const fire = score(game, item('Shrine Sceptre', ['NearbyAlliesAddedFireDamage9']), goal('minion'));
    // Less than a T1 "Allies in your Presence deal (105-119)% increased Damage" (112).
    expect(fire).toBeGreaterThan(10);
    expect(fire).toBeLessThan(score(game, item('Shrine Sceptre', ['NearbyAlliesAllDamage8']), goal('minion')) / 2);
  });
});

describe('weapon DPS (1.0)', () => {
  it('a weapon without crit mods scores its tooltip DPS', () => {
    const s = item('Winged Dagger', ['LocalIncreasedPhysicalDamagePercent8'], { quality: 20 });
    expect(score(game, s, goal('attack-dps'))).toBeCloseTo(weaponDps(game, s)!.total, 6);
  });

  it('"% increased Critical Hit Chance" scales the base: worth ~8% on a 15% dagger, ~3% on a 5% maul', () => {
    const g = goal('attack-dps');
    const gain = (base: string) => score(game, item(base, ['LocalIncreasedCriticalStrikeChance6']), g) / score(game, item(base, []), g);
    const crit = game.base('Winged Dagger')!.props!.crit!;
    expect(crit).toBe(15);
    expect(weaponDps(game, item('Winged Dagger', ['LocalIncreasedCriticalStrikeChance6']))!.crit).toBeCloseTo(15 * 1.615, 6);
    expect(gain('Winged Dagger')).toBeCloseTo((1 + 0.15 * 1.615) / 1.15, 6);
    expect(gain('Temple Maul')).toBeCloseTo((1 + 0.05 * 1.615) / 1.05, 6);
    // Critical Damage Bonus multiplies the crit part only.
    const both = score(game, item('Winged Dagger', ['LocalIncreasedCriticalStrikeChance6', 'LocalCriticalMultiplier6']), g) / score(game, item('Winged Dagger', []), g);
    expect(both).toBeCloseTo((1 + 0.15 * 1.615 * 1.24) / 1.15, 6);
  });

  it('trap tool: local added elemental damage is DPS, quality scales only physical, trap levels / limit / cooldown are extras', () => {
    const mods = ['LocalAddedFireDamageTwoHand10', 'GlobalTrapSkillGemLevelWeapon5', 'TrapGlobalLimit2', 'TrapCooldownRecoveryWeapon3'];
    const s = item('Masterwork Trap', mods), q = { ...s, quality: 20 };
    const p = game.base('Masterwork Trap')!.props!;
    const fire = game.mod('LocalAddedFireDamageTwoHand10').stats.reduce((a, x) => a + (x.min + x.max) / 2, 0) / 2;
    const d = weaponDps(game, s)!, dq = weaponDps(game, q)!;
    expect(d.ele).toBeCloseTo(fire * p.aps!, 6);
    expect(dq.ele).toBeCloseTo(d.ele, 6);
    expect(dq.phys).toBeCloseTo(d.phys * 1.2, 6);
    const extras = 5 * 7.2 + 2 * 10 + 35 * 0.3; // +5 trap levels (7.2% each, measured), +2 trap limit, 35% trap cooldown recovery
    expect(score(game, s, goal('attack-dps'))).toBeCloseTo(d.total * (1 + extras / 100), 6);
    expect(defaultGoal(game, s).id).toBe('attack-dps');
    expect(gradeItem(game, s).goal.id).toBe('attack-dps');
  });

  it('[DNT] placeholders and runeforged bases are not "best bases"', () => {
    expect(game.data.bases.some((b) => b.name.startsWith('['))).toBe(false); // build.ts drops "[DNT]" placeholders
    expect(specialBase({ ...game.base('Morning Star')!, name: '[DNT] Banded Flail' })).toBe(true);
    // The one runeforged base the data forgot to tag.
    expect(game.base('Runeforged Morning Star')!.tags).not.toContain('runeforged');
    expect(specialBase(game.base('Runeforged Morning Star')!)).toBe(true);
    expect(specialBase(game.base('Morning Star')!)).toBe(false);
    // A real flail is not a weak base next to an unreleased one.
    const flails = game.data.bases.filter((b) => b.itemClass === 'Flail' && !specialBase(b));
    if (flails.length) {
      const best = flails.reduce((a, b) => ((b.props!.physMin! + b.props!.physMax!) * b.props!.aps! > (a.props!.physMin! + a.props!.physMax!) * a.props!.aps! ? b : a));
      expect(gradeItem(game, item(best.name, [], { rarity: 'normal' })).reasons).not.toContain('weak base');
    }
  });
});

describe('goals per 1.0 item class', () => {
  it('belts: no "spell belt" because the pool rolls mana; life + 3 resistances is good but not perfect any more', () => {
    const belt = item('Rawhide Belt', []);
    expect(ids(belt)).toEqual(['life-res']);
    const mana = gradeItem(game, item('Rawhide Belt', ['IncreasedMana9']));
    expect(mana.goal.id).toBe('life-res');
    expect(mana.score).toBe(0); // a crafting base at best (open affixes), not a "valuable" spell belt
    expect(['B', 'C']).toContain(mana.tier);
    const g = gradeItem(game, item('Rawhide Belt', ['IncreasedLife10', 'FireResist8', 'ColdResist8', 'LightningResist8']));
    expect(g.tier).toBe('S');
    expect(g.score).toBeLessThan(0.95);
  });

  it('amulets: attack (+3 melee / projectile / trap skills) and minion (+3 minion skills, Spirit) goals', () => {
    const am = item('Gold Amulet', []);
    expect(ids(am)).toEqual(expect.arrayContaining(['life-res', 'spell', 'attack', 'minion']));
    const g = gradeItem(game, item('Gold Amulet', ['GlobalMinionSpellSkillGemLevel3', 'IncreasedSpirit5']));
    expect(g.goal.id).toBe('minion');
    expect(g.tier).toBe('S');
  });

  it('helmets: +2 minion skills alone does not make a "minion helmet"', () => {
    const b = game.data.bases.find((x) => x.pool === 'Helmets_int' && !specialBase(x))!;
    expect(ids(item(b.name, []))).not.toContain('minion');
  });

  it('foci: graded on spell and on defences (energy shield + resistances)', () => {
    const f = item('Plumed Focus', ['LocalIncreasedEnergyShield10', 'LocalIncreasedEnergyShieldPercent7_', 'FireResist8', 'ColdResist8', 'LightningResist8']);
    expect(defaultGoal(game, f).id).toBe('spell');
    expect(ids(f)).toEqual(expect.arrayContaining(['spell', 'defences']));
    const g = gradeItem(game, f);
    expect(g.goal.id).toBe('defences');
    expect(['S', 'A']).toContain(g.tier);
  });

  it('jewels: Sapphires default to spell, the others to attack; no single-stat "life" jewel', () => {
    expect(defaultGoal(game, item('Sapphire', [])).id).toBe('spell');
    expect(defaultGoal(game, item('Time-Lost Sapphire', [])).id).toBe('spell');
    expect(defaultGoal(game, item('Ruby', [])).id).toBe('attack');
    expect(ids(item('Sapphire', []))).toEqual(expect.arrayContaining(['spell', 'minion']));
    expect(ids(item('Sapphire', []))).not.toContain('life-res');
    expect(ids(item('Ruby', []))).toContain('attack');
    expect(ids(item('Diamond', []))).toEqual(expect.arrayContaining(['spell', 'attack', 'minion', 'defences']));
    // 3% recoup alone used to be a "perfect" life Sapphire.
    expect(gradeItem(game, item('Sapphire', ['JewelLifeRecoup'])).tier).not.toBe('S');
  });

  it('jewels are graded on what they rolled: minion, attack, Time-Lost notable effect', () => {
    const minion = gradeItem(game, item('Sapphire', ['JewelMinionDamage', game.pool('Sapphire').normal.map((e) => game.mod(e.mod)).find((m) => m.stats[0]?.id === 'minion_attack_and_cast_speed_+%')!.id]));
    expect(minion.goal.id).toBe('minion');
    const attack = gradeItem(game, item('Emerald', ['JewelAttackDamage', 'JewelAttackSpeed']));
    expect(attack.goal.id).toBe('attack');
    expect(['S', 'A']).toContain(attack.tier);
    const tl = item('Time-Lost Sapphire', ['JewelRadiusNotableEffectNew']);
    expect(score(game, tl, goal('spell'))).toBeCloseTo(0.15 * 20, 6);
    expect(gradeItem(game, tl).score).toBeGreaterThan(0.3);
  });

  it('every pool: the ideal item respects affix caps, one mod per family, item level and spawn tags', () => {
    for (const p of Object.values(game.data.pools)) {
      const b = p.bases.map((n) => game.base(n)!).find((x) => x && !specialBase(x)) ?? game.base(p.bases[0]);
      if (!b) continue;
      const s: ItemState = { base: b.id, pool: p.key, ilvl: 82, rarity: 'rare', mods: [] };
      const cap = caps(s), tags = new Set(b.tags);
      const goals = gradeGoals(game, s);
      expect(goals.length, p.key).toBeGreaterThan(0);
      let useful = 0;
      for (const g of goals) {
        const id = idealItem(game, s, g);
        if (id.mods.length >= 2) useful++;
        const ms = id.mods.map((m) => game.mod(m.id));
        expect(ms.filter((m) => m.side === 'prefix').length, `${p.key} ${g.id}`).toBeLessThanOrEqual(cap.prefix);
        expect(ms.filter((m) => m.side === 'suffix').length, `${p.key} ${g.id}`).toBeLessThanOrEqual(cap.suffix);
        const fams = ms.flatMap((m) => m.families);
        expect(new Set(fams).size, `${p.key} ${g.id} families`).toBe(fams.length);
        for (const m of ms) {
          expect(m.level, m.id).toBeLessThanOrEqual(82);
          expect(game.inNormalPool(p.key, m.id), m.id).toBe(true);
          expect(spawnable(m.spawn, tags), `${p.key} ${m.id}`).toBe(true);
        }
      }
      if (!isFlaskPool(p.key)) expect(useful, `${p.key}: a goal with a real ideal`).toBeGreaterThan(0);
    }
  });

  it('ideal items leave out filler: no "Light Radius / Mana Regeneration" on the ideal spell ring', () => {
    const ring = item('Gold Ring', []);
    const mods = idealItem(game, ring, goal('spell')).mods.map((m) => game.mod(m.id).text);
    expect(mods.some((t) => /Light Radius/.test(t))).toBe(false);
  });
});

describe('advice and plans never propose what 1.0 forbids', () => {
  it('a rare jewel is only offered Preserved Cranium (no Gnawed or Ancient Cranium)', () => {
    const a = new Advisor(game, goal('spell'), { prices: emptyPrices(), samples: 40 });
    const opts = a.options(item('Sapphire', ['JewelMinionDamage']));
    const bones = opts.filter((o) => o.action.kind === 'desecrate').flatMap((o) => o.items);
    expect(bones.every((n) => !/^(Gnawed|Ancient) Cranium$/.test(n))).toBe(true);
  });

  it('no Fracturing Orb on a rare with 3 modifiers (1.0: at least 4 fracturable)', () => {
    const { target } = resolveTarget(game, { base: 'Gold Ring', mods: [{ match: 'maximum Life' }] });
    const start = item('Gold Ring', ['fire', 'cold', 'lightning'].map((e) => top('Rings', `base_${e}_damage_resistance_%`)));
    expect(start.mods.length).toBe(3);
    const p = plan(game, start, target!, { prices: emptyPrices(), maxStates: 200, timeLimitMs: 1500, desecration: false, essences: false });
    expect(p.ranked.some((r) => r.action.kind === 'fracture')).toBe(false);
  });
});

describe('planner: 1.0 Fluxes', () => {
  it('a target asking for Fire Resistance can use a Blazing Flux on the Cold Resistance roll; no Flux otherwise', () => {
    const { target } = resolveTarget(game, { base: 'Gold Ring', mods: [{ match: 'Fire Resistance', maxTier: 2 }, { match: 'maximum Life' }] });
    const start = item('Gold Ring', [top('Rings', 'base_cold_damage_resistance_%'), top('Rings', 'base_maximum_life')]);
    const p = plan(game, start, target!, { prices: emptyPrices(), maxStates: 300, timeLimitMs: 2000, desecration: false, essences: false });
    const flux = p.ranked.find((r) => r.action.kind === 'flux');
    expect(flux?.items).toEqual(['Blazing Flux']);
    expect(flux!.pDone).toBe(1);
    const { target: life } = resolveTarget(game, { base: 'Gold Ring', mods: [{ match: 'maximum Life' }] });
    const q = plan(game, start, life!, { prices: emptyPrices(), maxStates: 200, timeLimitMs: 1500, desecration: false, essences: false });
    expect(q.ranked.some((r) => r.action.kind === 'flux')).toBe(false);
  });
});

describe('prices (poe.ninja, 1.0 league)', () => {
  const resp = (core: any) => ({ core, items: [{ id: 'fr', name: 'Fracturing Orb' }, { id: 'ch', name: 'Chaos Orb' }], lines: [{ id: 'fr', primaryValue: 86.2 }, { id: 'ch', primaryValue: 2.27 }] });

  it('values in exalts (1.0: primary "exalted", rates.divine 0.0232)', () => {
    const t = parseNinja('L', [resp({ primary: 'exalted', secondary: 'divine', rates: { divine: 0.0232, chaos: 0.44 } })]);
    expect(t.ex['Fracturing Orb']).toBeCloseTo(86.2, 6);
    expect(t.divineInEx).toBeCloseTo(1 / 0.0232, 6);
    expect(t.chaosInEx).toBeCloseTo(1 / 0.44, 6);
    expect(t.ex['Divine Orb']).toBeCloseTo(1 / 0.0232, 6);
  });

  it('values in divines (older shape: rates.exalted = exalts per divine)', () => {
    const t = parseNinja('L', [{ ...resp({ rates: { exalted: 400, chaos: 100 } }), lines: [{ id: 'fr', primaryValue: 0.5 }] }]);
    expect(t.ex['Fracturing Orb']).toBeCloseTo(200, 6);
    expect(t.divineInEx).toBe(400);
    expect(t.chaosInEx).toBe(4);
  });

  it('1.0 currencies without a market line get a flagged estimate', () => {
    const t = emptyPrices();
    for (const n of ['Essence of the Breach', 'Blazing Flux', 'Sovereign Alloy']) {
      const p = priceOf(t, n);
      expect(p.estimate, n).toBe(true);
      expect(p.ex, n).toBeGreaterThan(1);
    }
  });
});

describe('attack skill levels count on attack weapons', () => {
  // A player's Masterwork Trap: Perfect Essence of Battle (+3 to Level of all Attack Skills) turned a ~50 div item
  // into a ~100 div one, while the advisor scored the mod 0 and called the essence a pure loss.
  const trap = item('Masterwork Trap', ['LocalIncreasedPhysicalDamagePercent7', 'LocalAddedPhysicalDamageTwoHand9', 'LocalIncreasedAccuracy4',
    'LocalIncreasedAttackSpeed4', 'LifeGainedFromEnemyDeath8', 'LocalLightRadiusAndAccuracy3']);

  it('+3 to Level of all Attack Skills is worth more than the attack speed suffix it may replace', () => {
    const dps = goal('attack-dps');
    const swap = (from: string, to: string) => ({ ...trap, mods: trap.mods.map((m) => (m.id === from ? { id: to, side: 'suffix' as Side } : m)) });
    expect(score(game, swap('LocalIncreasedAttackSpeed4', 'EssenceAttackSkillLevel2H1'), dps)).toBeGreaterThan(score(game, trap, dps));
  });

  it('the advisor sees a gain in Perfect Essence of Battle on that trap', () => {
    const a = new Advisor(game, goal('attack-dps'), { prices: emptyPrices(), samples: 40 });
    const ess = a.options(trap).find((o) => o.action.kind === 'essence' && o.action.essence === 'Perfect Essence of Battle');
    expect(ess?.gain).toBeGreaterThan(0);
  });
});

describe('skill level weights are the measured "% more damage" per gem level', () => {
  // scripts/research/gem-levels.mjs on RePoE PoE2 1.0: attacks 5.35, traps 7.18, spells 15.86 (median, levels 20 -> 23).
  const lv = (base: string, id: string, g: string) => score(game, item(base, [id]), goal(g)) / game.mod(id).stats[0].max;
  it('attack, trap and spell levels', () => {
    expect(lv('Gold Amulet', 'GlobalTrapSkillGemLevel3', 'attack')).toBeCloseTo(7.2, 6);
    const melee = game.pool('Amulets').normal.map((e) => game.mod(e.mod)).find((m) => m.stats[0]?.id === 'melee_skill_gem_level_+')!;
    expect(lv('Gold Amulet', melee.id, 'attack')).toBeCloseTo(5.3, 6);
  });

  it('"+1 to Level of all Skills" counts in the attack, spell and minion goals', () => {
    const all = Object.values(game.data.mods).find((m) => m.stats.length === 1 && m.stats[0].id === 'all_skill_gem_level_+')!;
    expect(all, 'all skills mod').toBeDefined();
    for (const g of ['attack', 'spell', 'minion']) expect(goal(g).weights['all_skill_gem_level_+'], g).toBeGreaterThan(0);
  });

  it('on a trap weapon, "all Attack Skills" levels are trap levels', () => {
    const t = item('Masterwork Trap', []);
    const plus = (id: string) => score(game, { ...t, mods: [{ id, side: 'suffix' }] }, goal('attack-dps'));
    expect(plus('EssenceAttackSkillLevel2H1')).toBeCloseTo(plus('GlobalTrapSkillGemLevelWeapon3'), 6);
    // A custom goal weighting attack levels only still counts them on a trap weapon.
    const custom: Goal = { id: 'c', label: 'levels', kind: 'weights', unit: 'pts', weights: { 'attack_skill_gem_level_+': 5.3 } };
    expect(score(game, { ...t, mods: [{ id: 'EssenceAttackSkillLevel2H1', side: 'suffix' }] }, custom)).toBeCloseTo(3 * 5.3, 6);
  });
});
