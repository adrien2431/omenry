// Engine worker: parsing, odds, advice and the planner run here so the overlay never freezes.
import { parentPort } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import {
  Game, parseItemText, isItemText, parseCurrencyStack, resolveItem, currencyCatalog, STARTER_CURRENCY, priceOf, GOALS, defaultGoal, Advisor, weaponDps, ladderOdds, rateWellOptions,
  resolveTarget, plan, evaluate, bestRoute, profileGoal, emptyPrices, modScore, ladders, labelOf, openSlots, gradeItem, goalLeaning, qualityTip, costStats, relaxTarget, stashReader,
  type Goal, type PriceTable, type ItemState, type AdviceOption, type RankedAction, type Plan, type Target, type TargetSpec, type WellPanel, type WellReading, type ReqStatus, type BestRoute,
} from '@omenry/engine';
import { createHash } from 'node:crypto';
import { baseKey } from '../shared/basekey.ts';
import type { AltView, Analysis, Config, TradeItemView, OptionView, WorkerRequest, PlanView, LadderView, SpendView, CatalogView, MarketCurve, MarketProbe } from '../shared/types.ts';

let game: Game | undefined;
let readStash: ReturnType<typeof stashReader> | undefined;
let prices: PriceTable = emptyPrices();
/** Bumped when prices change: cached plans priced with the old table are stale. */
let pricesVersion = 0;

/** Budget in exalts (the panel lets the player type it in divines). */
const budgetEx = (cfg: Config) => (cfg.budgetUnit === 'div' ? cfg.budget * (prices.divineInEx || 500) : cfg.budget);

// A big plan takes seconds and ~100 MB, so only the last one is kept: a budget change or a re-copy of the same
// item reuses it. Easier versions of the target keep only their cost sample, which answers any budget.
const MAIN_LIMITS = { maxStates: 6000, timeLimitMs: 8000 };
const ALT_LIMITS = { maxStates: 3500, timeLimitMs: 2500 };
/** Best-in-slot plans run on every endgame copy: kept short so the next copy is not kept waiting (the first move holds
 *  steady well below this; the cost estimate is rougher). */
const AUTO_LIMITS = { maxStates: 4000, timeLimitMs: 3000 };
/** Quick plans that only compare the routes of an item's goals by what they are worth (the chosen one is planned again). */
const CHOICE_LIMITS = { maxStates: 1500, timeLimitMs: 1000 };
/** Most goals of an item weighed on trade: each one costs trade searches and a quick plan. */
const MAX_ROUTES = 3;
let mainPlan: { key: string; plan: Plan; costs?: number[] } | undefined;
/** The goal the panel follows for an item text (the route worth the most): the Well of Souls rates its offers on it. */
let followed: { text: string; goal: Goal } | undefined;
/** Worth of the routes compared (expected worth when done minus spend, exalts), by plan key. */
const choiceCache = new Map<string, number>();
const altCache = new Map<string, { expected: number; costs: number[]; truncated: boolean }>();

function planKey(text: string, target: Target, cfg: Config, limits: object, value?: unknown) {
  return JSON.stringify([pricesVersion, text, target.pool, target.base, target.ilvl, target.need, target.basePrice, target.requirements.map((r) => r.mods),
    cfg.priceOverrides, allowedOf(cfg), cfg.allowDesecration, cfg.allowFracture, cfg.allowReforge, limits, value]);
}
const planOpts = (cfg: Config) => ({ prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), desecration: cfg.allowDesecration, fracture: cfg.allowFracture, reforge: cfg.allowReforge !== false });

/** The saved target, completed with this item's class, base and item level. */
function targetSpecFor(cfg: Config, state: ItemState): TargetSpec | undefined {
  if (!cfg.target) return undefined;
  return { ...cfg.target, pool: cfg.target.pool ?? state.pool, base: cfg.target.base ?? game!.base(state.base)!.name, ilvl: cfg.target.ilvl ?? state.ilvl };
}
const withBase = (t: Target): Target => ({ ...t, basePrice: t.basePrice ?? 1 });

/** The trade searches that price a best route: the item's class and base, and each requirement's lowest accepted rolls.
 *  The key names the curve main caches, so the full analysis knows the curve it got is this route's. */
