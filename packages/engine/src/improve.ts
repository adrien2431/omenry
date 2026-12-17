// "Improve" mode: with the currency I have, what should I click next to make this item better for my goal?
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { apply, actionItems, bloodvialsFor, bonesFor, describeAction, forgeMaterial, LEGACY_OMENS, type Action, type OmenId, type Strength, type Outcome } from './actions.ts';
import { type ItemState, type Bone, stateKey, openSlots, isFlaskPool, hasPendingMarks } from './state.ts';
import { score, type Goal } from './score.ts';
import { priceOf, type PriceTable } from './prices.ts';
import { labelOf } from './target.ts';

/** Item name -> count the player owns. */
export type Inventory = Record<string, number>;

export interface AdviceOptions {
  prices: PriceTable;
  overrides?: Record<string, number>;
  /** What the player owns (counts). Without it every action counts as available. */
  inventory?: Inventory;
  /** Currencies the player is willing to use, in any amount. Takes precedence over `inventory`. */
  allowed?: string[];
  /** Do not suggest items worth more than this (exalts) unless the player allows it. */
  maxItemValue?: number;
  allowLegacyOmens?: boolean;
  /** 1.0 Reforging moves (Forgemarks, Bloodvials); default on. */
  reforge?: boolean;
  samples?: number;
  seed?: number;
}

export interface AdviceOption {
  action: Action;
  label: string;
  items: string[];
  have: boolean;
  missing: { name: string; need: number; have: number }[];
  valuable: boolean;
  cost: number;
  costEstimate: boolean;
  expected: number;
  gain: number;
  pBetter: number;
  pWorse: number;
  best: { score: number; label: string };
  worst: { score: number; label: string };
  /** Score distribution: [score, p], sorted ascending. */
  dist: [number, number][];
  sampled?: boolean;
  note?: string;
}

export interface SpendResult {
  runs: number;
  mean: number;
  p10: number;
  p50: number;
  p90: number;
  /** Average count used per item name. */
  used: Record<string, number>;
  /** Most common first steps. */
  firstSteps: string[];
}

export interface Advice {
  goal: Goal;
  current: number;
  options: AdviceOption[];
  /** Set when gains count open affixes at what a Greater Exalted Orb would add there (white endgame bases). */
  reserve?: string;
  doNow?: AdviceOption;
  waitFor?: AdviceOption;
  verdict: string;
}

/** Item level from which a base is crafted for the endgame (grade.ts calls lower items leveling items). */
export const ENDGAME_ILVL = 70;

/** Points one open affix is worth: what a Greater Exalted Orb adds there on average. */
export type Reserve = Record<Side, number>;

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Actions worth considering to improve an item (not to reach an exact target). */
export function improveActions(game: Game, s: ItemState, allowLegacy = false, reforge = true): Action[] {
  const out: Action[] = [];
  const ok = (os: OmenId[]) => allowLegacy || os.every((o) => !LEGACY_OMENS.has(o));
  const push = (a: Action) => { if (ok(a.omens)) out.push(a); };
  const st: Strength[] = ['normal', 'greater', 'perfect'];
  const ess = (perfect: boolean) => [...new Set(game.pool(s.pool).essences.filter((e) => e.perfect === perfect).map((e) => e.essence))];
  if (s.corrupted || s.sanctified || s.unique) return out;
  if (hasPendingMarks(s)) { if (s.rarity === 'rare') push({ kind: 'reforge', marks: [], omens: [] }); return out; }
  if (s.mods.some((m) => m.unrevealed)) { push({ kind: 'reveal', omens: [] }); return out; }
  const flask = isFlaskPool(s.pool); // magic only: no Regal, Alchemy or essence
  if (s.rarity === 'normal') {
    for (const k of st) push({ kind: 'transmute', strength: k, omens: [] });
    if (!flask) push({ kind: 'alchemy', omens: [] });
  } else if (s.rarity === 'magic') {
    for (const k of st) push({ kind: 'augment', strength: k, omens: [] });
    if (!flask) for (const k of st) push({ kind: 'regal', strength: k, omens: [] });
    if (!flask) for (const e of ess(false)) push({ kind: 'essence', essence: e, omens: [] });
  } else {
    const open = openSlots(s);
    for (const k of st) {
      for (const oms of [[], ['sinistral-exaltation'], ['dextral-exaltation'], ['greater-exaltation']] as OmenId[][]) push({ kind: 'exalt', strength: k, omens: oms });
      if (s.catalyst?.length && s.quality) push({ kind: 'exalt', strength: k, omens: ['catalysing-exaltation'] });
      for (const oms of [[], ['whittling'], ['sinistral-erasure'], ['dextral-erasure']] as OmenId[][]) push({ kind: 'chaos', strength: k, omens: oms });
    }
    for (const e of ess(true)) push({ kind: 'essence', essence: e, omens: [] });
    if (!s.mods.some((m) => m.desecrated)) {
      for (const b of bonesFor(s)) {
        push({ kind: 'desecrate', bone: b, omens: [] });
        if (open.prefix > 0 && open.suffix > 0) {
          push({ kind: 'desecrate', bone: b, omens: ['sinistral-necromancy'] });
          push({ kind: 'desecrate', bone: b, omens: ['dextral-necromancy'] });
        }
      }
    }
    // Reforging, one mark: a Greater or Perfect Forgemark on any modifier (it becomes a fractured one of the same side),
    // or a Bloodvial on a suffix. Several marks at once are the planner's (Target / Next move).
    if (reforge && !s.mods.some((m) => m.fractured)) {
      s.mods.forEach((m, index) => {
        if (m.desecrated || m.unrevealed) return;
        const what = game.mod(m.id).affix || undefined;
        for (const tier of ['greater', 'perfect'] as const) if (forgeMaterial(s.pool, tier)) push({ kind: 'reforge', omens: [], marks: [{ index, tier, what }] });
        if (m.side === 'suffix') for (const vial of bloodvialsFor(s.pool)) if (game.bloodforged(s.pool, vial).length) push({ kind: 'reforge', omens: [], marks: [{ index, tier: 'blood', vial, what }] });
      });
    }
  }
  return out;
}

