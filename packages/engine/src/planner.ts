// Craft planner: minimum expected cost (in Exalted Orbs) to reach a target, over an abstract Markov decision process.
//
// Abstract state = rarity + status of each requirement + junk modifiers per side (+ fractured / desecrated / crafted flags).
// Transitions are computed by applying real actions to a concrete representative of each abstract state
// (the same apply() code the UI uses), then value iteration finds the cheapest policy. A "restart on a fresh
// base" action is always available, so dead ends are priced instead of ignored.
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { apply, actionItems, bonesFor, bloodvialsFor, describeAction, essenceMods, forgeClass, lichOf, FORGE_MATERIALS, LEGACY_OMENS, type Action, type FluxElement, type MarkPlan, type OmenId, type Strength } from './actions.ts';
import { type ItemState, type Bone, clone, VEILED, isJewelPool, isArmourPool, openSlots, hasPendingMarks } from './state.ts';
import { evaluate, type Target, type ReqStatus } from './target.ts';
import { priceOf, type PriceTable } from './prices.ts';
import { costStats } from './budget.ts';

export interface PlanOptions {
  prices: PriceTable;
  overrides?: Record<string, number>;
  /** Omens the player is willing to use (default: all current ones). */
  omens?: OmenId[];
  allowLegacyOmens?: boolean;
  strengths?: Strength[];
  essences?: boolean;
  desecration?: boolean;
  fracture?: boolean;
  /** 1.0 Reforging: Forgemarks (Iron, Hide, Gold, Raw Bloodstone) and Bloodvials, reforged at the bench. */
  reforge?: boolean;
  /** Extra share of `maxStates` and `timeLimitMs` the Reforging search may use after the usual one (default 0.25). */
  reforgeShare?: number;
  /** Only use these currencies (names as traded). Default: everything. */
  allowed?: string[];
  /** Allow "start over on a fresh base" (default true). */
  restart?: boolean;
  maxStates?: number;
  timeLimitMs?: number;
  revealSamples?: number;
  seed?: number;
}

export interface OutcomeSummary { label: string; p: number; kind: 'done' | 'gain' | 'same' | 'loss' | 'neutral' }

export interface RankedAction {
  action: Action | { kind: 'restart'; omens: OmenId[] };
  label: string;
  items: string[];
  /** Price of this one step, in exalts. */
  cost: number;
  costEstimate: boolean;
  /** Expected total cost to finish when taking this action now, then playing optimally. */
  expected: number;
  pDone: number;
  pGain: number;
  pLoss: number;
  outcomes: OutcomeSummary[];
  sampled?: boolean;
  approx?: string[];
}

export interface PlanStep { action: string; expected: number; state: string }

export interface Plan {
  /** Expected exalts to finish from the current item. */
  expected: number;
  /** Expected exalts from a fresh base (restart value). */
  fromScratch: number;
  done: boolean;
  status: ReqStatus[];
  ranked: RankedAction[];
  /** Most likely path under the optimal policy (for display). */
  path: PlanStep[];
  states: number;
  truncated: boolean;
  approx: string[];
  priceEstimates: string[];
  simulate(budget: number, runs?: number): Simulation;
  /** Sorted total costs of `runs` simulated crafts under the plan's policy (Infinity: never finished). Budget-free. */
  costs(runs?: number): number[];
}

export interface Simulation {
  runs: number; mean: number; p50: number; p90: number; pWithinBudget: number; avgSteps: number;
  /** Runs stopped by the safety caps before finishing: counted at what they had spent (a lower bound). */
  capped: number;
}

interface Trans {
  action: Action;
  cost: number;
  outs: [number, number][];                 // [state index, p]
  offers?: { opts: number[]; p: number }[];   // reveal: choose among options
  echo?: number;                            // reveal with Abyssal Echoes: price of one reroll
  meta: { sampled?: boolean; approx?: string[] };
}
interface Node { key: string; rep: ItemState; done: boolean; dead: boolean; trans: Trans[]; expanded: boolean }

