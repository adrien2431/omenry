// Engine worker: parsing, odds, advice and the planner run here so the overlay never freezes.
import { parentPort } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import {
  Game, parseItemText, isItemText, parseCurrencyStack, resolveItem, currencyCatalog, STARTER_CURRENCY, priceOf, GOALS, defaultGoal, Advisor, weaponDps, ladderOdds,
  resolveTarget, plan, evaluate, emptyPrices, modScore, ladders, labelOf, openSlots, gradeItem, qualityTip,
  type Goal, type PriceTable, type ItemState, type AdviceOption, type RankedAction,
} from '@omenry/engine';
import type { Analysis, Config, OptionView, WorkerRequest, PlanView, LadderView, SpendView, CatalogView } from '../shared/types.ts';

let game: Game | undefined;
let prices: PriceTable = emptyPrices();

function goalOf(cfg: Config, s: ItemState): Goal {
  if (cfg.goalId === 'custom' && cfg.customGoal) return cfg.customGoal;
  // Auto: the goal this item is best at (same as its grade), so advice and grade agree.
  const best = cfg.goalId === 'auto' ? safe(() => gradeItem(game!, s).goal.id) : undefined;
  return GOALS.find((g) => g.id === cfg.goalId) ?? GOALS.find((g) => g.id === best) ?? defaultGoal(game!, s);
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

function analyze(text: string, cfg: Config, withPlan: boolean): Analysis {
  const t0 = Date.now();
  if (!game) return { ok: false, error: 'Game data not loaded.', warnings: [], ms: 0 };
  if (parseCurrencyStack(text)) return { ok: false, error: 'currency', warnings: [], ms: 0 };
  if (!isItemText(text)) return { ok: false, error: 'Clipboard does not hold a PoE2 item.', warnings: [], ms: 0 };
  const { parsed, state, warnings } = load(text);
  if (!state) return { ok: false, error: warnings[0] ?? 'Unknown item.', warnings, ms: Date.now() - t0 };
  const pool = game.pool(state.pool);
  const base = game.base(state.base)!;
  const goal = goalOf(cfg, state);

  let target = undefined as ReturnType<typeof resolveTarget>['target'];
  let targetErrors: string[] = [];
  if (cfg.target) {
    const spec = { ...cfg.target, pool: cfg.target.pool ?? state.pool, base: cfg.target.base ?? base.name, ilvl: cfg.target.ilvl ?? state.ilvl };
    if (spec.pool === state.pool) ({ target, errors: targetErrors } = resolveTarget(game, spec));
    else targetErrors = [`Your target is for ${game.pool(spec.pool).label}; this item is ${pool.label}.`];
  }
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
      side: m.side, label: labelWithValues(md.text, m.values), affix: md.affix, tier: t?.tier, of: t?.of,
      fractured: m.fractured, desecrated: m.desecrated, crafted: m.crafted, value: modScore(game!, state, m.id, goal), req: reqOf.get(k),
    };
  });

  const advisor = new Advisor(game, goal, {
    prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), maxItemValue: cfg.maxItemValue,
  });
  const adv = advisor.advise(state);
  const odds: LadderView[] = state.rarity === 'normal' ? [] : ladderOdds(game, { ...state, rarity: 'rare' }).map((l) => ({
    key: l.key, side: l.side, label: l.label, p: l.p, known: l.known,
    tiers: l.tiers.map((x) => ({ tier: x.tier, p: x.p, level: x.level })), maxTier: game!.ladder(state.pool, l.key).length,
  }));

  let planView: PlanView | undefined;
  if (target && withPlan) {
    const t1 = Date.now();
    const pl = plan(game, state, { ...target, basePrice: target.basePrice ?? 1 }, {
      prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), desecration: cfg.allowDesecration, fracture: cfg.allowFracture, maxStates: 6000, timeLimitMs: 8000,
    });
    const reachable = pl.expected < 1e9;
    if (!reachable) targetErrors.push(tracking(cfg) ? 'Not reachable with the currencies you ticked. Tick more (essences, omens, Greater/Perfect orbs) or ease the target.' : 'Not reachable with crafting currency.');
    const sim = pl.done || !reachable ? undefined : pl.simulate(cfg.budget, 1500);
    planView = {
      name: target.name ?? 'My target', expected: reachable ? pl.expected : NaN, fromScratch: pl.fromScratch, done: pl.done,
      status: target.requirements.map((r, i) => ({ label: r.label, status: pl.status[i] })),
      ranked: (reachable ? pl.ranked : []).slice(0, 12).map((r: RankedAction) => ({
        label: r.label, items: r.items, expected: r.expected, cost: r.cost, costEstimate: r.costEstimate, pDone: r.pDone, pGain: r.pGain, pLoss: r.pLoss,
        outcomes: r.outcomes.slice(0, 6),
      })),
      path: pl.path.map((p) => ({ action: p.action, expected: p.expected })), states: pl.states, truncated: pl.truncated,
      approx: pl.approx, priceEstimates: pl.priceEstimates,
      sim: sim && { budget: cfg.budget, pWithinBudget: sim.pWithinBudget, p50: sim.p50, p90: sim.p90, mean: sim.mean },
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
    advice: { verdict: adv.verdict, doNow: adv.doNow && optView(adv.doNow), waitFor: adv.waitFor && optView(adv.waitFor), options: adv.options.slice(0, 30).map(optView) },
    grade: safe(() => gradeItem(game!, state)), qualityTip: safe(() => qualityTip(game!, state, goal)),
    odds, plan: planView, tracking: tracking(cfg), ms: Date.now() - t0,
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
  const a = new Advisor(game!, goal, { prices, overrides: cfg.priceOverrides, allowed: allowedOf(cfg), maxItemValue: cfg.maxItemValue });
  const r = a.spend(state, {}, 100, cfg.spendBudget);
  return { ...r, from: a.score(state), unit: goal.unit };
}

function catalog(): CatalogView {
  return {
    groups: currencyCatalog(game!).map((g) => ({ ...g, items: g.items.map((name) => { const p = priceOf(prices, name); return { name, ex: p.ex, estimate: p.estimate }; }) })),
    starter: STARTER_CURRENCY,
  };
}

function laddersFor(text: string) {
  const { state } = load(text);
  if (!state) return [];
  return ladders(game!, state.pool).map((l) => ({
    key: l.key, side: l.side, label: l.label, tiers: l.tiers.length,
    stats: [...new Set(l.tiers.flatMap((m) => m.stats.map((s) => s.id)))],
    desecrated: l.tiers[0].domain === 'desecrated', example: labelOf(l.tiers[0]),
  }));
}

parentPort!.on('message', (m: WorkerRequest) => {
  try {
    let result: unknown;
    switch (m.type) {
      case 'init': game = new Game(JSON.parse(readFileSync(m.dataPath, 'utf8'))); result = { pools: Object.keys(game.data.pools).length }; break;
      case 'prices': prices = m.table as PriceTable; result = true; break;
      case 'analyze': result = analyze(m.text, m.config, m.withPlan); break;
      case 'spend': result = spend(m.text, m.config); break;
      case 'ladders': result = laddersFor(m.text); break;
      case 'resolveTarget': result = resolveTarget(game!, m.spec); break;
      case 'catalog': result = catalog(); break;
    }
    parentPort!.postMessage({ id: m.id, result });
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: (e as Error).stack ?? String(e) });
  }
});