function addedMod(from: ItemState, to: ItemState): ModDef['id'] | undefined {
  const before = new Set(from.mods.map((m) => m.id));
  return to.mods.find((m) => !before.has(m.id))?.id;
}

export class Advisor {
  readonly game: Game;
  readonly goal: Goal;
  readonly o: AdviceOptions;
  private rng: () => number;
  private memo = new Map<string, AdviceOption[]>();

  constructor(game: Game, goal: Goal, o: AdviceOptions) {
    this.game = game;
    this.goal = goal;
    this.o = { maxItemValue: 20, samples: 300, ...o };
    this.rng = mulberry32(o.seed ?? 99);
  }

  score(s: ItemState) { return score(this.game, s, this.goal); }

  private outcomeLabel(from: ItemState, to: ItemState): string {
    const id = addedMod(from, to);
    const removed = from.mods.find((m) => !to.mods.some((x) => x.id === m.id));
    const parts: string[] = [];
    if (removed && removed.id !== '#veiled') parts.push(`- ${labelOf(this.game.mod(removed.id))}`);
    if (id && id !== '#veiled') {
      const m = this.game.mod(id);
      const t = this.game.tier(to.pool, id);
      parts.push(`+ ${labelOf(m)}${t ? ` (T${t.tier})` : ''}`);
    }
    if (to.mods.some((m) => m.unrevealed)) parts.push('+ unrevealed desecrated mod');
    return parts.join(', ') || 'no change';
  }

  /** Scores of the outcomes of one action ([score, p, label]). Desecration is valued by revealing and keeping the best of 3. */
  private evaluate(s: ItemState, a: Action, value: (x: ItemState) => number): { outs: [number, number, string][]; sampled?: boolean; illegal?: string; approx?: string[] } {
    const r = apply(this.game, s, a, { samples: this.o.samples, rng: this.rng });
    if (!r.legal) return { outs: [], illegal: r.reason };
    const outs: [number, number, string][] = [];
    const best = (opts: ItemState[]) => opts.reduce((x, y) => (value(y) > value(x) ? y : x));
    if (r.offers) {
      for (const o of r.offers) { const b = best(o.options); outs.push([value(b), o.p, this.outcomeLabel(s, b)]); }
      return { outs, sampled: true, approx: r.approx };
    }
    for (const o of r.outcomes as Outcome[]) {
      if (o.state.mods.some((m) => m.unrevealed)) {
        // Value the desecration by its reveal: keep the best option.
        const rv = apply(this.game, o.state, { kind: 'reveal', omens: [] }, { samples: Math.max(60, Math.floor((this.o.samples ?? 300) / 3)), rng: this.rng });
        for (const f of rv.offers ?? []) { const b = best(f.options); outs.push([value(b), o.p * f.p, this.outcomeLabel(s, b)]); }
        continue;
      }
      outs.push([value(o.state), o.p, this.outcomeLabel(s, o.state)]);
    }
    return { outs, sampled: r.sampled || outs.length > 0 && r.outcomes.some((o) => o.state.mods.some((m) => m.unrevealed)), approx: r.approx };
  }