const RESTART = -1;

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Planner {
  readonly game: Game;
  readonly target: Target;
  readonly o: Required<Omit<PlanOptions, 'overrides' | 'omens' | 'seed' | 'allowed'>> & PlanOptions;
  private nodes: Node[] = [];
  private index = new Map<string, number>();
  private sets: Set<string>[];
  private fams: Set<string>[];
  /** 1.0 Fluxes worth trying: those turning another resistance into one the target asks for. */
  private fluxes: FluxElement[];
  private priceCache = new Map<string, { ex: number; estimate: boolean }>();
  readonly estimates = new Set<string>();
  readonly approx = new Set<string>();

  constructor(game: Game, target: Target, o: PlanOptions) {
    this.game = game;
    this.target = target;
    this.o = {
      strengths: ['normal', 'greater', 'perfect'], essences: true, desecration: true, fracture: true, reforge: true, reforgeShare: 0.25, restart: true,
      maxStates: 2500, timeLimitMs: 6000, revealSamples: 150, allowLegacyOmens: false, ...o,
    };
    this.sets = target.requirements.map((r) => new Set(r.mods));
    this.fams = target.requirements.map((r) => new Set(r.mods.flatMap((id) => game.mod(id).families)));
    const types = new Set(target.requirements.flatMap((r) => r.mods.map((id) => game.mod(id).type)));
    this.fluxes = (['fire', 'cold', 'lightning'] as FluxElement[]).filter((e) => types.has(`${e[0].toUpperCase()}${e.slice(1)}Resistance`));
  }

  /** What adding this modifier means for the target: satisfies req i, takes req i's family with a bad tier, or junk. */
  private group = (m: ModDef): string => {
    const hits: number[] = [];
    this.sets.forEach((s, i) => { if (s.has(m.id)) hits.push(i); });
    if (hits.length) return `r${hits.join(',')}`;
    const w: number[] = [];
    this.fams.forEach((f, i) => { if (m.families.some((x) => f.has(x))) w.push(i); });
    if (w.length) return `w${w.join(',')}`;
    return `j${m.side}${m.domain === 'desecrated' ? 'd' : ''}`;
  };

  abstractKey(s: ItemState): { key: string; done: boolean; dead: boolean; status: ReqStatus[] } {
    const ev = evaluate(this.game, s, this.target);
    const j = { p: 0, s: 0, fp: 0, fs: 0, dp: 0, ds: 0 };
    let veil = '';
    for (const k of ev.junk) {
      const m = s.mods[k];
      if (m.unrevealed) { veil = `${m.side[0]}${m.veil?.bone ?? ''}${m.veil?.lich ?? ''}`; continue; }
      if (m.fractured) j[m.side === 'prefix' ? 'fp' : 'fs']++;
      else if (m.desecrated) j[m.side === 'prefix' ? 'dp' : 'ds']++;
      else j[m.side === 'prefix' ? 'p' : 's']++;
    }
    const flags = [
      s.mods.some((m) => m.crafted) ? 'c' : '', s.mods.some((m) => m.desecrated) ? 'd' : '', s.mods.some((m) => m.fractured) ? 'f' : '',
      // What changes the moves an item allows must split nodes: a corrupted, sanctified or unique start would otherwise
      // swallow the fresh base and every state the restart route reaches, and a catalysed start would lend the fresh
      // base its catalysing exaltation.
      s.corrupted ? 'x' : '', s.sanctified ? 'z' : '', s.unique ? 'u' : '', s.catalyst?.length && s.quality ? 'k' : '',
      s.extraCaps ? `e${s.extraCaps.prefix}${s.extraCaps.suffix}` : '',
      s.marks?.length ? `m${s.marks.map((m) => `${m.side[0]}${m.tier[0]}${m.vial ?? ''}`).sort().join('')}` : '',
      s.mods.some((m) => m.upgrade) ? 'U' : '',
    ].join('');
    const need = this.target.need ?? this.target.requirements.length;
    const possible = ev.status.filter((x) => x !== 'blocked').length;
    const dead = !!s.corrupted || !!s.sanctified || !!s.unique || possible < need;
    // Base and item level too: the fresh base is the target's, which may differ from the item's.
    const key = `${s.base}@${s.ilvl}|${s.rarity}|${ev.status.map((x) => x[0]).join('')}|${j.p}${j.s}${j.fp}${j.fs}${j.dp}${j.ds}|${veil}|${flags}`;
    return { key, done: ev.done, dead, status: ev.status };
  }

  private node(s: ItemState): number {
    const a = this.abstractKey(s);
    const i = this.index.get(a.key);
    if (i !== undefined) return i;
    this.nodes.push({ key: a.key, rep: s, done: a.done, dead: a.dead, trans: [], expanded: false });
    this.index.set(a.key, this.nodes.length - 1);
    return this.nodes.length - 1;
  }

  private price(items: string[]): { ex: number; estimate: boolean } {
    let ex = 0, estimate = false;
    for (const n of items) {
      let p = this.priceCache.get(n);
      if (!p) { p = priceOf(this.o.prices, n, this.o.overrides); this.priceCache.set(n, p); }
      ex += p.ex;
      if (p.estimate) { estimate = true; this.estimates.add(n); }
    }
    return { ex, estimate };
  }

  /** A material the player allows (no list: everything). */
  private materialOk(name: string) { return !this.o.allowed || this.o.allowed.includes(name); }

  private omenOk(o: OmenId) {
    if (!this.o.allowLegacyOmens && LEGACY_OMENS.has(o)) return false;
    return !this.o.omens || this.o.omens.includes(o);
  }

  /** Candidate actions for a concrete state. */
  actionsFor(s: ItemState): Action[] {
    const out: Action[] = [];
    const ok = (os: OmenId[]) => os.every((x) => this.omenOk(x));
    const allowed = this.o.allowed && new Set(this.o.allowed);
    const push = (a: Action) => { if (ok(a.omens) && (!allowed || actionItems(a, s).every((n) => allowed.has(n)))) out.push(a); };
    const st = this.o.strengths;
    // Marks on the item wait for the Reforging Bench: that is the move.
    if (hasPendingMarks(s)) { push({ kind: 'reforge', marks: [], omens: [] }); return out; }
    if (s.mods.some((m) => m.unrevealed)) {
      push({ kind: 'reveal', omens: [] });
      push({ kind: 'reveal', omens: ['abyssal-echoes'] });
      return out;
    }
    const relevantEss = (perfect: boolean) => {
      if (!this.o.essences) return [];
      const names = new Set<string>();
      for (const e of this.game.pool(s.pool).essences) {
        if (e.perfect !== perfect || names.has(e.essence)) continue;
        if (essenceMods(this.game, s, e.essence).some((m) => this.sets.some((x) => x.has(m.id)))) names.add(e.essence);
      }
      return [...names];
    };
    if (s.rarity === 'normal') {
      for (const k of st) push({ kind: 'transmute', strength: k, omens: [] });
      for (const oms of [[], ['sinistral-alchemy'], ['dextral-alchemy']] as OmenId[][]) push({ kind: 'alchemy', omens: oms });
    } else if (s.rarity === 'magic') {
      for (const k of st) push({ kind: 'augment', strength: k, omens: [] });
      for (const k of st) push({ kind: 'regal', strength: k, omens: [] });
      if (this.o.allowLegacyOmens) for (const om of ['sinistral-coronation', 'dextral-coronation'] as OmenId[]) push({ kind: 'regal', strength: 'normal', omens: [om] });
      for (const e of relevantEss(false)) push({ kind: 'essence', essence: e, omens: [] });
      for (const e of this.fluxes) push({ kind: 'flux', element: e, omens: [] });
      push({ kind: 'annul', omens: [] });
      for (const om of ['sinistral-annulment', 'dextral-annulment'] as OmenId[]) push({ kind: 'annul', omens: [om] });
    } else {
      const open = openSlots(s);
      for (const k of st) {
        for (const oms of [[], ['sinistral-exaltation'], ['dextral-exaltation'], ['greater-exaltation'],
          ['greater-exaltation', 'sinistral-exaltation'], ['greater-exaltation', 'dextral-exaltation']] as OmenId[][]) push({ kind: 'exalt', strength: k, omens: oms });
        if (s.catalyst?.length && s.quality) push({ kind: 'exalt', strength: k, omens: ['catalysing-exaltation'] });
        for (const oms of [[], ['whittling'], ['sinistral-erasure'], ['dextral-erasure'],
          ['whittling', 'sinistral-erasure'], ['whittling', 'dextral-erasure']] as OmenId[][]) push({ kind: 'chaos', strength: k, omens: oms });
      }
      push({ kind: 'annul', omens: [] });
      for (const om of ['sinistral-annulment', 'dextral-annulment'] as OmenId[]) push({ kind: 'annul', omens: [om] });
      if (s.mods.some((m) => m.desecrated)) push({ kind: 'annul', omens: ['light'] });
      for (const e of relevantEss(true)) {
        push({ kind: 'essence', essence: e, omens: [] });
        push({ kind: 'essence', essence: e, omens: ['sinistral-crystallisation'] });
        push({ kind: 'essence', essence: e, omens: ['dextral-crystallisation'] });
      }
      for (const e of this.fluxes) push({ kind: 'flux', element: e, omens: [] });
      if (this.o.fracture) push({ kind: 'fracture', omens: [] });
      if (this.o.reforge) for (const a of this.reforges(s)) push(a);
      if (this.o.desecration && !s.mods.some((m) => m.desecrated)) {
        const bones = bonesFor(s);
        const liches = new Set<string>();
        for (const set of this.sets) for (const id of set) { const l = lichOf(this.game.mod(id)); if (l) liches.add(l); }
        const lichOmen: Record<string, OmenId> = { ulaman: 'sovereign', amanamu: 'liege', kurgal: 'blackblooded' };
        const armourish = isJewelPool(s.pool) || isArmourPool(s.pool);
        for (const b of bones) {
          const sideOms: OmenId[][] = [[], ['sinistral-necromancy'], ['dextral-necromancy']];
          for (const so of sideOms) {
            if (so.length && open[so[0] === 'sinistral-necromancy' ? 'prefix' : 'suffix'] <= 0 && open.prefix + open.suffix > 0) continue;
            push({ kind: 'desecrate', bone: b, omens: so });
            if (!armourish) for (const l of liches) push({ kind: 'desecrate', bone: b, omens: [...so, lichOmen[l]] });
          }
        }
      }
    }
    return out;
  }

  /**
   * Mark-and-reforge moves on a rare with no fractured modifier: Forgemarks on 1-3 unwanted prefixes and / or suffixes
   * (a strength per side: Perfect where it matters, cheaper where it does not), and a Bloodmark on an unwanted suffix
   * when the target asks for a Bloodforged modifier of that vial. Unwanted modifiers holding a wanted family go first
   * (marking one frees the family). Desecrated ones cannot be marked.
   */
  private reforges(s: ItemState): Action[] {
    const cls = forgeClass(s.pool);
    if (!cls || s.mods.some((m) => m.fractured)) return [];
    const ev = evaluate(this.game, s, this.target);
    const blocks = (k: number) => this.game.mod(s.mods[k].id).families.some((f) => this.fams.some((F) => F.has(f)));
    const junk = ev.junk.filter((k) => !s.mods[k].desecrated && !s.mods[k].unrevealed && s.mods[k].id !== VEILED)
      .sort((a, b) => Number(blocks(b)) - Number(blocks(a)));
    // On a side that still misses a wanted modifier of the normal pool, every Forgemark strength is a real choice (a
    // higher minimum modifier level, a higher price). Elsewhere the new modifier is unwanted whatever the strength: the
    // mark only locks the slot as fractured junk (later Exalts and Chaos Orbs then land on the other side), so the
    // cheapest material is the only sensible one.
    const missing = { prefix: 0, suffix: 0 };
    const wantVial = new Set<string>();
    ev.status.forEach((st, i) => {
      if (st !== 'missing' && st !== 'wrong') return;
      const ms = this.target.requirements[i].mods.map((id) => this.game.mod(id));
      const normal = ms.find((m) => m.domain !== 'conquerors' && m.side !== 'corrupted');
      if (normal) missing[normal.side as Side]++;
      for (const m of ms) if (m.domain === 'conquerors') this.game.vialsOf(s.pool, m.id).forEach((v) => wantVial.add(v));
    });
    const P = junk.filter((k) => s.mods[k].side === 'prefix'), S = junk.filter((k) => s.mods[k].side === 'suffix');
    const tiers = this.o.strengths.filter((t) => FORGE_MATERIALS[cls][t] && this.materialOk(FORGE_MATERIALS[cls][t]!));
    if (!tiers.length) return [];
    const cheapest = tiers.reduce((a, b) => (this.price([FORGE_MATERIALS[cls][b]!]).ex < this.price([FORGE_MATERIALS[cls][a]!]).ex ? b : a));
    const tiersOf = (side: Side) => (missing[side] ? tiers : [cheapest]);
    const vials = bloodvialsFor(s.pool).filter((v) => wantVial.has(v));
    const what = (k: number) => this.game.mod(s.mods[k].id).affix || undefined;
    const mk = (ks: number[], tier: MarkPlan['tier'], vial?: string): MarkPlan[] => ks.map((k) => ({ index: k, tier, ...(vial ? { vial } : {}), what: what(k) }));
    const out: Action[] = [];
    for (let kp = 0; kp <= P.length; kp++) for (let ks = 0; ks <= S.length; ks++) {
      for (const vial of [undefined, ...vials]) {
        if (vial && ks >= S.length) continue;
        if (!kp && !ks && !vial) continue;
        for (const tp of kp ? tiersOf('prefix') : [cheapest]) for (const ts of ks ? tiersOf('suffix') : [cheapest]) {
          out.push({
            kind: 'reforge', omens: [],
            marks: [...mk(P.slice(0, kp), tp), ...mk(S.slice(0, ks), ts), ...(vial ? mk([S[ks]], 'blood', vial) : [])],
          });
        }
      }
    }
    return out;
  }

  /** 'usual': every move but marking (a reforge of marks already on the item is usual: the only move there);
   *  'marks': only the mark-and-reforge moves, added to a node expanded before; 'all': both. */
  private expand(i: number, rng: () => number, mode: 'usual' | 'marks' | 'all' = 'all') {
    const n = this.nodes[i];
    n.expanded = true;
    if (n.done || n.dead) return;
    let reveal: ReturnType<typeof apply> | undefined;
    for (const a of this.actionsFor(n.rep)) {
      const marking = a.kind === 'reforge' && a.marks.length > 0;
      if ((mode === 'usual' && marking) || (mode === 'marks' && !marking)) continue;
      // Both reveal variants (with / without Abyssal Echoes) share the same offers.
      const r = a.kind === 'reveal'
        ? (reveal ??= apply(this.game, n.rep, a, { group: this.group }))
        : apply(this.game, n.rep, a, { group: this.group, samples: this.o.revealSamples, rng });
      if (!r.legal) continue;
      const { ex } = this.price(actionItems(a, n.rep));
      r.approx?.forEach((x) => this.approx.add(x));
      if (r.offers) {
        const echo = a.omens.includes('abyssal-echoes') ? this.price(['Omen of Abyssal Echoes']).ex : undefined;
        n.trans.push({
          action: a, cost: 0, outs: [], echo,
          offers: compressOffers(r.offers.map((o) => ({ opts: o.options.map((st) => this.node(st)), p: o.p }))),
          meta: { sampled: r.sampled, approx: r.approx },
        });
        continue;
      }
      const m = new Map<number, number>();
      for (const o of r.outcomes) { const j = this.node(o.state); m.set(j, (m.get(j) ?? 0) + o.p); }
      n.trans.push({ action: a, cost: ex, outs: [...m.entries()], meta: { sampled: r.sampled, approx: r.approx } });
    }
  }

  private V: number[] = [];
  private startIdx = 0;
  private freshIdx = 0;
  truncated = false;

  build(start: ItemState): void {
    const t0 = Date.now();
    const rng = mulberry32(this.o.seed ?? 12345);
    this.startIdx = this.node(clone(start));
    const fresh: ItemState = {
      // A bought base: no quality, no catalyst.
      base: this.target.base ?? start.base, pool: this.target.pool, ilvl: this.target.ilvl ?? start.ilvl, rarity: 'normal', mods: [],
    };
    this.freshIdx = this.node(fresh);
    // Two phases. First exactly the search done without Reforging: every move but marking, same order, full budget,
    // so a plan never gets worse than before. Then, on an extra `reforgeShare` of the budget (states and time), the
    // mark-and-reforge moves, nearest states first (a reforge fans out into many fractured states: searched together
    // they would crowd out the usual search on a tight budget). A state left unexplored is priced at "start over", so
    // the second phase only adds choices to what the first found.
    const stateBudget = this.o.maxStates, timeBudget = this.o.timeLimitMs;
    const extra = this.o.reforge ? this.o.reforgeShare : 0;
    const depth = new Map<number, number>([[this.startIdx, 0], [this.freshIdx, 0]]);
    const order: number[] = [];
    const queue = [this.startIdx, this.freshIdx];
    let q = 0;
    while (q < queue.length) {
      const i = queue[q++];
      if (this.nodes[i].expanded) continue;
      if (this.nodes.length > stateBudget || Date.now() - t0 > timeBudget) { this.truncated = true; break; }
      const before = this.nodes.length;
      this.expand(i, rng, 'usual');
      order.push(i);
      for (let k = before; k < this.nodes.length; k++) { queue.push(k); depth.set(k, (depth.get(i) ?? 0) + 1); }
    }
    if (this.o.reforge) {
      // Bucket queue by depth: [node, true] adds the marking moves to an expanded node, [node, false] expands a new one.
      const buckets: [number, boolean][][] = [];
      const put = (d: number, x: [number, boolean]) => (buckets[d] ??= []).push(x);
      for (const i of order) put(depth.get(i) ?? 0, [i, true]);
      const marked = new Set<number>();
      outer: for (let d = 0; d < buckets.length; d++) {
        for (let k = 0; k < (buckets[d]?.length ?? 0); k++) {
          const [i, marks] = buckets[d][k];
          if (marks ? marked.has(i) : this.nodes[i].expanded) continue;
          if (this.nodes.length > stateBudget * (1 + extra) || Date.now() - t0 > timeBudget * (1 + extra)) { this.truncated = true; break outer; }
          const before = this.nodes.length;
          if (marks) marked.add(i);
          this.expand(i, rng, marks ? 'marks' : 'all');
          for (let j = before; j < this.nodes.length; j++) put(d + 1, [j, false]);
        }
      }
    }
    this.solve();
  }

  private q(n: Node, t: Trans, i: number): number {
    const V = this.V;
    if (t.offers) {
      const mins = t.offers.map((o) => ({ p: o.p, v: Math.min(...o.opts.map((j) => V[j])) }));
      if (t.echo === undefined) return mins.reduce((a, x) => a + x.p * x.v, 0);
      const e = mins.reduce((a, x) => a + x.p * x.v, 0);
      return mins.reduce((a, x) => a + x.p * Math.min(x.v, t.echo! + e), 0);
    }
    let self = 0, rest = 0;
    for (const [j, p] of t.outs) { if (j === i) self += p; else rest += p * V[j]; }
    if (self >= 1 - 1e-12) return Infinity;
    return (t.cost + rest) / (1 - self);
  }

  /** Price of "start over": base price + expected cost from a fresh base (solved as a fixed point). */
  private X = 0;
  private restartValue(): number {
    return this.o.restart ? this.X : Infinity;
  }

  private solve() {
    const N = this.nodes.length;
    // Flatten transitions into typed arrays for fast sweeps.
    const tStart = new Int32Array(N + 1);
    const T: Trans[] = [];
    for (let i = 0; i < N; i++) { tStart[i] = T.length; if (!this.nodes[i].done && !this.nodes[i].dead) T.push(...this.nodes[i].trans); }
    tStart[N] = T.length;
    const tCost = new Float64Array(T.length), tEcho = new Float64Array(T.length), tKind = new Uint8Array(T.length);
    const oStart = new Int32Array(T.length + 1);
    const oJ: number[] = [], oP: number[] = [], optStart: number[] = [], optJ: number[] = [];
    T.forEach((t, k) => {
      tCost[k] = t.cost;
      oStart[k] = oP.length;
      if (t.offers) {
        tKind[k] = t.echo === undefined ? 1 : 2; tEcho[k] = t.echo ?? 0;
        for (const o of t.offers) { oP.push(o.p); oJ.push(optStart.length); optStart.push(optJ.length); optJ.push(...o.opts); }
      } else for (const [j, p] of t.outs) { oJ.push(j); oP.push(p); }
    });
    oStart[T.length] = oP.length;
    optStart.push(optJ.length);
    const OJ = Int32Array.from(oJ), OP = Float64Array.from(oP), OS = Int32Array.from(optStart), OJJ = Int32Array.from(optJ);
    const done = this.nodes.map((n) => n.done);
    const V = new Float64Array(N);
    const fresh = this.freshIdx;
    const base = this.target.basePrice ?? 0;

    const qk = (i: number, k: number): number => {
      const a = oStart[k], b = oStart[k + 1];
      if (tKind[k] === 0) {
        let self = 0, rest = 0;
        for (let x = a; x < b; x++) { const j = OJ[x]; if (j === i) self += OP[x]; else rest += OP[x] * V[j]; }
        if (self >= 1 - 1e-12) return Infinity;
        return (tCost[k] + rest) / (1 - self);
      }
      let e = 0;
      const mins: number[] = [];
      for (let x = a; x < b; x++) {
        let m = Infinity; const o = OJ[x];
        for (let y = OS[o]; y < OS[o + 1]; y++) if (V[OJJ[y]] < m) m = V[OJJ[y]];
        mins.push(m); e += OP[x] * m;
      }
      if (tKind[k] === 1) return tCost[k] + e;
      let r = 0;
      for (let x = a; x < b; x++) r += OP[x] * Math.min(mins[x - a], tEcho[k] + e);
      return tCost[k] + r;
    };
    // Inner solve: value iteration with restart priced at X (Gauss-Seidel, reverse BFS order).
    const inner = (X: number) => {
      for (let it = 0; it < 4000; it++) {
        let delta = 0;
        for (let i = N - 1; i >= 0; i--) {
          if (done[i]) { V[i] = 0; continue; }
          let best = i === fresh ? Infinity : X;
          for (let k = tStart[i]; k < tStart[i + 1]; k++) { const q = qk(i, k); if (q < best) best = q; }
          if (!Number.isFinite(best)) best = 1e12;
          const d = Math.abs(best - V[i]);
          if (d > delta) delta = d;
          V[i] = best;
        }
        // Tolerance on the scale of real costs: when starting over is impossible, X is a huge sentinel (1e12) and
        // scaling by it would stop the sweeps long before the values settle.
        const scale = X < 1e9 ? X : V[this.startIdx] < 1e9 ? V[this.startIdx] : 1;
        if (delta < 1e-7 * Math.max(1, scale)) break;
      }
      return base + V[fresh];
    };
    if (!this.o.restart) { this.X = Infinity; inner(1e12); this.V = Array.from(V); return; }
    // Outer: X* = f(X*) with f(X) = base + V_X(fresh), f concave nondecreasing with slope < 1. Regula falsi (Illinois).
    let lo = 0, glo = inner(0) - 0;
    if (glo <= 1e-9) { this.X = 0; this.V = Array.from(V); return; }
    let hi = Math.max(1, glo * 2), ghi = inner(hi) - hi;
    while (ghi > 0 && hi < 1e11) { lo = hi; glo = ghi; hi *= 4; ghi = inner(hi) - hi; }
    let side = 0;
    for (let it = 0; it < 60 && hi - lo > 1e-4 * Math.max(1, hi); it++) {
      const x = (lo * ghi - hi * glo) / (ghi - glo);
      const g = inner(x) - x;
      if (Math.abs(g) < 1e-6 * Math.max(1, x)) { lo = hi = x; break; }
      if (g > 0) { lo = x; glo = g; if (side === 1) ghi /= 2; side = 1; }
      else { hi = x; ghi = g; if (side === -1) glo /= 2; side = -1; }
    }
    this.X = (lo + hi) / 2;
    inner(this.X);
    this.V = Array.from(V);
  }

  value(i = this.startIdx) { return this.V[i]; }

  /** Ranked actions from the current state. */
  ranked(): RankedAction[] {
    const i = this.startIdx;
    const n = this.nodes[i];
    const st0 = this.abstractKey(n.rep).status;
    const met0 = st0.filter((x) => x === 'ok' || x === 'locked').length;
    const res: RankedAction[] = [];
    for (const t of n.trans) {
      const items = actionItems(t.action, n.rep);
      const pr = this.price(items);
      // Cost of doing this once, then following the plan (a repeat of it included only if the plan would repeat it).
      const expected = t.offers ? this.q(n, t, i) : t.outs.reduce((a, [j, p]) => a + p * this.V[j], t.cost);
      let pDone = 0, pGain = 0, pLoss = 0;
      const outs: OutcomeSummary[] = [];
      const addOut = (j: number, p: number) => {
        const s = this.abstractKey(this.nodes[j].rep);
        const met = s.status.filter((x) => x === 'ok' || x === 'locked').length;
        const kind: OutcomeSummary['kind'] = s.done ? 'done' : met > met0 ? 'gain' : met < met0 ? 'loss' : j === i ? 'same' : 'neutral';
        if (s.done) pDone += p;
        if (met > met0) pGain += p;
        if (met < met0) pLoss += p;
        outs.push({ label: this.describeChange(n.rep, this.nodes[j].rep, st0, s.status), p, kind });
      };
      if (t.offers) {
        // Summarise the option the policy would pick.
        for (const o of t.offers) {
          const j = o.opts.reduce((a, b) => (this.V[b] < this.V[a] ? b : a));
          addOut(j, o.p);
        }
      } else for (const [j, p] of t.outs) addOut(j, p);
      const merged = new Map<string, OutcomeSummary>();
      for (const o of outs) { const e = merged.get(o.label); if (e) e.p += o.p; else merged.set(o.label, { ...o }); }
      res.push({
        action: t.action, label: describeAction(t.action, n.rep), items, cost: pr.ex, costEstimate: pr.estimate,
        expected, pDone, pGain, pLoss, outcomes: [...merged.values()].sort((a, b) => b.p - a.p),
        sampled: t.meta.sampled, approx: t.meta.approx,
      });
    }
    if (this.o.restart && i !== this.freshIdx) {
      res.push({
        action: { kind: 'restart', omens: [] }, label: 'Start over on a fresh base', items: [], cost: this.target.basePrice ?? 0,
        costEstimate: false, expected: this.restartValue(), pDone: 0, pGain: 0, pLoss: 0, outcomes: [],
      });
    }
    return res.sort((a, b) => a.expected - b.expected);
  }

  private describeChange(from: ItemState, to: ItemState, s0: ReqStatus[], s1: ReqStatus[]): string {
    const parts: string[] = [];
    if (from.rarity !== to.rarity) parts.push(`becomes ${to.rarity}`);
    s1.forEach((x, k) => {
      if (x === s0[k]) return;
      const label = this.target.requirements[k].label;
      if (x === 'ok' || x === 'locked') parts.push(`gets ${label}${x === 'locked' ? ' (fractured)' : ''}`);
      else if (s0[k] === 'ok' || s0[k] === 'locked') parts.push(`- loses ${label}`);
      else if (x === 'wrong') parts.push(`low tier of ${label}`);
      else if (x === 'blocked') parts.push(`${label} blocked`);
    });
    const junk = (s: ItemState, side: Side) => evaluate(this.game, s, this.target).junk.filter((k) => s.mods[k].side === side).length;
    for (const side of ['prefix', 'suffix'] as Side[]) {
      const d = junk(to, side) - junk(from, side);
      if (d > 0) parts.push(`+${d} unwanted ${side}`);
      if (d < 0) parts.push(`-${-d} unwanted ${side}`);
    }
    const ur = to.mods.find((m) => m.unrevealed);
    if (ur && !from.mods.some((m) => m.unrevealed)) parts.push(`unrevealed desecrated ${ur.side}`);
    if (!parts.length && to.mods.some((m, k) => m.fractured && !from.mods[k]?.fractured)) parts.push('fractures an unwanted modifier');
    return parts.join(', ') || 'no progress';
  }

  /** Most likely sequence under the optimal policy, for display. */
  path(maxSteps = 12): PlanStep[] {
    const steps: PlanStep[] = [];
    let i = this.startIdx;
    const seen = new Set<number>();
    for (let k = 0; k < maxSteps; k++) {
      const n = this.nodes[i];
      if (n.done) break;
      const t = this.bestTrans(i);
      if (!t) { steps.push({ action: 'Start over on a fresh base', expected: this.restartValue(), state: '' }); i = this.freshIdx; if (seen.has(i)) break; seen.add(i); continue; }
      steps.push({ action: describeAction(t.action, n.rep), expected: this.V[i], state: n.key });
      seen.add(i);
      // Follow the most likely non-self progress outcome.
      let next = -1, bp = -1;
      if (t.offers) {
        const o = t.offers.reduce((a, b) => (b.p > a.p ? b : a));
        next = o.opts.reduce((a, b) => (this.V[b] < this.V[a] ? b : a));
      } else for (const [j, p] of t.outs) if (j !== i && this.V[j] < this.V[i] && p > bp) { bp = p; next = j; }
      if (next < 0 || seen.has(next)) break;
      i = next;
    }
    return steps;
  }

  private bestTrans(i: number): Trans | undefined {
    const n = this.nodes[i];
    let best: Trans | undefined, bv = i === this.freshIdx ? Infinity : this.restartValue();
    for (const t of n.trans) { const v = this.q(n, t, i); if (v < bv - 1e-9) { bv = v; best = t; } }
    return best;
  }

  simulate(budget: number, runs = 2000, seed = 7): Simulation {
    const r = this.run(runs, seed, Math.max(budget * 20 + 1e4, this.costCap()));
    const st = costStats(r.costs, budget);
    return { runs, mean: st.mean, p50: st.p50, p90: st.p90, pWithinBudget: st.pWithinBudget, avgSteps: r.steps / runs, capped: r.capped };
  }

  /** Sorted costs of simulated crafts, for budget questions that come later (any budget, no re-run). */
  costs(runs = 1500, seed = 7): number[] {
    return this.run(runs, seed, this.costCap()).costs;
  }

  /** Spending past 60x the expected cost is so unlikely that a run stopped there loses almost nothing. */
  private costCap() {
    const v = this.V[this.startIdx];
    return Math.max(2e4, 60 * (Number.isFinite(v) ? Math.min(v, 1e9) : 0));
  }

  private policy: (Trans | null | undefined)[] = [];
  /** bestTrans, memoised: values do not change once solved. */
  private act(i: number): Trans | null {
    let t = this.policy[i];
    if (t === undefined) t = this.policy[i] = this.bestTrans(i) ?? null;
    return t;
  }

  /**
   * Plays the optimal policy `runs` times. Infinity: the run cannot finish (a dead end with no way to start over).
   * A run stopped by the safety caps (`cap` exalts, MAX_ACTIONS currency uses) keeps what it spent so far, a lower bound,
   * so long runs weigh in the mean and percentiles instead of passing for "never finished". Starting over is not a
   * step: cheap bases restarted thousands of times must not exhaust the step budget.
   */
  private run(runs: number, seed: number, cap: number): { costs: number[]; steps: number; capped: number } {
    const MAX_ACTIONS = 200_000, MAX_RESTARTS = 1_000_000;
    const rng = mulberry32(seed);
    const costs: number[] = [];
    let steps = 0, capped = 0;
    for (let r = 0; r < runs; r++) {
      let i = this.startIdx, c = 0, k = 0, restarts = 0, stopped = false;
      while (!this.nodes[i].done) {
        if (k >= MAX_ACTIONS || c >= cap || restarts >= MAX_RESTARTS) { stopped = true; break; }
        const t = this.act(i);
        if (!t) {
          // Nothing to do here: start over, unless this is already the fresh base or starting over is off.
          if (i === this.freshIdx || !this.o.restart) break;
          c += this.target.basePrice ?? 0; i = this.freshIdx; restarts++;
          continue;
        }
        k++;
        c += t.cost;
        if (t.offers) {
          const o = pick(t.offers.map((x) => [x, x.p] as const), rng);
          let j = o.opts.reduce((a, b) => (this.V[b] < this.V[a] ? b : a));
          if (t.echo !== undefined) {
            const e = t.offers.reduce((a, x) => a + x.p * Math.min(...x.opts.map((q) => this.V[q])), 0);
            if (this.V[j] > t.echo + e) { c += t.echo; const o2 = pick(t.offers.map((x) => [x, x.p] as const), rng); j = o2.opts.reduce((a, b) => (this.V[b] < this.V[a] ? b : a)); }
          }
          i = j;
        } else i = pick(t.outs, rng);
      }
      if (stopped) capped++;
      costs.push(this.nodes[i].done || stopped ? c : Infinity);
      steps += k;
    }
    return { costs: costs.sort((a, b) => a - b), steps, capped };
  }

  get stateCount() { return this.nodes.length; }
  get freshIndex() { return this.freshIdx; }
  statusOf(s: ItemState) { return this.abstractKey(s).status; }
}

