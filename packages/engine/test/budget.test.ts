// Budget answers for targets: cost samples, exact modifier keys and easier versions of a target.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { costStats, emptyPrices, ladders, parseItemText, plan, relaxTarget, resolveItem, resolveTarget, shortModLabel, type TargetSpec } from '../src/index.ts';
import { RARE_RING } from './samples.ts';

const ring = resolveItem(game, parseItemText(RARE_RING)).state!;
const opts = { prices: emptyPrices(), maxStates: 3000, timeLimitMs: 6000 };
const planOf = (spec: TargetSpec) => plan(game, ring, { ...resolveTarget(game, spec).target!, basePrice: 1 }, opts);

describe('costStats', () => {
  it('reads chance, median and 90th percentile from a sorted sample', () => {
    const s = costStats([1, 2, 3, 4, 5, 6, 7, 8, 9, Infinity], 5);
    expect(s.pWithinBudget).toBeCloseTo(0.5);
    expect(s.p50).toBe(6);
    expect(s.p90).toBe(Infinity);
    expect(s.mean).toBeCloseTo(5);
    expect(costStats([], 10).pWithinBudget).toBe(0);
    expect(costStats([3, 3, 3], 3).pWithinBudget).toBe(1);
  });
});

describe('target modifiers by ladder key', () => {
  const fire = ladders(game, 'Rings').find((l) => l.label === '+#% to Fire Resistance')!;

  it('the key picks the same modifiers as the text search', () => {
    const byKey = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'anything', key: fire.key, maxTier: 2 }] });
    const byText = resolveTarget(game, { pool: 'Rings', mods: [{ match: '+#% to Fire Resistance', maxTier: 2 }] });
    expect(byKey.errors).toEqual([]);
    expect(byKey.target!.requirements[0].mods.sort()).toEqual(byText.target!.requirements[0].mods.sort());
    expect(byKey.target!.requirements[0].label).toBe('+#% to Fire Resistance (T1-T2)');
  });

  it('an unknown key falls back to the text', () => {
    const r = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'fire resistance', key: 'nope', maxTier: 2 }] });
    expect(r.errors).toEqual([]);
    expect(r.target!.requirements[0].label).toContain('Fire Resistance');
  });
});

describe('relaxTarget', () => {
  const life = { match: '+# to maximum Life', maxTier: 2 }, fire = { match: '+#% to Fire Resistance', maxTier: 2 }, cold = { match: '+#% to Cold Resistance', maxTier: 1 };

  it('one modifier: one and two tiers lower', () => {
    const r = relaxTarget(game, { pool: 'Rings', mods: [life] }, 'Rings');
    expect(r.map((x) => x.kind)).toEqual(['tier', 'tier']);
    expect(r.map((x) => x.spec.mods[0].maxTier)).toEqual([3, 4]);
    expect(r[0].label).toBe('Accept T1-T3 maximum Life');
  });

  it('several modifiers: lower tiers, each one left out, then any N-1', () => {
    const spec: TargetSpec = { pool: 'Rings', name: 'mine', basePrice: 4, mods: [life, fire, cold] };
    const r = relaxTarget(game, spec, 'Rings');
    expect(r.map((x) => x.kind)).toEqual(['tier', 'drop', 'drop', 'drop', 'need']);
    expect(r[0].spec.mods.map((m) => m.maxTier)).toEqual([3, 3, 2]);
    expect(r[2].label).toBe('Skip Fire Resistance');
    expect(r[2].spec.mods).toEqual([life, cold]);
    expect(r[4].spec.need).toBe(2);
    for (const x of r) { expect(x.spec.basePrice).toBe(4); expect(x.spec.name).toBeUndefined(); }
  });

  it('"any 2 of 3" relaxes to "any 1 of 3"; uncapped modifiers have no lower tier', () => {
    const r = relaxTarget(game, { pool: 'Rings', need: 2, mods: [{ match: 'maximum Life' }, { match: 'Fire Resistance' }, { match: 'Cold Resistance' }] }, 'Rings');
    expect(r.map((x) => [x.kind, x.spec.need])).toEqual([['need', 1]]);
  });

  it('labels drop the number placeholders', () => {
    expect(shortModLabel('+#% to Fire Resistance')).toBe('Fire Resistance');
    expect(shortModLabel('#% increased Armour / +# to maximum Life')).toBe('increased Armour');
  });
});

describe('budget answers from the planner', () => {
  const spec: TargetSpec = { pool: 'Rings', mods: [{ match: '+# to maximum Life', maxTier: 2 }, { match: '+#% to Fire Resistance', maxTier: 2 }] };
  const full = planOf(spec);

  it('the cost sample gives the same answer as simulate, for any budget', () => {
    const costs = full.costs(800);
    for (let i = 1; i < costs.length; i++) expect(costs[i]).toBeGreaterThanOrEqual(costs[i - 1]);
    let last = 0;
    for (const b of [10, 50, 150, 400, 2000]) {
      const st = costStats(costs, b);
      expect(st.pWithinBudget).toBeGreaterThanOrEqual(last);
      last = st.pWithinBudget;
      expect(st.pWithinBudget).toBeCloseTo(full.simulate(b, 800).pWithinBudget, 6);
    }
    // The sample mean tracks the planner's expected cost.
    expect(costStats(costs, 0).mean / full.expected).toBeGreaterThan(0.75);
    expect(costStats(costs, 0).mean / full.expected).toBeLessThan(1.3);
  });

  it('expected cost matches the simulation when a fresh base cannot be crafted (no transmute ticked)', () => {
    const { target } = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'maximum life', maxTier: 2 }, { match: 'cold resistance', maxTier: 3 }] });
    const p = plan(game, ring, { ...target!, basePrice: 1 }, { ...opts, allowed: ['Exalted Orb', 'Orb of Annulment'] });
    expect(p.fromScratch).toBeGreaterThan(1e9); // starting over is impossible
    const st = costStats(p.costs(600), 0);
    expect(st.runs).toBe(600);
    expect(st.mean / p.expected).toBeGreaterThan(0.85);
    expect(st.mean / p.expected).toBeLessThan(1.15);
  });

  it('every easier version costs less on average', () => {
    for (const r of relaxTarget(game, spec, 'Rings')) {
      const p = planOf(r.spec);
      expect(p.expected, r.label).toBeLessThan(full.expected);
    }
  }, 20_000); // one planner run per easier target: ~1.6 s locally, 4-5 s on the CI runner (the 5 s default is too tight)
});
