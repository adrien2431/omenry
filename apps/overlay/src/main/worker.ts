// Engine worker: parsing, odds, advice and the planner run here so the overlay never freezes.
import { parentPort } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import {
  Game, parseItemText, isItemText, parseCurrencyStack, resolveItem, currencyCatalog, STARTER_CURRENCY, priceOf, GOALS, defaultGoal, Advisor, weaponDps, ladderOdds, rateWellOptions,
  resolveTarget, plan, evaluate, autoTarget, emptyPrices, modScore, ladders, labelOf, openSlots, gradeItem, gradeGoals, qualityTip, costStats, relaxTarget,
  type Goal, type PriceTable, type ItemState, type AdviceOption, type RankedAction, type Plan, type Target, type TargetSpec, type WellPanel, type WellReading,
} from '@omenry/engine';
import { baseKey } from '../shared/basekey.ts';
import type { AltView, Analysis, Config, TradeItemView, OptionView, WorkerRequest, PlanView, LadderView, SpendView, CatalogView } from '../shared/types.ts';

let game: Game | undefined;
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
let mainPlan: { key: string; plan: Plan; costs?: number[] } | undefined;
const altCache = new Map<string, { expected: number; costs: number[]; truncated: boolean }>();

function planKey(text: string, target: Target, cfg: Config, limits: object) {
  return JSON.stringify([pricesVersion, text, target.pool, target.base, target.ilvl, target.need, target.basePrice, target.requirements.map((r) => r.mods),
    cfg.priceOverrides, allowedOf(cfg), cfg.allowDesecration, cfg.allowFracture, cfg.allowReforge, limits]);
}
const planOpts = (cfg: Config) => ({ prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), desecration: cfg.allowDesecration, fracture: cfg.allowFracture, reforge: cfg.allowReforge !== false });

/** The saved target, completed with this item's class, base and item level. */
function targetSpecFor(cfg: Config, state: ItemState): TargetSpec | undefined {
  if (!cfg.target) return undefined;
  return { ...cfg.target, pool: cfg.target.pool ?? state.pool, base: cfg.target.base ?? game!.base(state.base)!.name, ilvl: cfg.target.ilvl ?? state.ilvl };
}
const withBase = (t: Target): Target => ({ ...t, basePrice: t.basePrice ?? 1 });

/** Ids of the goals that fit this item: the presets for its class, and the custom goal where it fits. */
const fittingGoals = (cfg: Config, s: ItemState) =>
  safe(() => gradeGoals(game!, s, cfg.customGoal ? [...GOALS, cfg.customGoal] : GOALS).map((g) => g.id));

/** The goal chip in effect: the chosen goal on the items it fits, Auto on the others (the choice is kept for later items).
 *  The panel lights its chips the same way (renderGoals). */
function goalChip(cfg: Config, s: ItemState): string {
  if (cfg.goalId === 'auto' || (cfg.goalId === 'custom' && !cfg.customGoal)) return 'auto';
  const fits = fittingGoals(cfg, s);
  return !fits || fits.includes(cfg.goalId) ? cfg.goalId : 'auto';
}

