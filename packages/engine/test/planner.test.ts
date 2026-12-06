import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { Advisor, GOALS, emptyPrices, parseItemText, plan, resolveItem, resolveTarget } from '../src/index.ts';
import { NORMAL_BODY, UNIQUE_RING } from './samples.ts';

const body = resolveItem(game, parseItemText(NORMAL_BODY)).state!;
const life = () => resolveTarget(game, { pool: body.pool, mods: [{ match: 'maximum Life', maxTier: 6 }] }).target!;
const opts = { prices: emptyPrices(), maxStates: 1500, timeLimitMs: 4000 };

describe('next move', () => {
  it('a corrupted start does not hide the fresh base: starting over stays possible', () => {
    const p = plan(game, { ...body, corrupted: true }, { ...life(), basePrice: 1 }, { ...opts, restart: true });
    expect(p.fromScratch).toBeLessThan(1e9);
    expect(p.expected).toBeLessThan(1e9);
    expect(p.ranked[0].action.kind).toBe('restart');
  });

  it('a normal item can take an Orb of Alchemy', () => {
    const p = plan(game, body, { ...life(), basePrice: 1 }, { ...opts, allowed: ['Orb of Alchemy'], restart: true });
    expect(p.expected).toBeLessThan(1e9);
    expect(p.ranked.some((r) => r.action.kind === 'alchemy')).toBe(true);
  });

  it('the best move costs what the plan costs; alternatives cost more', () => {
    const p = plan(game, body, life(), opts);
    expect(p.ranked[0].expected).toBeCloseTo(p.expected, 3);
    for (const r of p.ranked) expect(r.expected).toBeGreaterThanOrEqual(p.expected - 1e-6);
  });

  it('a unique item gets no crafting move', () => {
    const ring = resolveItem(game, parseItemText(UNIQUE_RING)).state!;
    const a = new Advisor(game, GOALS.find((g) => g.id === 'life-res')!, { prices: emptyPrices() });
    expect(a.options(ring)).toEqual([]);
    expect(a.advise(ring).doNow).toBeUndefined();
  });
});
