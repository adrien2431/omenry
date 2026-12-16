// Auto target: the best-in-slot core "improve" mode plans toward when the player has no target of their own.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { GOALS, autoTarget, emptyPrices, evaluate, parseItemText, plan, resolveItem } from '../src/index.ts';
import { LIFE_RES_RING, NORMAL_BODY, UNIQUE_RING } from './samples.ts';

const goal = (id: string) => GOALS.find((g) => g.id === id)!;
const body = resolveItem(game, parseItemText(NORMAL_BODY)).state!;
const ring = resolveItem(game, parseItemText(LIFE_RES_RING)).state!;

describe('auto target', () => {
  it('a white armour base aims at its three top prefixes, T1-T2', () => {
    const t = autoTarget(game, body, goal('defences'))!;
    expect(t.kept).toBe(0);
    expect(t.requirements.map((r) => r.label)).toEqual(['#% increased Armour (T1-T2)', '+# to maximum Life (T1-T2)', '+# to Armour (T1-T2)']);
  });

  it('plans it with floored currency, never an Orb of Alchemy first', () => {
    const t = autoTarget(game, body, goal('defences'))!;
    const p = plan(game, body, { ...t, basePrice: 5 }, { prices: emptyPrices(), maxStates: 1500, timeLimitMs: 4000 });
    expect(p.expected).toBeLessThan(1e9);
    expect(p.ranked[0].action.kind).toBe('transmute');
    expect(p.ranked.findIndex((r) => r.action.kind === 'alchemy')).toBeGreaterThan(0);
  });

  it('keeps the hits already on the item and adds the next upgrade; any two resistances meet two resistance slots', () => {
    const t = autoTarget(game, ring, goal('life-res'))!;
    expect(t.kept).toBe(3);
    expect(t.requirements.length).toBe(4);
    expect(evaluate(game, ring, t).met).toBe(3);
    const res = t.requirements.filter((r) => /(Fire|Cold|Lightning)\/(Fire|Cold|Lightning)\/(Fire|Cold|Lightning) Resistance/.test(r.label));
    expect(res.length).toBe(2);
    expect(new Set(res.map((r) => r.mods.join()))).toHaveProperty('size', 1);
  });

  it('no auto target for leveling, unique or corrupted items', () => {
    expect(autoTarget(game, { ...body, ilvl: 40 }, goal('defences'))).toBeUndefined();
    expect(autoTarget(game, { ...body, corrupted: true }, goal('defences'))).toBeUndefined();
    expect(autoTarget(game, resolveItem(game, parseItemText(UNIQUE_RING)).state!, goal('life-res'))).toBeUndefined();
  });
});