function goalOf(cfg: Config, s: ItemState, chip = goalChip(cfg, s)): Goal {
  if (chip === 'custom' && cfg.customGoal) return cfg.customGoal;
  // Auto: the goal this item is best at (same as its grade), so advice and grade agree.
  const best = chip === 'auto' ? safe(() => gradeItem(game!, s).goal.id) : undefined;
  return GOALS.find((g) => g.id === chip) ?? GOALS.find((g) => g.id === best) ?? defaultGoal(game!, s);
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

function analyze(text: string, cfg: Config, withPlan: boolean): Analysis {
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
  const goal = goalOf(cfg, state);

  let target = undefined as ReturnType<typeof resolveTarget>['target'];
  let targetErrors: string[] = [];
  const spec = targetSpecFor(cfg, state);
  if (spec) {
    if (spec.pool === state.pool) ({ target, errors: targetErrors } = resolveTarget(game, spec));
    else targetErrors = [`Your target is for ${game.pool(spec.pool!).label}; this item is ${pool.label}.`];
  }
  // No target of the player's own: an endgame base is planned toward its best-in-slot core for the goal, with every
  // currency, omen and fresh-base restart the planner knows, instead of the greedy one-click advice.
  const auto = !spec ? safe(() => autoTarget(game!, state, goal)) : undefined;
  // Starting over buys the same white base: its price from a price check this session, else 1 exalt.
  if (auto) target = { ...auto, basePrice: cfg.basePrices?.[baseKey(parsed, base.name)] };
  const ev = target ? evaluate(game, state, target) : undefined;
  const reqOf = new Map<number, number>();
  if (ev && target) {
    const sets = target.requirements.map((r) => new Set(r.mods));
    const used = new Set<number>();
    target.requirements.forEach((_, i) => {
      const j = state.mods.findIndex((m, k) => !used.has(k) && sets[i].has(m.id));
      if (j >= 0) { used.add(j); reqOf.set(j, i); }
    });
  }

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
  if (target && withPlan) {
    const t1 = Date.now();
    const tg = withBase(target);
    const limits = auto ? AUTO_LIMITS : MAIN_LIMITS;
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
      name: target.name ?? 'My target', auto: !!auto, autoSpec: auto && { pool: auto.pool, mods: auto.requirements.map((r) => ({ match: r.label, ids: r.mods })) },
      expected: reachable ? pl.expected : NaN, fromScratch: pl.fromScratch, done: pl.done,
      status: target.requirements.map((r, i) => ({ label: r.label, status: pl.status[i] })),
      ranked: (reachable ? pl.ranked : []).slice(0, 12).map((r: RankedAction) => ({
        label: r.label, items: r.items, expected: r.expected, cost: r.cost, costEstimate: r.costEstimate, pDone: r.pDone, pGain: r.pGain, pLoss: r.pLoss,
        outcomes: r.outcomes.slice(0, 6),
      })),
      path: pl.path.map((p) => ({ action: p.action, expected: p.expected })), states: pl.states, truncated: pl.truncated,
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
    grade: safe(() => gradeItem(game!, state)), goals: fittingGoals(cfg, state), qualityTip: safe(() => qualityTip(game!, state, goal)),
    odds, plan: planView, autoPlan: !!auto, tracking: tracking(cfg), ms: Date.now() - t0,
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
function well(panel: WellPanel, text: string, cfg: Config): WellReading {
  const item = text && isItemText(text) ? safe(() => load(text).state) : undefined;
  return rateWellOptions(game!, panel, item, (s, copied) => (copied || goalChip(cfg, s) !== 'auto' ? goalOf(cfg, s) : defaultGoal(game!, s)));
}

parentPort!.on('message', (m: WorkerRequest) => {
  try {
    let result: unknown;
    switch (m.type) {
      case 'init': game = new Game(JSON.parse(readFileSync(m.dataPath, 'utf8'))); result = { pools: Object.keys(game.data.pools).length, patch: game.data.meta.patch }; break;
      case 'prices': prices = m.table as PriceTable; pricesVersion++; mainPlan = undefined; altCache.clear(); result = true; break;
      case 'analyze': result = analyze(m.text, m.config, m.withPlan); break;
      case 'spend': result = spend(m.text, m.config); break;
      case 'ladders': result = laddersFor(m.text); break;
      case 'alternative': result = alternative(m.text, m.config, m.index); break;
      case 'resolveTarget': result = resolveTarget(game!, m.spec); break;
      case 'catalog': result = catalog(); break;
      case 'well': result = well(m.panel, m.text, m.config); break;
    }
    parentPort!.postMessage({ id: m.id, result });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: (e as Error).stack ?? String(e) });
  }
});