function marketProbe(goal: string, itemClass: string, base: string, probes: string[][], met: number): MarketProbe {
  const key = createHash('sha1').update(JSON.stringify([itemClass, base, probes])).digest('hex').slice(0, 16);
  return { key, goal, itemClass, base, probes, met };
}

/** The best routes worth weighing for an item: one per goal of its class (the player's attack kind applied), the goal
 *  it leans to most first. Goals far behind the one its modifiers already serve are left out (under half its lean);
 *  a blank base weighs them all, up to MAX_ROUTES. */
function candidateRoutes(cfg: Config, s: ItemState): { goal: Goal; route: BestRoute }[] {
  const lean = safe(() => goalLeaning(game!, s, goalsFor(cfg, s))) ?? [];
  const top = lean[0]?.ratio ?? 0;
  const out: { goal: Goal; route: BestRoute }[] = [];
  for (const { goal, ratio } of lean) {
    if (out.length >= MAX_ROUTES || (top > 0.05 && ratio < top / 2)) continue;
    const route = safe(() => bestRoute(game!, s, goal));
    if (route) out.push({ goal, route });
  }
  return out;
}

/** Met requirements: what the market curve is indexed by. */
const metCount = (status: ReqStatus[]) => status.filter((x) => x === 'ok' || x === 'locked').length;

/** The preset goals for the player's build on this item (skill levels of other attack kinds count for nothing). */
const goalsFor = (cfg: Config, s: ItemState) => GOALS.map((g) => profileGoal(g, { attack: cfg.attackKind }, s.pool));

/** The goal the item's modifiers already serve best (its grade's), the class default on a blank base. There is no goal
 *  to pick: an endgame base follows the route worth the most on trade among its goals (see bestOf). */
function goalOf(cfg: Config, s: ItemState): Goal {
  const goals = goalsFor(cfg, s);
  const best = safe(() => gradeItem(game!, s, goals).goal.id);
  return goals.find((g) => g.id === best) ?? profileGoal(defaultGoal(game!, s), { attack: cfg.attackKind }, s.pool);
}

/** Until the player ticks currencies, every move counts as available. */
const tracking = (cfg: Config) => Array.isArray(cfg.allowed);
const allowedOf = (cfg: Config) => (tracking(cfg) ? cfg.allowed! : undefined);

