// Best route: an endgame base weighed click by click against what each move adds to the item's worth (goal points at
// the budget's rate, or trade prices of comparable items), stops included. The Akoyan Spear case: the overlay said
// Greater Regal, the one-click advice Greater Essence of Electricity, a crafter Greater Essence of Haste.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { GOALS, bestRoute, goalLeaning, ladders, parseItemText, plan, profileGoal, resolveItem, type ItemState, type PriceTable, type ReqStatus } from '../src/index.ts';
import { LIFE_RES_RING, NORMAL_BODY } from './samples.ts';

const prices = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/prices-2026-12-17.json', import.meta.url)), 'utf8')) as PriceTable;
const goal = (id: string) => GOALS.find((g) => g.id === id)!;
// Deterministic: bounded by states, never by time.
const LIMITS = { maxStates: 4000, timeLimitMs: 120_000 };

const pool = 'Spears';
const top = (re: RegExp, tier = 1) => {
  const l = ladders(game, pool).find((x) => re.test(x.label) && !/\|[db]$/.test(x.key))!;
  return game.ladder(pool, l.key)[tier - 1];
};
const spear: ItemState = {
  base: game.data.bases.find((b) => b.name === 'Akoyan Spear')!.id, pool, ilvl: 81, rarity: 'magic',
  mods: [{ id: top(/Elemental Damage with Attacks/).id, side: 'prefix' }, { id: top(/^\+# to Dexterity$/).id, side: 'suffix' }],
};

describe('best route', () => {
  const dps = goal('attack-dps');
  const route = bestRoute(game, spear, dps)!;

  it('keeps the T1 elemental damage and aims at flat damage, attack speed and skill levels', () => {
    const labels = route.target.requirements.map((r) => r.label);
    expect(labels[0]).toMatch(/Elemental Damage with Attacks/);
    expect(labels.some((l) => /Attack Speed/.test(l))).toBe(true);
    expect(labels.filter((l) => /Adds .* Damage/.test(l)).length).toBeGreaterThanOrEqual(1);
    expect(route.target.kept).toBe(1);
    // What a trade search for comparable spears asks: each requirement's lowest accepted roll as item text.
    expect(route.probes.length).toBe(route.target.requirements.length);
    for (const lines of route.probes) for (const l of lines) expect(l).not.toMatch(/\(/);
  });

  it('values met requirements at their rolls, more met is worth more', () => {
    const n = route.target.requirements.length;
    const none = route.points(new Array(n).fill('missing') as ReqStatus[]);
    const first = route.points(['ok', ...new Array(n - 1).fill('missing')] as ReqStatus[]);
    const all = route.points(new Array(n).fill('ok') as ReqStatus[]);
    expect(first).toBeGreaterThan(none);
    expect(all).toBeGreaterThan(first);
  });

  it('on the budget, Greater Essence of Haste comes first, not Greater Regal or Greater Electricity', () => {
    const p = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: route.points, budget: 500 } });
    const ranked = p.ranked.map((r) => r.label);
    expect(ranked[0]).toMatch(/Haste/);
    const at = (re: RegExp) => ranked.findIndex((l) => re.test(l));
    expect(at(/Greater Regal/)).toBeGreaterThan(0);
    expect(at(/Electricity/)).toBeGreaterThan(0);
    expect(p.value!.stop).toBe(false);
    // The plan's own spend from white is the budget it was calibrated on.
    expect(p.value!.fresh.spend).toBeLessThanOrEqual(500 * 1.01);
    // Ranked by worth gained minus spend; stopping and starting over are on the list.
    expect(p.ranked.some((r) => r.action.kind === 'stop')).toBe(true);
    expect(p.ranked.some((r) => r.action.kind === 'restart')).toBe(true);
    expect(p.path[0].action).toMatch(/Haste/);
  });

  it('on the market, a route whose finished items sell for less than the craft stops: sell it as it is', () => {
    // Comparable spears sell for 2 ex whatever they hold, 4 ex with every requirement: no craft pays.
    const n = route.target.requirements.length;
    const points = (st: ReqStatus[]) => (st.every((x) => x === 'ok' || x === 'locked') ? 4 : 2);
    const p = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points, rate: 1 } });
    expect(p.value!.stop).toBe(true);
    expect(p.ranked[0].action.kind).toBe('stop');
    expect(p.value!.spend).toBe(0);
    expect(p.value!.now).toBe(2);
    // From white, crafting it loses currency.
    expect(p.value!.fresh.final - p.value!.fresh.spend - 37).toBeLessThan(0);
    expect(n).toBeGreaterThan(2);
  });

  it('on the market, a route whose finished items sell high keeps crafting, Haste first', () => {
    const met = (st: ReqStatus[]) => st.filter((x) => x === 'ok' || x === 'locked').length;
    const values = [2, 2, 20, 200, 2000, 10000];
    const p = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: (st) => values[Math.min(values.length - 1, met(st))], rate: 1 } });
    expect(p.value!.stop).toBe(false);
    expect(p.ranked[0].action.kind).not.toBe('stop');
    expect(p.ranked[0].label).toMatch(/Haste/);
    expect(p.value!.final - p.value!.spend).toBeGreaterThan(p.value!.now);
  });
});

describe('build profile and goal leaning', () => {
  it('"any" attack skills drop trap levels on jewellery, keep them on trap weapons', () => {
    const atk = goal('attack');
    const any = profileGoal(atk, { attack: 'any' }, 'Amulets');
    expect(Object.keys(any.weights).some((k) => /^trap_skill/.test(k))).toBe(false);
    expect(Object.keys(profileGoal(atk, { attack: 'any' }, 'Traps').weights).some((k) => /^trap_skill/.test(k))).toBe(Object.keys(atk.weights).some((k) => /^trap_skill/.test(k)));
    const melee = profileGoal(atk, { attack: 'melee' }, 'Amulets');
    expect(Object.keys(melee.weights).some((k) => /^projectile_skill/.test(k))).toBe(false);
    // Other goals are left alone.
    expect(profileGoal(goal('life-res'), { attack: 'melee' }, 'Rings')).toBe(goal('life-res'));
  });

  it('an item leans to the goal its modifiers serve; a blank base to its class default first', () => {
    const ring = resolveItem(game, parseItemText(LIFE_RES_RING)).state!;
    expect(goalLeaning(game, ring)[0].goal.id).toBe('life-res');
    const body = resolveItem(game, parseItemText(NORMAL_BODY)).state!;
    const lean = goalLeaning(game, body);
    // Its base defences only: nothing it leans to yet.
    expect(lean[0].ratio).toBeLessThan(0.1);
    expect(lean[0].goal.id).toBe('defences');
    expect(lean.length).toBeGreaterThan(1);
  });
});