/** Offers that map to the same set of abstract options are the same choice: merge them. */
function compressOffers(offers: { opts: number[]; p: number }[]) {
  const m = new Map<string, { opts: number[]; p: number }>();
  for (const o of offers) {
    const opts = [...new Set(o.opts)].sort((a, b) => a - b);
    const k = opts.join(',');
    const e = m.get(k);
    if (e) e.p += o.p; else m.set(k, { opts, p: o.p });
  }
  return [...m.values()];
}

function pick<T>(xs: readonly (readonly [T, number])[], rng: () => number): T {
  let r = rng();
  for (const [x, p] of xs) { r -= p; if (r <= 0) return x; }
  return xs[xs.length - 1][0];
}

/** One-call API: plan from the current item toward the target. */
export function plan(game: Game, start: ItemState, target: Target, o: PlanOptions): Plan {
  const p = new Planner(game, target, o);
  p.build(start);
  const ev = evaluate(game, start, target);
  return {
    expected: p.value(), fromScratch: p.value(p.freshIndex), done: ev.done, status: ev.status,
    ranked: p.ranked(), path: p.path(), states: p.stateCount, truncated: p.truncated,
    approx: [...p.approx], priceEstimates: [...p.estimates],
    simulate: (budget, runs) => p.simulate(budget, runs),
    costs: (runs) => p.costs(runs),
  };
}

export { VEILED };