/** "+ +# to maximum Life (T1)" -> "+# to maximum Life (T1)". */
const outcome = (l: string) => l.replace(/^\+ (?=[+\-#\d])/, '').replace(/^\+ /, 'adds ');

function optView(o: AdviceOption): OptionView {
  return {
    label: o.label, items: o.items, have: o.have, missing: o.missing.map((m) => m.name), valuable: o.valuable,
    cost: o.cost, costEstimate: o.costEstimate, expected: o.expected, gain: o.gain, pBetter: o.pBetter, pWorse: o.pWorse,
    best: outcome(o.best.label), worst: outcome(o.worst.label), sampled: o.sampled,
  };
}

function load(text: string) {
  const parsed = parseItemText(text);
  const r = resolveItem(game!, parsed);
  return { parsed, ...r };
}

/** Lines of the item text that are not properties: requirements, item level, notes, flavour. */
const NOT_PROP = /^(Item Class|Rarity|Requires|Item Level|Note|Stack Size|Sockets):/;
function tradeView(p: ReturnType<typeof parseItemText>): TradeItemView {
  // Properties: "Name: value" lines after the header section, as the game shows them.
  const sections = p.raw.replace(/\r/g, '').split(/\n-{8}\n/).slice(1);
  const props = sections.flatMap((s) => s.split('\n')).map((l) => l.trim())
    .filter((l) => /^[A-Z][A-Za-z' ]{1,40}: \S/.test(l) && !NOT_PROP.test(l)).map((l) => l.replace(/ \((augmented|unmet)\)$/, ''));
  const mods = [...p.otherMods, ...p.mods, ...p.plainMods].filter((m) => !m.unrevealed).flatMap((m) => m.lines.map((label) => ({ kind: m.kind, label })));
  return {
    name: p.name, base: p.rarity === 'Gem' ? '' : p.baseType, itemClass: p.itemClass, rarity: p.rarity,
    ilvl: p.ilvl || undefined, quality: p.quality || undefined, corrupted: p.corrupted || undefined, props, mods,
  };
}

function analyze(text: string, cfg: Config, withPlan: boolean, whatIf = false): Analysis {
  const t0 = Date.now();
  if (!game) return { ok: false, error: 'Game data not loaded.', warnings: [], ms: 0 };
  if (parseCurrencyStack(text)) return { ok: false, error: 'currency', warnings: [], ms: 0 };
  if (!isItemText(text)) return { ok: false, error: 'Clipboard does not hold a PoE2 item.', warnings: [], ms: 0 };
  const { parsed, state, warnings } = load(text);
  // Not crafted with currency (gem, waystone, tablet, relic, logbook...), or a base the game data does not know: no
  // advice, but the trade site prices it all the same.
  if (!state) return { ok: true, warnings, ms: Date.now() - t0, trade: tradeView(parsed) };
  const pool = game.pool(state.pool);
  const base = game.base(state.base)!;
  let goal = goalOf(cfg, state);

  let target = undefined as ReturnType<typeof resolveTarget>['target'];
  let targetErrors: string[] = [];
  const spec = targetSpecFor(cfg, state);
  if (spec) {
    if (spec.pool === state.pool) ({ target, errors: targetErrors } = resolveTarget(game, spec));
    else targetErrors = [`Your target is for ${game.pool(spec.pool!).label}; this item is ${pool.label}.`];
  }
  // No target of the player's own: an endgame base follows its best route, every modifier worth having on it, weighed
  // click by click against what it costs and what such items sell for on trade, with every currency, omen, stop and
  // fresh-base restart the planner knows, instead of the greedy one-click advice. One route per goal of its class; the
  // full analysis follows the one worth the most.
  const basePrice = cfg.basePrices?.[baseKey(parsed, base.name)];
  const cands = !spec && !state.corrupted ? candidateRoutes(cfg, state).map((c) => {
    const probe = marketProbe(c.goal.id, parsed.itemClass, base.name, c.route.probes, metCount(evaluate(game!, state, c.route.target).status));
    const curve = cfg.markets?.find((m) => m.key === probe.key && m.values.length === c.route.probes.length + 1);
    return { ...c, probe, curve };
  }) : [];
  const chosen = cands.length && withPlan ? bestOf(text, cfg, state, cands, basePrice) : cands.length ? { pick: cands[0], choices: undefined } : undefined;
  const route = chosen?.pick.route;
  const auto = route?.target;
  if (chosen) goal = chosen.pick.goal;
  if (!whatIf && (withPlan || !followed || followed.text !== text)) followed = { text, goal };
  // Starting over buys the same white base: its price from a price check this session, else 1 exalt.
  if (auto) target = { ...auto, basePrice };
  const ev = target ? evaluate(game, state, target) : undefined;
  const reqOf = new Map<number, number>();
  // Which requirement each modifier meets: the planner's own matching.
  ev?.by.forEach((k, i) => { if (k >= 0) reqOf.set(k, i); });

  const mods = state.mods.map((m, k) => {
    if (m.unrevealed) return { side: m.side, label: `Unrevealed desecrated ${m.side}`, unrevealed: true, desecrated: true };
    const md = game!.mod(m.id);
    const t = game!.tier(state.pool, m.id);
    return {
      side: m.side, label: labelWithValues(md.text, m.values), affix: md.affix, tier: t?.tier, of: t?.of, key: Game.ladderKey(md) + (md.domain === 'desecrated' ? '|d' : md.domain === 'conquerors' ? '|b' : ''),
      fractured: m.fractured, desecrated: m.desecrated, crafted: m.crafted, value: modScore(game!, state, m.id, goal), req: reqOf.get(k),
    };
  });

  const advisor = new Advisor(game, goal, {
    prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), maxItemValue: cfg.maxItemValue, reforge: cfg.allowReforge !== false,
  });
  const adv = advisor.advise(state);
  const odds: LadderView[] = ladderOdds(game, { ...state, rarity: 'rare' }).map((l) => ({
    key: l.key, side: l.side, label: l.label, p: l.p, known: l.known,
    tiers: l.tiers.map((x) => ({ tier: x.tier, p: x.p, level: x.level })), maxTier: game!.ladder(state.pool, l.key).length,
  }));

  let planView: PlanView | undefined;
  if (chosen && route && target && withPlan) planView = routeView(text, cfg, state, route, withBase(target), chosen.pick.curve, goal, chosen.choices);
  else if (target && withPlan) {
    const t1 = Date.now();
    const tg = withBase(target);
    const limits = MAIN_LIMITS;
    const key = planKey(text, tg, cfg, limits);
    if (mainPlan?.key !== key) {
      mainPlan = undefined; // free the old one before building
      mainPlan = { key, plan: plan(game, state, tg, { ...planOpts(cfg), ...limits }) };
    }
    const mp = mainPlan, pl = mp.plan;
    const reachable = pl.expected < 1e9;
    if (!reachable) targetErrors.push(tracking(cfg) ? 'Not reachable with the currencies you ticked. Tick more (essences, omens, Greater/Perfect orbs) or ease the target.' : 'Not reachable with crafting currency.');
    if (!pl.done && reachable) mp.costs ??= pl.costs(1500);
    const budget = budgetEx(cfg);
    const sim = mp.costs && costStats(mp.costs, budget);
    const restartAt = tg.basePrice! + pl.fromScratch;
    planView = {
      name: target.name ?? 'My target',
      expected: reachable ? pl.expected : NaN, fromScratch: pl.fromScratch, done: pl.done,
      status: target.requirements.map((r, i) => ({ label: r.label, status: pl.status[i] })),
      ranked: (reachable ? pl.ranked : []).slice(0, 12).map((r: RankedAction) => ({
        label: r.label, items: r.items, expected: r.expected, cost: r.cost, costEstimate: r.costEstimate, pDone: r.pDone, pGain: r.pGain, pLoss: r.pLoss,
        outcomes: r.outcomes.slice(0, 6),
      })),
      path: pl.path.map((p) => ({ action: p.action, items: p.items, expected: p.expected })), states: pl.states, truncated: pl.truncated,
      approx: pl.approx, priceEstimates: pl.priceEstimates,
      sim: sim && { budget, pWithinBudget: sim.pWithinBudget, p50: sim.p50, p90: sim.p90, mean: sim.mean },
      need: target.need ?? target.requirements.length, basePrice: tg.basePrice,
      restart: reachable && pl.ranked[0]?.action.kind === 'restart',
      keepSaves: reachable && restartAt < 1e9 ? Math.max(0, restartAt - pl.expected) : undefined, // 1e12: cannot start over
      buy: mp.costs && spec?.buyPrice ? { price: spec.buyPrice, pCraftCheaper: costStats(mp.costs, spec.buyPrice).pWithinBudget } : undefined,
      errors: targetErrors, ms: Date.now() - t1,
    };
  } else if (cfg.target && targetErrors.length) {
    planView = { name: cfg.target.name ?? 'My target', expected: NaN, fromScratch: NaN, done: false, status: [], ranked: [], path: [], states: 0, truncated: false, approx: [], priceEstimates: [], errors: targetErrors, ms: 0 };
  }

  const d = weaponDps(game, state);
  return {
    ok: true, warnings,
    item: {
      name: parsed.name, base: base.name, itemClass: parsed.itemClass, pool: state.pool, poolLabel: pool.label, ilvl: state.ilvl,
      rarity: parsed.rarity === 'Unique' ? 'unique' : state.rarity, quality: state.quality, corrupted: state.corrupted, mods, open: openSlots(state),
      other: parsed.otherMods.map((m) => ({ kind: m.kind, label: m.lines.join(' / ') })),
    },
    goal: { id: goal.id, label: goal.label, unit: goal.unit, description: goal.description },
    score: advisor.score(state),
    dps: d && { phys: d.phys, ele: d.ele, aps: d.aps, total: d.total },
    advice: { verdict: adv.verdict, doNow: adv.doNow && optView(adv.doNow), waitFor: adv.waitFor && optView(adv.waitFor), options: adv.options.slice(0, 30).map(optView), reserve: adv.reserve },
    grade: safe(() => gradeItem(game!, state, goalsFor(cfg, state))), qualityTip: safe(() => qualityTip(game!, state, goal)),
    odds, plan: planView, autoPlan: !!auto, marketProbes: cands.length ? cands.map((c) => c.probe) : undefined, tracking: tracking(cfg), ms: Date.now() - t0,
  };
}

/**
 * Best-route plan of an endgame base. With the market curve, an item's worth is what comparable items sell for on
 * trade (exalts, one for one against the spend): the plan stops when no move adds more than it costs, and says when a
 * fresh base is not worth crafting at all. Without it, goal points are valued so that a craft from a white base spends
 * the budget on average.
 */
/** How a route is valued: its market curve (exalts, one for one against the spend), else its goal points at the rate
 *  that makes a craft from white spend the budget. Also the plan key part. */
function valueOf(cfg: Config, state: ItemState, route: BestRoute, curve: MarketCurve | undefined, basePrice?: number) {
  const n = route.probes.length, budget = budgetEx(cfg);
  if (!curve) return { spec: { points: route.points, budget }, key: ['budget', budget] as unknown[], scale: 1, own: 0 };
  // The item's own price check is what it sells for now: "Stop, sell" says that price, the one the price panel shows.
  // The curve prices "k of the route's modifiers" in general. When it says more than this item fetches (its rolls,
  // its base, a few dear listings), every count is scaled down by the same factor: a move is worth what it adds to
  // this item. When it says less (the item's modifiers are the dear ones), the item's price is the floor of what the
  // craft makes from it while it keeps all its modifiers (the planner's startPoints).
  const own = state.rarity !== 'normal' && cfg.itemPrice && cfg.itemPrice > 0 ? cfg.itemPrice : 0;
  const at = curve.values[Math.min(n, metCount(evaluate(game!, state, route.target).status))];
  const scale = own && at > own ? own / at : 1;
  const points = (st: ReqStatus[]) => (curve.values[Math.min(n, metCount(st))] ?? 0) * scale;
  // A white base sells for its own price (a price check of it), whatever a junk item of no requirement fetches.
  return {
    spec: { points, rate: 1, whitePoints: basePrice, startPoints: own || undefined },
    key: ['market', curve.key, curve.values, basePrice ?? null, own] as unknown[], scale, own,
  };
}

type Cand = { goal: Goal; route: BestRoute; probe: MarketProbe; curve?: MarketCurve };
/**
 * The route worth the most: with trade prices, each priced route is planned quickly and the one whose expected worth
 * when done, minus what it spends, is highest wins (the item's own modifiers count where they serve). Without prices
 * for the route the item leans to most, that route: another one is never picked only because it has prices.
 */
function bestOf(text: string, cfg: Config, state: ItemState, cands: Cand[], basePrice?: number): { pick: Cand; choices?: { goal: string; net: number }[] } {
  const priced = cands.filter((c) => c.curve);
  if (!cands[0].curve || priced.length < 2) return { pick: cands[0] };
  const choices = priced.map((c) => {
    const tg = withBase({ ...c.route.target, basePrice });
    const v = valueOf(cfg, state, c.route, c.curve, basePrice);
    const key = planKey(text, tg, cfg, CHOICE_LIMITS, v.key);
    let net = choiceCache.get(key);
    if (net === undefined) {
      const s = safe(() => plan(game!, state, tg, { ...planOpts(cfg), ...CHOICE_LIMITS, value: v.spec }).value);
      net = s ? s.rate * s.final - s.spend : -Infinity;
      if (choiceCache.size > 200) choiceCache.delete(choiceCache.keys().next().value!);
      choiceCache.set(key, net);
    }
    return { c, net };
  });
  const best = choices.reduce((a, b) => (b.net > a.net ? b : a));
  return { pick: best.c, choices: choices.map((x) => ({ goal: x.c.goal.label, net: x.net })) };
}

function routeView(text: string, cfg: Config, state: ItemState, route: BestRoute, tg: Target, curve: MarketCurve | undefined, goal: Goal, choices?: { goal: string; net: number }[]): PlanView {
  const t1 = Date.now();
  const budget = budgetEx(cfg);
  const v0 = valueOf(cfg, state, route, curve, tg.basePrice), value = v0.spec;
  const key = planKey(text, tg, cfg, AUTO_LIMITS, v0.key);
  if (mainPlan?.key !== key) {
    mainPlan = undefined; // free the old one before building
    mainPlan = { key, plan: plan(game!, state, tg, { ...planOpts(cfg), ...AUTO_LIMITS, value }) };
  }
  const mp = mainPlan, pl = mp.plan, v = pl.value!;
  if (!v.stop) mp.costs ??= pl.costs(1500);
  const sim = mp.costs && costStats(mp.costs, budget);
  const basePrice = tg.basePrice ?? 0;
  const met = metCount(pl.status);
  // What the plan counts each count of requirements worth: the item now at its own price, more modifiers at least
  // that while they keep all of its own.
  const values = curve?.values.map((x, k) => (k === met ? v.now : k > met ? Math.max(x * v0.scale, v0.own) : x * v0.scale));
  return {
    name: tg.name ?? 'Best route', auto: true,
    autoSpec: { pool: tg.pool, mods: tg.requirements.map((r) => ({ match: r.label, ids: r.mods })) },
    expected: v.spend, fromScratch: v.fresh.spend, done: v.stop,
    status: tg.requirements.map((r, i) => ({ label: r.label, status: pl.status[i] })),
    ranked: pl.ranked.slice(0, 12).map((r: RankedAction) => ({
      label: r.label, kind: r.action.kind, items: r.items, expected: r.expected, cost: r.cost, costEstimate: r.costEstimate, pDone: r.pDone, pGain: r.pGain, pLoss: r.pLoss,
      outcomes: r.outcomes.slice(0, 6), final: r.final, spend: r.spend, net: r.net,
    })),
    path: pl.path.map((p) => ({ action: p.action, items: p.items, expected: p.expected })), states: pl.states, truncated: pl.truncated,
    approx: pl.approx, priceEstimates: pl.priceEstimates,
    sim: sim && { budget, pWithinBudget: sim.pWithinBudget, p50: sim.p50, p90: sim.p90, mean: sim.mean },
    need: tg.requirements.length, basePrice,
    restart: pl.ranked[0]?.action.kind === 'restart',
    route: {
      goal: goal.label, choices, unit: curve ? 'ex' : goal.unit, market: !!curve, rate: v.rate, now: v.now, final: v.final, spend: v.spend, full: v.full, stop: v.stop,
      fresh: { final: v.fresh.final, spend: v.fresh.spend, net: v.rate * v.fresh.final - v.fresh.spend - basePrice, stop: v.fresh.stop },
      totals: curve?.totals, urls: curve?.urls, estimated: curve?.estimated, thin: curve?.thin, values, met, budget,
      own: v0.own || undefined, scale: v0.scale < 1 ? v0.scale : undefined, buy: curve?.values[tg.requirements.length],
    },
    errors: [], ms: Date.now() - t1,
  };
}

/** Extras must never break the main advice. */
function safe<T>(f: () => T): T | undefined { try { return f(); } catch { return undefined; } }

/** "+(5-8) to Strength" with the rolled value: "+7 to Strength". */
function labelWithValues(text: string, values?: number[]): string {
  if (!values?.length) return text.replace(/\n/g, ' / ');
  let i = 0;
  return text.replace(/\(-?[\d.]+--?[\d.]+\)|-?\d+(\.\d+)?/g, (m) => (i < values.length ? String(Math.abs(values[i++])) : m)).replace(/\n/g, ' / ');
}

function spend(text: string, cfg: Config): SpendView {
  const { state } = load(text);
  if (!state) throw new Error('Unknown item.');
  const goal = goalOf(cfg, state);
  const a = new Advisor(game!, goal, { prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), maxItemValue: cfg.maxItemValue, reforge: cfg.allowReforge !== false });
  const r = a.spend(state, undefined, 100, cfg.spendBudget);
  return { ...r, from: a.score(state), unit: goal.unit };
}

function catalog(): CatalogView {
  return {
    groups: currencyCatalog(game!).map((g) => ({ ...g, items: g.items.map((name) => { const p = priceOf(prices, name); return { name, ex: p.ex, estimate: p.estimate }; }) })),
    starter: STARTER_CURRENCY,
  };
}

/** Easier version number `index` of the saved target, planned from this item (one per request, so a new copy never
 *  waits long behind them). `total` says how many there are. */
function alternative(text: string, cfg: Config, index: number): { total: number; alt?: AltView } {
  const { state } = load(text);
  const spec = state && targetSpecFor(cfg, state);
  if (!state || !spec || spec.pool !== state.pool) return { total: 0 };
  const all = relaxTarget(game!, spec, state.pool);
  const r = all[index];
  if (!r) return { total: all.length };
  const { target } = resolveTarget(game!, r.spec);
  if (!target?.requirements.length) return { total: all.length };
  const tg = withBase(target);
  const key = planKey(text, tg, cfg, ALT_LIMITS);
  let res = altCache.get(key);
  if (!res) {
    const pl = plan(game!, state, tg, { ...planOpts(cfg), ...ALT_LIMITS });
    res = { expected: pl.expected, costs: pl.expected < 1e9 && !pl.done ? pl.costs(800) : [], truncated: pl.truncated };
    if (altCache.size > 60) altCache.delete(altCache.keys().next().value!);
    altCache.set(key, res);
  }
  if (!(res.expected < 1e9)) return { total: all.length };
  const st = costStats(res.costs, budgetEx(cfg));
  return {
    total: all.length,
    // The saved version keeps only what the user set: the base and item level come from the item copied later.
    alt: { kind: r.kind, label: r.label, spec: { ...r.spec, pool: cfg.target!.pool, base: cfg.target!.base, ilvl: cfg.target!.ilvl }, expected: res.expected, pWithinBudget: res.costs.length ? st.pWithinBudget : 1, p50: st.p50, p90: st.p90, truncated: res.truncated },
  };
}

/** "+(100-119) to maximum Life" -> "100" (the low end of the first roll), for the tier picker. */
function lowRoll(text: string): string {
  const m = text.match(/\((-?[\d.]+)-+(-?[\d.]+)\)|-?\d+(\.\d+)?/);
  return m ? (m[1] ?? m[0]) : '';
}

function laddersFor(text: string) {
  const { state } = load(text);
  if (!state) return [];
  return ladders(game!, state.pool).map((l) => ({
    key: l.key, side: l.side, label: l.label, tiers: l.tiers.length,
    tierList: game!.ladder(state.pool, l.key).map((m, i) => ({ tier: i + 1, level: m.level, min: lowRoll(m.text) })),
    stats: [...new Set(l.tiers.flatMap((m) => m.stats.map((s) => s.id)))],
    desecrated: l.tiers[0].domain === 'desecrated', bloodforged: l.tiers[0].domain === 'conquerors' ? game!.vialsOf(state.pool, l.tiers[0].id) : undefined,
    example: labelOf(l.tiers[0]),
  }));
}

/** The Well of Souls options read on screen, judged on the last copied item when it is the one in the Well. The
 *  copied item gets the goal the panel shows for it; a bare base gets the goal chip when it fits, else its class's. */
function well(panel: WellPanel, text: string, cfg: Config, goalId?: string): WellReading {
  const item = text && isItemText(text) ? safe(() => load(text).state) : undefined;
  // The best route is picked by the other engine: this one knows its goal by id only.
  const panelGoal = (s: ItemState) => (followed?.text === text && (!goalId || followed.goal.id === goalId) ? followed.goal
    : goalId ? safe(() => candidateRoutes(cfg, s).find((c) => c.goal.id === goalId)?.goal) : undefined);
  const goalFor = (s: ItemState, copied: boolean) => (!copied ? profileGoal(defaultGoal(game!, s), { attack: cfg.attackKind }, s.pool)
    : panelGoal(s) ?? (followed?.text === text ? followed.goal : goalOf(cfg, s)));
  return rateWellOptions(game!, panel, item, goalFor);
}

parentPort!.on('message', (m: WorkerRequest) => {
  try {
    let result: unknown;
    switch (m.type) {
      case 'init': game = new Game(JSON.parse(readFileSync(m.dataPath, 'utf8'))); result = { pools: Object.keys(game.data.pools).length, patch: game.data.meta.patch }; break;
      case 'prices': prices = m.table as PriceTable; pricesVersion++; mainPlan = undefined; altCache.clear(); result = true; break;
      case 'analyze': result = analyze(m.text, m.config, m.withPlan, m.whatIf); break;
      case 'spend': result = spend(m.text, m.config); break;
      case 'ladders': result = laddersFor(m.text); break;
      case 'alternative': result = alternative(m.text, m.config, m.index); break;
      case 'resolveTarget': result = resolveTarget(game!, m.spec); break;
      case 'catalog': result = catalog(); break;
      case 'well': result = well(m.panel, m.text, m.config, m.goalId); break;
      case 'stash': result = (readStash ??= stashReader(JSON.parse(readFileSync(m.iconsPath, 'utf8'))))(m.image); break;
    }
    parentPort!.postMessage({ id: m.id, result });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: (e as Error).stack ?? String(e) });
  }
});
