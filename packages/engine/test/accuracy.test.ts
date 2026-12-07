// Regression tests for engine accuracy fixes: tier caps with essence mods, Alchemy odds, simulation caps,
// item-level blocking of essence-only requirements.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { apply, emptyPrices, evaluate, Game, plan, resolveTarget, type ItemState, type ModDef } from '../src/index.ts';

const base = (pool: string) => game.data.bases.find((b) => b.pool === pool)!.id;
const reqMods = (pool: string, match: string, maxTier?: number) =>
  resolveTarget(game, { pool, mods: [{ match, maxTier }] }).target!.requirements[0];

describe('tier caps and modifiers without a normal tier', () => {
  it('an alloy below the cutoff does not satisfy T1-T2 Accuracy (327-427 < 451)', () => {
    const r = reqMods('Bows', 'to Accuracy Rating', 2);
    expect(r.mods).not.toContain('AlloyAccuracyAttackSpeedHybrid1');
    expect(r.mods.every((id) => game.tier('Bows', id))).toBe(true);
  });

  it('a modifier of the same family but another text does not count ("Attack Skills" for "Projectile Skills")', () => {
    const r = reqMods('Bows', 'Level of all Projectile Skills', 1);
    expect(r.mods).not.toContain('EssenceAttackSkillLevel1H1');
    expect(r.label).toBe('+# to Level of all Projectile Skills (T1)');
  });

  it('an essence with the same text counts when its value reaches the cutoff tier', () => {
    // Two made-up ring essences on the Life ladder: one whose top roll reaches T2's minimum, one just below.
    const lifeKey = Game.ladderKey(game.mod('IncreasedLife7'));
    const life = game.ladder('Rings', lifeKey);
    const [t1, t2] = life;
    const lo = t2.stats[0].min;
    const fake = (id: string, max: number): ModDef => ({ ...t2, id, level: 70, stats: [{ ...t2.stats[0], min: max - 5, max }], text: `+(${max - 5}-${max}) to maximum Life` });
    const d = game.data;
    const g = new Game({
      ...d,
      mods: { ...d.mods, TestEssLifeReach: fake('TestEssLifeReach', lo), TestEssLifeShort: fake('TestEssLifeShort', lo - 1) },
      pools: { ...d.pools, Rings: { ...d.pools.Rings, essences: [...d.pools.Rings.essences,
        { essence: 'Test Essence A', mod: 'TestEssLifeReach', perfect: true }, { essence: 'Test Essence B', mod: 'TestEssLifeShort', perfect: true }] } },
    });
    const req = (maxTier: number) => resolveTarget(g, { pool: 'Rings', mods: [{ match: 'maximum Life', key: lifeKey, maxTier }] }).target!.requirements[0].mods;
    expect(t1.stats[0].min).toBeGreaterThan(lo);
    expect(req(2)).toContain('TestEssLifeReach');
    expect(req(2)).not.toContain('TestEssLifeShort');
    expect(req(1)).not.toContain('TestEssLifeReach');
    expect(req(8)).toContain('TestEssLifeShort');
  });

  it('a target satisfied only by a weaker alloy is not reported as done', () => {
    const t = resolveTarget(game, { pool: 'Bows', mods: [{ match: 'to Accuracy Rating', maxTier: 2 }] }).target!;
    const s: ItemState = { base: base('Bows'), pool: 'Bows', ilvl: 82, rarity: 'rare', mods: [{ id: 'AlloyAccuracyAttackSpeedHybrid1', side: 'prefix', crafted: true }] };
    expect(evaluate(game, s, t).done).toBe(false);
  });
});

describe('Orb of Alchemy odds in the planner', () => {
  it('matches a large Monte Carlo sample (150 samples used to overrate it ~3x)', () => {
    const s: ItemState = { base: base('Rings'), pool: 'Rings', ilvl: 82, rarity: 'normal', mods: [] };
    const t = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'maximum Life', maxTier: 3 }, { match: 'Fire Resistance', maxTier: 3 }], basePrice: 1 }).target!;
    const p = plan(game, s, t, { prices: emptyPrices(), allowed: ['Orb of Alchemy'] });
    const planned = p.ranked.find((r) => r.action.kind === 'alchemy')!.pDone;
    let seed = 1;
    const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mc = apply(game, s, { kind: 'alchemy', omens: [] }, { samples: 20000, rng });
    const truth = mc.outcomes.filter((o) => evaluate(game, o.state, t).done).reduce((a, o) => a + o.p, 0);
    expect(truth).toBeGreaterThan(0.003);
    expect(Math.abs(planned - truth) / truth).toBeLessThan(0.25);
  }, 60_000);
});

describe('simulation caps', () => {
  it('cheap restarts do not exhaust the step budget: every run finishes and the mean matches the plan', () => {
    const s: ItemState = { base: base('Rings'), pool: 'Rings', ilvl: 82, rarity: 'normal', mods: [] };
    const t = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'maximum Life', maxTier: 1 }, { match: 'Fire Resistance', maxTier: 1 }], basePrice: 0 }).target!;
    const p = plan(game, s, t, { prices: emptyPrices() });
    const costs = p.costs(800);
    expect(costs.every(Number.isFinite)).toBe(true);
    const mean = costs.reduce((a, x) => a + x, 0) / costs.length;
    expect(Math.abs(mean - p.expected) / p.expected).toBeLessThan(0.15);
    const sim = p.simulate(p.expected, 500);
    expect(Number.isFinite(sim.p90)).toBe(true);
    expect(sim.capped).toBe(0);
  }, 60_000);

  it('a run that truly cannot finish still counts as never finished', () => {
    const s: ItemState = { base: base('Rings'), pool: 'Rings', ilvl: 82, rarity: 'rare', mods: [], corrupted: true };
    const t = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'maximum Life', maxTier: 2 }] }).target!;
    const p = plan(game, s, t, { prices: emptyPrices(), restart: false, maxStates: 50 });
    expect(p.costs(20).every((x) => x === Infinity)).toBe(true);
  });
});

describe('item level and essence modifiers', () => {
  it('an essence-only requirement above the item level is missing, not blocked', () => {
    const s: ItemState = { base: base('Rings'), pool: 'Rings', ilvl: 50, rarity: 'rare', mods: [] };
    const t = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'mana', ids: ['EssenceIncreasedManaPercent1'] }, { match: 'life', ids: ['IncreasedLife8'] }] }).target!;
    expect(game.mod('EssenceIncreasedManaPercent1').level).toBeGreaterThan(50);
    expect(game.mod('IncreasedLife8').level).toBeGreaterThan(50);
    expect(evaluate(game, s, t).status).toEqual(['missing', 'blocked']);
  });
});

describe('tier ladders', () => {
  it('wand spell-level mods share a family but each element has its own tier ladder', () => {
    const fire = game.pool('Wands').normal.map((e) => game.mod(e.mod)).find((m) => m.type === 'GlobalIncreaseFireSpellSkillGemLevelWeapon')!;
    const ladder = game.ladder('Wands', Game.ladderKey(fire));
    expect(ladder.length).toBeGreaterThan(1);
    expect(ladder.every((m) => m.type === fire.type)).toBe(true);
    expect(game.tier('Wands', ladder[0].id)!.tier).toBe(1);
    expect(game.tier('Wands', ladder[0].id)!.of).toBe(ladder.length);
  });
});