  /**
   * A white endgame base is crafted affix by affix with floored currency (Greater / Perfect Transmutation, Augmentation,
   * Regal, Exalted Orbs, essences), never with an Orb of Alchemy: its four unfloored mods take slots a better roll would
   * have filled. Points gained now cannot see that (4 random mods beat 1 good one), so on such a base every open affix of
   * the finished rare counts at what a Greater Exalted Orb would add there. Magic and rare items keep raw points: each of
   * their moves adds one mod at most, so they already compare like for like. Leveling items keep them too: mods now win.
   */
  reserve(s: ItemState): Reserve | undefined {
    if (s.rarity !== 'normal' || s.ilvl < ENDGAME_ILVL || isFlaskPool(s.pool) || s.corrupted || s.sanctified || s.unique) return undefined;
    const rare: ItemState = { ...s, rarity: 'rare' };
    const base = this.score(rare);
    const side = (omen: OmenId) => {
      const r = apply(this.game, rare, { kind: 'exalt', strength: 'greater', omens: [omen] }, { samples: this.o.samples, rng: this.rng });
      if (!r.legal) return 0;
      return Math.max(0, r.outcomes.reduce((a, o) => a + o.p * (this.score(o.state) - base), 0));
    };
    return { prefix: side('sinistral-exaltation'), suffix: side('dextral-exaltation') };
  }

  /** Score plus the reserve of each affix still open on the finished rare. */
  private valuer(rs: Reserve | undefined): (x: ItemState) => number {
    if (!rs) return (x) => this.score(x);
    return (x) => { const o = openSlots({ ...x, rarity: 'rare' }); return this.score(x) + rs.prefix * o.prefix + rs.suffix * o.suffix; };
  }

  private priceOf(name: string) { return priceOf(this.o.prices, name, this.o.overrides); }

  options(s: ItemState, inv = this.o.inventory): AdviceOption[] {
    const allowed = this.allowedSet;
    const key = stateKey(s) + '|' + JSON.stringify(inv ?? null) + (allowed ? '|a' : '');
    const hit = this.memo.get(key);
    if (hit) return hit;
    const value = this.valuer(this.reserve(s));
    const cur = value(s);
    const res: AdviceOption[] = [];
    for (const a of improveActions(this.game, s, this.o.allowLegacyOmens, this.o.reforge !== false)) {
      const ev = this.evaluate(s, a, value);
      if (ev.illegal || !ev.outs.length) continue;
      const items = actionItems(a, s);
      const need = new Map<string, number>();
      for (const n of items) need.set(n, (need.get(n) ?? 0) + 1);
      const missing = allowed
        ? [...need.entries()].filter(([n]) => !allowed.has(n)).map(([name, k]) => ({ name, need: k, have: 0 }))
        : [...need.entries()].filter(([n, k]) => inv && (inv[n] ?? 0) < k).map(([name, k]) => ({ name, need: k, have: inv?.[name] ?? 0 }));
      let cost = 0, est = false, valuable = false;
      for (const n of items) { const p = this.priceOf(n); cost += p.ex; est ||= p.estimate; if (p.ex > this.o.maxItemValue!) valuable = true; }
      const merged = new Map<number, number>();
      let expected = 0, pBetter = 0, pWorse = 0;
      let best = { score: -Infinity, label: '' }, worst = { score: Infinity, label: '' };
      for (const [sc, p, label] of ev.outs) {
        expected += sc * p;
        if (sc > cur + 1e-9) pBetter += p;
        if (sc < cur - 1e-9) pWorse += p;
        const k = Math.round(sc * 100) / 100;
        merged.set(k, (merged.get(k) ?? 0) + p);
        if (sc > best.score) best = { score: sc, label };
        if (sc < worst.score) worst = { score: sc, label };
      }
      res.push({
        action: a, label: describeAction(a, s), items, have: !missing.length, missing, valuable, cost, costEstimate: est,
        expected, gain: expected - cur, pBetter, pWorse, best, worst,
        dist: [...merged.entries()].sort((x, y) => x[0] - y[0]), sampled: ev.sampled,
      });
    }
    res.sort((x, y) => y.gain - x.gain || x.cost - y.cost);
    this.memo.set(key, res);
    return res;
  }

