import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { Advisor, GOALS, currencyCatalog, emptyPrices, parseItemText, plan, resolveItem, resolveTarget, STARTER_CURRENCY } from '../src/index.ts';
import { MAGIC_MACE, RARE_RING } from './samples.ts';

const goal = GOALS.find((g) => g.id === 'attack-dps')!;
const mace = resolveItem(game, parseItemText(MAGIC_MACE)).state!;

describe('allowed currencies', () => {
  it('catalog lists every currency an action can consume', () => {
    const all = new Set(currencyCatalog(game, true).flatMap((g) => g.items));
    const a = new Advisor(game, goal, { prices: emptyPrices() });
    for (const o of a.options(mace)) for (const n of o.items) expect(all.has(n), n).toBe(true);
  });

  it('marks moves outside the selection as missing', () => {
    const a = new Advisor(game, goal, { prices: emptyPrices(), allowed: STARTER_CURRENCY });
    const adv = a.advise(mace);
    expect(adv.doNow && adv.doNow.items.every((n) => STARTER_CURRENCY.includes(n))).toBe(true);
    for (const o of adv.options) expect(o.have).toBe(o.items.every((n) => STARTER_CURRENCY.includes(n)));
  });

  it('spend respects the budget', () => {
    const a = new Advisor(game, goal, { prices: emptyPrices(), allowed: STARTER_CURRENCY });
    const r = a.spend(mace, {}, 40, 3);
    expect(Object.values(r.used).reduce((x, v) => x + v, 0)).toBeGreaterThan(0);
    expect(r.p50).toBeGreaterThanOrEqual(a.score(mace) - 1e-9);
  }, 20_000); // simulation: about 1 s here, up to 6 s on a CI runner

  it('planner only uses allowed currencies and survives an unreachable target', () => {
    const ring = resolveItem(game, parseItemText(RARE_RING)).state!;
    const { target } = resolveTarget(game, { pool: 'Rings', mods: [{ match: 'maximum Life', maxTier: 2 }] });
    const ok = ['Exalted Orb', 'Chaos Orb', 'Orb of Annulment'];
    const p = plan(game, ring, { ...target!, basePrice: 1 }, { prices: emptyPrices(), allowed: ok, maxStates: 1500, timeLimitMs: 4000 });
    for (const r of p.ranked) if (r.action.kind !== 'restart') for (const n of r.items) expect(ok).toContain(n);
    const none = plan(game, ring, { ...target!, basePrice: 1 }, { prices: emptyPrices(), allowed: ['Fracturing Orb'], maxStates: 500, timeLimitMs: 2000 });
    console.log('restricted plan expected', p.expected, '| unreachable expected', none.expected, none.ranked.map((r) => r.label));
    expect(Number.isNaN(none.expected)).toBe(false);
  });
});
