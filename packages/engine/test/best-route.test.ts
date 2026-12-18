// Best route: an endgame base weighed click by click against what each move adds to the item's worth (goal points at
// the budget's rate, or trade prices of comparable items), stops included. The Akoyan Spear case: the overlay said
// Greater Regal, the one-click advice Greater Essence of Electricity, a crafter Greater Essence of Haste.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { GOALS, bestRoute, evaluate, goalLeaning, idealItem, ladders, parseItemText, plan, profileGoal, resolveItem, score, type ItemState, type PriceTable, type ReqStatus } from '../src/index.ts';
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

// Plans of a few thousand states take seconds each: a loaded machine must not fail them on time.
describe('best route', { timeout: 60_000 }, () => {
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

describe('best route, what the review found', { timeout: 60_000 }, () => {
  const dps = goal('attack-dps');
  const route = bestRoute(game, spear, dps)!;
  const met = (st: ReqStatus[]) => st.filter((x) => x === 'ok' || x === 'locked').length;
  const curve = (values: number[]) => (st: ReqStatus[]) => values[Math.min(values.length - 1, met(st))];
  /** The move listed first is the one the plan follows: stop, start over, or the path's first step. */
  const leadsWithPolicy = (p: ReturnType<typeof plan>) => {
    if (p.value!.stop) expect(p.ranked[0].action.kind).toBe('stop');
    else if (p.ranked[0].action.kind !== 'restart') expect(p.path[0].action).toBe(p.ranked[0].label);
  };

  it('a move a hair better than stopping is the Next move, not Stop (cheaper ties never jump the policy)', () => {
    // Haste beats stopping by 0.03 ex at 100 ex: within the ranking's tie band, above the policy's.
    const p = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, allowed: ['Greater Essence of Haste'], value: { points: curve([2, 100, 107.95, 150, 180, 200]), rate: 1 } });
    leadsWithPolicy(p);
    const p2 = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: curve([2, 2, 20, 200, 2000, 10000]), rate: 1 } });
    leadsWithPolicy(p2);
  });

  it('a white base sells for its own price: no craft that ends below it, and no craft pays from white', () => {
    const white: ItemState = { ...spear, rarity: 'normal', mods: [] };
    const tg = { ...bestRoute(game, white, dps)!.target, basePrice: 37 };
    const p = plan(game, white, tg, { prices, ...LIMITS, value: { points: curve([2, 2, 20, 50, 100, 150]), rate: 1, whitePoints: 37 } });
    expect(p.value!.now).toBe(37);
    expect(p.value!.stop).toBe(true);
    expect(p.ranked[0].action.kind).toBe('stop');
    expect(p.value!.fresh.stop).toBe(true);
  });

  it('says when no craft from a fresh base pays for itself', () => {
    const p = plan(game, spear, { ...route.target, basePrice: 1 }, { prices, ...LIMITS, value: { points: curve([2, 2, 2, 2, 2, 4]), rate: 1 } });
    expect(p.value!.fresh.stop).toBe(true);
    const q = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: curve([2, 2, 20, 200, 2000, 10000]), rate: 1 } });
    expect(q.value!.fresh.stop).toBe(false);
  });

  it('five good modifiers and a sixth slot open: still a route, with one more to add', () => {
    const mods = [
      { id: top(/^Adds # to # Fire Damage$/).id, side: 'prefix' as const }, { id: top(/^Adds # to # Lightning Damage$/).id, side: 'prefix' as const },
      { id: top(/Elemental Damage with Attacks/).id, side: 'prefix' as const }, { id: top(/Attack Speed/).id, side: 'suffix' as const },
      { id: top(/Level of all Melee Skills/).id, side: 'suffix' as const },
    ];
    const r = bestRoute(game, { ...spear, rarity: 'rare', mods }, dps);
    expect(r).toBeDefined();
    expect(r!.target.kept).toBe(5);
    expect(r!.target.requirements.length).toBe(6);
  });

  it('an item with nothing left to add is still a route (the plan says stop and sell)', () => {
    const mods = [
      { id: top(/^Adds # to # Fire Damage$/).id, side: 'prefix' as const }, { id: top(/^Adds # to # Lightning Damage$/).id, side: 'prefix' as const },
      { id: top(/Elemental Damage with Attacks/).id, side: 'prefix' as const }, { id: top(/Attack Speed/).id, side: 'suffix' as const },
      { id: top(/Level of all Melee Skills/).id, side: 'suffix' as const }, { id: top(/Critical Hit Chance/).id, side: 'suffix' as const },
    ];
    const done = { ...spear, rarity: 'rare' as const, mods };
    const r = bestRoute(game, done, dps)!;
    expect(r.target.requirements.length).toBe(r.target.kept);
    const p = plan(game, done, { ...r.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: curve([2, 5, 10, 20, 50, 100, 300]), rate: 1 } });
    expect(p.value!.stop).toBe(true);
    expect(p.value!.now).toBe(300);
  });

  it('two resistance requirements met by fire and lightning count each once, each where it fits', () => {
    const rings = 'Rings';
    const res = (re: RegExp, tier: number) => {
      const l = ladders(game, rings).find((x) => re.test(x.label) && !/\|[db]$/.test(x.key))!;
      return game.ladder(rings, l.key)[tier - 1];
    };
    const ring: ItemState = {
      base: game.data.bases.find((b) => b.name === 'Gold Ring')!.id, pool: rings, ilvl: 82, rarity: 'rare',
      mods: [{ id: res(/^\+#% to Fire Resistance$/, 1).id, side: 'suffix' }, { id: res(/^\+#% to Lightning Resistance$/, 2).id, side: 'suffix' }],
    };
    const lr = goal('life-res');
    const r = bestRoute(game, ring, lr)!;
    const st = evaluate(game, ring, r.target).status;
    expect(r.points(st)).toBeCloseTo(score(game, ring, lr), 6);
    // A T3 lightning kept as its own requirement (T1-T3) and the ideal's T1-T2 resistance: T1 fire goes to the latter.
    const t3: ItemState = { ...ring, mods: [ring.mods[0], { id: res(/^\+#% to Lightning Resistance$/, 3).id, side: 'suffix' }] };
    const r3 = bestRoute(game, t3, lr)!;
    const st3 = evaluate(game, t3, r3.target).status;
    expect(st3.filter((x) => x === 'ok').length).toBe(2);
    expect(st3).not.toContain('wrong');
    expect(r3.points(st3)).toBeCloseTo(score(game, t3, lr), 6);
  });

  it('with no move allowed from white, the budget still bounds the spend on this item', () => {
    const rare: ItemState = { ...spear, rarity: 'rare' };
    const r = bestRoute(game, rare, dps)!;
    const p = plan(game, rare, { ...r.target, basePrice: 37 }, { prices, ...LIMITS, allowed: ['Perfect Exalted Orb'], value: { points: r.points, budget: 1 } });
    expect(p.value!.spend).toBeLessThanOrEqual(1.01);
  });

  it('the ideal item follows the build profile, not the first one asked for that goal', () => {
    const amulet = resolveItem(game, parseItemText(LIFE_RES_RING)).state!; // any jewellery: the cache key is what matters
    const atk = goal('attack');
    const melee = idealItem(game, amulet, profileGoal(atk, { attack: 'melee' }, amulet.pool)).mods.map((m) => m.id);
    const proj = idealItem(game, amulet, profileGoal(atk, { attack: 'projectile' }, amulet.pool)).mods.map((m) => m.id);
    const levels = (ids: string[], re: RegExp) => ids.some((id) => re.test(game.mod(id).text));
    if (levels(melee, /Melee Skills/)) expect(levels(proj, /Melee Skills/)).toBe(false);
  });

  it('a long craft is valued to the end: worth when done, spend and the Next move net agree', () => {
    // Life + two resistances on a ring, the last one rolled at 2.4% a click: hundreds of clicks, wrong rolls annulled.
    // 5000 sweeps left it 15% short and the card net 0.3 div off the Moves table.
    const ring = resolveItem(game, parseItemText(LIFE_RES_RING)).state!;
    const r = bestRoute(game, ring, goal('life-res'))!;
    const values = [1, 1, 10.8, 245.8, 8357.2];
    const met = (st: ReqStatus[]) => st.filter((x) => x === 'ok' || x === 'locked').length;
    const p = plan(game, ring, { ...r.target, basePrice: 1 }, { prices, ...LIMITS, value: { points: (st) => values[Math.min(4, met(st))], rate: 1, whitePoints: 1 } });
    const v = p.value!;
    expect(v.final).toBeCloseTo(8357.2, 1);
    expect(p.ranked[0].net!).toBeCloseTo(v.final - v.spend, 4);
    expect(p.ranked[0].final!).toBeCloseTo(v.final, 4);
  });

  it("the item's own price holds while it keeps all its modifiers: an annul that may take one off is a loss", () => {
    // It sells for 300 ex (its Dexterity, say: not a route modifier), the route's curve says 2 ex for it.
    const p = plan(game, spear, { ...route.target, basePrice: 37 }, { prices, ...LIMITS, value: { points: curve([2, 2, 20, 200, 2000, 10000]), rate: 1, startPoints: 300 } });
    expect(p.value!.now).toBe(300);
    const annul = p.ranked.find((r) => r.label === 'Orb of Annulment')!;
    expect(annul).toBeDefined();
    // Either modifier goes: below the price both ways (the Dexterity kept the 300 ex before).
    expect(annul.pLoss).toBeCloseTo(1, 6);
    leadsWithPolicy(p);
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

describe('a fractured low resistance', { timeout: 60_000 }, () => {
  const rings = 'Rings';
  const lad = (re: RegExp) => ladders(game, rings).find((x) => re.test(x.label) && !/\|[db]$/.test(x.key))!;
  const fire = lad(/^\+#% to Fire Resistance$/), cold = lad(/^\+#% to Cold Resistance$/), light = lad(/^\+#% to Lightning Resistance$/);
  const lowest = (key: string) => game.ladder(rings, key).at(-1)!.id;
  const ring: ItemState = {
    base: game.data.bases.find((b) => b.name === 'Gold Ring')!.id, pool: rings, ilvl: 82, rarity: 'rare',
    mods: [{ id: lowest(fire.key), side: 'suffix', fractured: true }],
  };

  it('closes its own element only: "any resistance" stays open through the others', () => {
    const anyRes = { pool: rings, requirements: [{ label: 'res', mods: [fire, cold, light].flatMap((l) => game.ladder(rings, l.key).slice(0, 3).map((m) => m.id)) }] };
    expect(evaluate(game, ring, anyRes).status).toEqual(['missing']);
    // A removable low roll of an element is still one to replace.
    expect(evaluate(game, { ...ring, mods: [{ id: lowest(cold.key), side: 'suffix' }] }, anyRes).status).toEqual(['wrong']);
    // Every element held for good: out of reach.
    const held = { ...ring, mods: [fire, cold, light].map((l) => ({ id: lowest(l.key), side: 'suffix' as const, fractured: true })) };
    expect(evaluate(game, held, anyRes).status).toEqual(['blocked']);
    // A fire-only requirement is blocked by it, as before.
    const fireOnly = { pool: rings, requirements: [{ label: 'fire', mods: game.ladder(rings, fire.key).slice(0, 3).map((m) => m.id) }] };
    expect(evaluate(game, ring, fireOnly).status).toEqual(['blocked']);
  });

  it('the best route still adds resistances', () => {
    const r = bestRoute(game, ring, goal('life-res'))!;
    expect(r.target.requirements.some((q) => /Resistance/.test(q.label))).toBe(true);
    expect(evaluate(game, ring, r.target).status).not.toContain('blocked');
  });
});