  /** The recommendation: best affordable action now, and what to wait for. */
  advise(s: ItemState): Advice {
    const cur = this.score(s);
    const opts = this.options(s);
    const useful = opts.filter((o) => o.gain > 1e-6 && !o.valuable);
    // Among near-equal gains prefer the cheaper one.
    const pick = (xs: AdviceOption[]) => {
      if (!xs.length) return undefined;
      const top = Math.max(...xs.map((x) => x.gain));
      return xs.filter((x) => x.gain >= top * 0.9).sort((a, b) => a.cost - b.cost || b.gain - a.gain)[0];
    };
    const doNow = pick(useful.filter((o) => o.have));
    const any = pick(useful);
    const waitFor = any && (!doNow || (any !== doNow && any.gain > doNow.gain * 1.25 + 1e-6)) && !any.have ? any : undefined;
    const u = this.goal.unit;
    const f = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1));
    let verdict: string;
    if (s.corrupted) verdict = 'Corrupted: this item cannot be changed any more.';
    else if (!opts.length) verdict = 'Nothing can improve this item with currency.';
    else if (doNow && doNow.pWorse === 0) verdict = `Use ${doNow.label}: +${f(doNow.gain)} ${u} on average, cannot get worse.`;
    else if (doNow) verdict = `Use ${doNow.label}: +${f(doNow.gain)} ${u} on average (${Math.round(doNow.pBetter * 100)}% better, ${Math.round(doNow.pWorse * 100)}% worse).`;
    else if (waitFor) verdict = `Nothing you own helps. Get ${waitFor.missing.map((m) => `${m.need - m.have} ${m.name}`).join(' + ')} first.`;
    else verdict = 'Keep it: no affordable action improves this item on average.';
    if (doNow && waitFor) verdict += ` Better if you wait: ${waitFor.label} (+${f(waitFor.gain)} ${u}; missing ${waitFor.missing.map((m) => `${m.need - m.have} ${m.name}`).join(' + ')}).`;
    const reserve = this.reserve(s) && 'Endgame base: each open affix counts at what a Greater Exalted Orb would add there, so moves that fill slots with low tiers (Orb of Alchemy) score below zero.';
    return { goal: this.goal, current: cur, options: opts, doNow, waitFor, verdict, reserve };
  }

  private get allowedSet(): Set<string> | undefined {
    return this.o.allowed ? (this._allowed ??= new Set(this.o.allowed)) : undefined;
  }
  private _allowed?: Set<string>;

  /**
   * Simulates spending greedily (best affordable action until nothing helps).
   * With `budget` (exalts) the allowed currencies are unlimited but the total spent stays under the budget.
   */
  /** `inv`: what the player holds, spent down as the runs go; left out, every currency counts as available. */
  spend(s: ItemState, inv?: Inventory, runs = 150, budget = Infinity): SpendResult {
    const finals: number[] = [];
    const used: Record<string, number> = {};
    const first = new Map<string, number>();
    for (let r = 0; r < runs; r++) {
      let st = s;
      const left = inv && { ...inv };
      let spent = 0;
      for (let step = 0; step < 30; step++) {
        const o = this.options(st, this.allowedSet ? undefined : left).filter((x) => x.have && !x.valuable && x.gain > 1e-6 && spent + x.cost <= budget);
        if (!o.length) break;
        const top = Math.max(...o.map((x) => x.gain));
        const a = o.filter((x) => x.gain >= top * 0.9).sort((x, y) => x.cost - y.cost)[0];
        if (step === 0) first.set(a.label, (first.get(a.label) ?? 0) + 1);
        spent += a.cost;
        for (const n of a.items) { if (left) left[n] = (left[n] ?? 0) - 1; used[n] = (used[n] ?? 0) + 1 / runs; }
        const res = apply(this.game, st, a.action, { samples: 60, rng: this.rng });
        if (res.offers) {
          const off = pickP(res.offers.map((x) => [x, x.p] as const), this.rng);
          st = off.options.reduce((x, y) => (this.score(y) > this.score(x) ? y : x));
        } else {
          st = pickP(res.outcomes.map((x) => [x.state, x.p] as const), this.rng);
          if (st.mods.some((m) => m.unrevealed)) {
            const rv = apply(this.game, st, { kind: 'reveal', omens: [] }, { samples: 60, rng: this.rng });
            const off = pickP((rv.offers ?? []).map((x) => [x, x.p] as const), this.rng);
            if (off) st = off.options.reduce((x, y) => (this.score(y) > this.score(x) ? y : x));
          }
        }
      }
      finals.push(this.score(st));
    }
    finals.sort((a, b) => a - b);
    const q = (p: number) => finals[Math.min(finals.length - 1, Math.floor(p * finals.length))];
    return {
      runs, mean: finals.reduce((a, x) => a + x, 0) / runs, p10: q(0.1), p50: q(0.5), p90: q(0.9), used,
      firstSteps: [...first.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k),
    };
  }
}

function pickP<T>(xs: readonly (readonly [T, number])[], rng: () => number): T {
  let r = rng();
  for (const [x, p] of xs) { r -= p; if (r <= 0) return x; }
  return xs[xs.length - 1]?.[0];
}

export function advise(game: Game, s: ItemState, goal: Goal, o: AdviceOptions): Advice {
  return new Advisor(game, goal, o).advise(s);
}
