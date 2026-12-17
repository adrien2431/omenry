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
  /** Best-route mode (see ValueSpec): no finish line, the plan maximises what the item ends up worth minus the spend. */
  value?: ValueSpec;
}

/**
 * Best-route mode. The requirements are the modifiers worth having (none of them is a must), and a state is worth the
 * `points` of the ones it holds (goal points: DPS, "% more damage"...). The policy maximises rate x final points - spend,
 * in exalts, and stops when no move is worth its price: a free guaranteed modifier is taken, a 1.5% gamble is not.
 */
export interface ValueSpec {
  /** Goal points of an item whose requirements have these statuses (met: 'ok' or 'locked'). */
  points(status: ReqStatus[]): number;
  /** Exalts one point is worth. Left out: the rate at which crafting this base from white spends `budget` on average. */
  rate?: number;
  /** Exalts the player puts into one such item from a white base (default 500). */
  budget?: number;
  /** Worth of a white item of the base (no modifier), when known: what the base itself sells for. Stopping on a white
   *  base keeps it, and no other count of requirements says that. */
  whitePoints?: number;
  /** Worth of the item as it is, when known (a price check of it): stopping now sells it for at least that, whatever
   *  its count of requirements says, and so does every item the craft makes from it while it keeps all its modifiers
   *  (a roll added beside them takes nothing off). Once one is gone (annulled, chaosed, marked), the price no longer
   *  holds: it may have come from that one. */
  startPoints?: number;
}

export interface ValueSummary {
  /** Exalts per point the plan uses. */
  rate: number;
  /** Points of the item now, and expected when the plan stops. */
  now: number;
  final: number;
  /** Expected exalts spent from here until the plan stops. */
  spend: number;
  /** Points with every requirement met. */
  full: number;
  /** The plan stops here: no move is worth its price. */
  stop: boolean;
  /** Same from a white base of the target: what the rate was set on. `stop`: no craft from it is worth its price. */
  fresh: { final: number; spend: number; stop: boolean };
}

export interface OutcomeSummary { label: string; p: number; kind: 'done' | 'gain' | 'same' | 'loss' | 'neutral' }

export interface RankedAction {
  action: Action | { kind: 'restart' | 'stop'; omens: OmenId[] };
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
  /** Best-route mode: expected points when the plan stops after this move, spend until then (this move included),
   *  and rate x final - spend, the figure moves are ranked by. */
  final?: number;
  spend?: number;
  net?: number;
}

/** One step of the likeliest path: what it does, the items it uses (for their icons), expected spend from there. */
export interface PlanStep { action: string; items?: string[]; expected: number; state: string }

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
  /** Best-route mode only. */
  value?: ValueSummary;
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
interface Node { key: string; rep: ItemState; done: boolean; dead: boolean; trans: Trans[]; expanded: boolean; pts: number }

/** Transitions flattened into typed arrays for fast sweeps (kind 0: outcomes, 1: offers, 2: offers with Abyssal Echoes). */
interface Flat {
  tStart: Int32Array; tCost: Float64Array; tEcho: Float64Array; tKind: Uint8Array; oStart: Int32Array;
  OJ: Int32Array; OP: Float64Array; OS: Int32Array; OJJ: Int32Array; T: Trans[];
}

/** A state's choice in best-route mode: stop, start over, or transition k of the flat arrays. */
const STOP = -1, RESTART_MOVE = -2;

const RESTART = -1;

/**
 * Solves x = A x + b (A sparse, rows of a policy: substochastic, the craft ends) by BiCGSTAB on (I - A) x = b, from
 * the x given (updated in place). False when it breaks down or stalls: the caller falls back to sweeps.
 */
function solveLinear(A: { rowStart: Int32Array; cols: Int32Array; vals: Float64Array; n: number }, b: Float64Array, x: Float64Array, rtol: number, maxIt = 3000): boolean {
  const n = A.n;
  const mul = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) {
      let s = v[i];
      for (let k = A.rowStart[i]; k < A.rowStart[i + 1]; k++) s -= A.vals[k] * v[A.cols[k]];
      out[i] = s;
    }
  };
  const dot = (u: Float64Array, v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += u[i] * v[i]; return s; };
  const r = new Float64Array(n), rh = new Float64Array(n), p = new Float64Array(n), v = new Float64Array(n), s = new Float64Array(n), t = new Float64Array(n);
  mul(x, r);
  for (let i = 0; i < n; i++) r[i] = b[i] - r[i];
  const bn = Math.sqrt(dot(b, b)), goal = rtol * Math.max(bn, 1e-300);
  if (Math.sqrt(dot(r, r)) <= goal) return true;
  rh.set(r);
  let rho = 1, alpha = 1, omega = 1;
  for (let it = 0; it < maxIt; it++) {
    const rho1 = dot(rh, r);
    if (!Number.isFinite(rho1) || rho1 === 0) return false;
    const beta = (rho1 / rho) * (alpha / omega);
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * (p[i] - omega * v[i]);
    mul(p, v);
    const d = dot(rh, v);
    if (d === 0) return false;
    alpha = rho1 / d;
    for (let i = 0; i < n; i++) s[i] = r[i] - alpha * v[i];
    if (Math.sqrt(dot(s, s)) <= goal) { for (let i = 0; i < n; i++) x[i] += alpha * p[i]; return true; }
    mul(s, t);
    const tt = dot(t, t);
    if (tt === 0) return false;
    omega = dot(t, s) / tt;
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i] + omega * s[i]; r[i] = s[i] - omega * t[i]; }
    if (Math.sqrt(dot(r, r)) <= goal) {
      // The recurrence residual drifts: confirm on the true one.
      mul(x, t);
      let e = 0;
      for (let i = 0; i < n; i++) { const d2 = b[i] - t[i]; e += d2 * d2; }
      if (Math.sqrt(e) <= 10 * goal) return true;
      for (let i = 0; i < n; i++) r[i] = b[i] - t[i];
      rh.set(r); rho = 1; alpha = 1; omega = 1; p.fill(0); v.fill(0);
      continue;
    }
    if (omega === 0 || !Number.isFinite(omega)) return false;
    rho = rho1;
  }
  return false;
}

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class Planner {
  readonly game: Game;
  readonly target: Target;
  readonly o: Required<Omit<PlanOptions, 'overrides' | 'omens' | 'seed' | 'allowed' | 'value'>> & PlanOptions;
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

  /** The start item's modifiers, by side and id, when its own price anchors the worth (see ValueSpec.startPoints). */
  private keep?: Map<string, number>;
  /** Holds every modifier the start item had: the start's own price still holds for it. */
  private pristine(s: ItemState): boolean {
    if (!this.keep) return false;
    const have = new Map<string, number>();
    for (const m of s.mods) { const k = `${m.side}|${m.id}`; have.set(k, (have.get(k) ?? 0) + 1); }
    for (const [k, n] of this.keep) if ((have.get(k) ?? 0) < n) return false;
    return true;
  }

  abstractKey(s: ItemState): { key: string; done: boolean; dead: boolean; status: ReqStatus[]; pristine: boolean } {
    const ev = evaluate(this.game, s, this.target);
    const pristine = this.pristine(s);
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
      // An anchored start: what still holds all its modifiers is worth its price, what lost one is not.
      pristine ? 'P' : '',
    ].join('');
    const need = this.target.need ?? this.target.requirements.length;
    const possible = ev.status.filter((x) => x !== 'blocked').length;
    // Best-route mode has no must: a requirement out of reach still leaves the others worth adding.
    const dead = !!s.corrupted || !!s.sanctified || !!s.unique || (!this.o.value && possible < need);
    // Base and item level too: the fresh base is the target's, which may differ from the item's.
    const key = `${s.base}@${s.ilvl}|${s.rarity}|${ev.status.map((x) => x[0]).join('')}|${j.p}${j.s}${j.fp}${j.fs}${j.dp}${j.ds}|${veil}|${flags}`;
    return { key, done: ev.done, dead, status: ev.status, pristine };
  }

  private ptsCache = new Map<string, number>();
  /** Best-route mode: points of a status vector (cached, many states share one). */
  private pointsOf(status: ReqStatus[]): number {
    const k = status.map((x) => (x === 'ok' || x === 'locked' ? 'o' : x === 'wrong' ? 'w' : '-')).join('');
    let v = this.ptsCache.get(k);
    if (v === undefined) this.ptsCache.set(k, v = this.o.value!.points(status));
    return v;
  }

  private node(s: ItemState): number {
    const a = this.abstractKey(s);
    const i = this.index.get(a.key);
    if (i !== undefined) return i;
    // Best route: no state is a finish line, every one can stop with what it holds.
    const vm = !!this.o.value, white = this.o.value?.whitePoints;
    let pts = !vm ? 0 : white !== undefined && s.rarity === 'normal' && !s.mods.length ? Math.max(white, this.pointsOf(a.status)) : this.pointsOf(a.status);
    const own = this.o.value?.startPoints;
    if (own !== undefined && a.pristine && own > pts) pts = own;
    this.nodes.push({ key: a.key, rep: s, done: vm ? false : a.done, dead: a.dead, trans: [], expanded: false, pts });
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
        // Best route: an essence of a wanted family is worth it below the wanted tiers too (a guaranteed lower roll).
        if (essenceMods(this.game, s, e.essence).some((m) => this.sets.some((x) => x.has(m.id)) || (this.o.value && m.families.some((f) => this.fams.some((F) => F.has(f)))))) names.add(e.essence);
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
    if (this.o.value?.startPoints !== undefined && start.mods.length) {
      this.keep = new Map();
      for (const m of start.mods) { const k = `${m.side}|${m.id}`; this.keep.set(k, (this.keep.get(k) ?? 0) + 1); }
    }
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
    if (this.o.value) this.solveValue(); else this.solve();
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

  /** Transitions flattened into typed arrays for fast sweeps. */
  private flat(): Flat {
    const N = this.nodes.length;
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
    return { tStart, tCost, tEcho, tKind, oStart, OJ: Int32Array.from(oJ), OP: Float64Array.from(oP), OS: Int32Array.from(optStart), OJJ: Int32Array.from(optJ), T };
  }

  private solve() {
    const N = this.nodes.length;
    const { tStart, tCost, tEcho, tKind, oStart, OJ, OP, OS, OJJ } = this.flat();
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

  // ---------------------------------------------------------------- best-route mode

  private fl?: Flat;
  /** Per state: STOP, RESTART_MOVE or the flat index of the transition the policy takes. */
  private choice = new Int32Array(0);
  /** Per state, under the policy: expected points when it stops, and exalts spent until then. */
  private fin = new Float64Array(0);
  private spd = new Float64Array(0);
  /** Exalts per point (best-route mode). */
  rate = 0;

  /** Option of offer `o` the policy keeps: the one worth the most. */
  private bestOpt(f: Flat, V: Float64Array, o: number): number {
    let j = f.OJJ[f.OS[o]];
    for (let y = f.OS[o] + 1; y < f.OS[o + 1]; y++) if (V[f.OJJ[y]] > V[j]) j = f.OJJ[y];
    return j;
  }

  /** Worth of taking transition k at state i (and again while it lands back on i), then following the policy. */
  private qValue(f: Flat, V: Float64Array, i: number, k: number): number {
    const a = f.oStart[k], b = f.oStart[k + 1];
    if (f.tKind[k] === 0) {
      let self = 0, rest = 0;
      for (let x = a; x < b; x++) { const j = f.OJ[x]; if (j === i) self += f.OP[x]; else rest += f.OP[x] * V[j]; }
      if (self >= 1 - 1e-12) return -Infinity;
      return (rest - f.tCost[k]) / (1 - self);
    }
    let e = 0;
    for (let x = a; x < b; x++) e += f.OP[x] * V[this.bestOpt(f, V, f.OJ[x])];
    if (f.tKind[k] === 1) return e - f.tCost[k];
    // Abyssal Echoes: an offer worth less than a fresh one (minus the omen) is rerolled once.
    let r = 0;
    for (let x = a; x < b; x++) r += f.OP[x] * Math.max(V[this.bestOpt(f, V, f.OJ[x])], e - f.tEcho[k]);
    return r - f.tCost[k];
  }

  /**
   * Final points and spend of transition k at state i under the policy (F, S: per-state values). `once`: the move is
   * done once, a landing back on i follows the policy from i (the ranked list); else it is repeated until it leaves i.
   */
  private follow(f: Flat, V: Float64Array, F: Float64Array, S: Float64Array, i: number, k: number, once = false): [number, number] {
    const a = f.oStart[k], b = f.oStart[k + 1];
    if (f.tKind[k] === 0) {
      let self = 0, fr = 0, sr = 0;
      for (let x = a; x < b; x++) {
        const j = f.OJ[x];
        if (j === i && !once) self += f.OP[x]; else { fr += f.OP[x] * F[j]; sr += f.OP[x] * S[j]; }
      }
      if (self >= 1 - 1e-12) return [F[i], Infinity];
      return [fr / (1 - self), (f.tCost[k] + sr) / (1 - self)];
    }
    let fe = 0, se = 0, ve = 0;
    for (let x = a; x < b; x++) { const j = this.bestOpt(f, V, f.OJ[x]); fe += f.OP[x] * F[j]; se += f.OP[x] * S[j]; ve += f.OP[x] * V[j]; }
    if (f.tKind[k] === 1) return [fe, f.tCost[k] + se];
    let fr = 0, sr = 0;
    for (let x = a; x < b; x++) {
      const j = this.bestOpt(f, V, f.OJ[x]);
      if (V[j] < ve - f.tEcho[k]) { fr += f.OP[x] * fe; sr += f.OP[x] * (f.tEcho[k] + se); } else { fr += f.OP[x] * F[j]; sr += f.OP[x] * S[j]; }
    }
    return [fr, f.tCost[k] + sr];
  }

  /**
   * Best-route values: V = max(stop: rate x points, start over, each move), by Gauss-Seidel sweeps from the stop
   * values (a lower bound, so the sweeps only go up). The rate, unless given, is the one at which crafting a white
   * base spends the budget on average: a stable exchange rate, the same for every copy of the item along the craft.
   */
  private solveValue() {
    const f = this.fl = this.flat();
    const N = this.nodes.length;
    const U = Float64Array.from(this.nodes, (n) => n.pts);
    let maxU = -Infinity;
    for (let i = 0; i < N; i++) if (U[i] > maxU) maxU = U[i];
    const V = new Float64Array(N), F = new Float64Array(N), S = new Float64Array(N);
    const choice = new Int32Array(N);
    const fresh = this.freshIdx, base = this.target.basePrice ?? 0, restart = this.o.restart;

    // The policy's own points and spend solve a sparse linear system x = A x + b (one row per state: what its choice
    // leads to). Long crafts loop for hundreds of clicks (a wrong roll, annulled, rolled again): sweeps then crawl
    // (5000 of them left the worth 15% short), a Krylov solve gets there in a few hundred products.
    const rowStart = new Int32Array(N + 1), bF = new Float64Array(N), bS = new Float64Array(N);
    let cols = new Int32Array(1024), vals = new Float64Array(1024), nnz = 0;
    const push = (j: number, p: number) => {
      if (nnz === cols.length) {
        const c2 = new Int32Array(nnz * 2), v2 = new Float64Array(nnz * 2);
        c2.set(cols); v2.set(vals); cols = c2; vals = v2;
      }
      cols[nnz] = j; vals[nnz++] = p;
    };
    const system = () => {
      nnz = 0;
      for (let i = 0; i < N; i++) {
        rowStart[i] = nnz;
        const c = choice[i];
        bF[i] = 0; bS[i] = 0;
        if (c === STOP) { bF[i] = U[i]; continue; }
        if (c === RESTART_MOVE) { push(fresh, 1); bS[i] = base; continue; }
        const a = f.oStart[c], b = f.oStart[c + 1];
        if (f.tKind[c] === 0) {
          let self = 0;
          for (let x = a; x < b; x++) if (f.OJ[x] === i) self += f.OP[x];
          const inv = 1 / (1 - self);
          for (let x = a; x < b; x++) if (f.OJ[x] !== i) push(f.OJ[x], f.OP[x] * inv);
          bS[i] = f.tCost[c] * inv;
          continue;
        }
        // Reveal offers: the option kept from each offer; with Abyssal Echoes, offers worth less than a fresh one
        // (minus the omen) rerolled once (see follow).
        let ve = 0;
        for (let x = a; x < b; x++) ve += f.OP[x] * V[this.bestOpt(f, V, f.OJ[x])];
        let reroll = 0;
        for (let x = a; x < b; x++) {
          const j = this.bestOpt(f, V, f.OJ[x]);
          if (f.tKind[c] === 2 && V[j] < ve - f.tEcho[c]) reroll += f.OP[x]; else push(j, f.OP[x]);
        }
        if (reroll > 0) for (let x = a; x < b; x++) push(this.bestOpt(f, V, f.OJ[x]), reroll * f.OP[x]);
        bS[i] = f.tCost[c] + reroll * (f.tKind[c] === 2 ? f.tEcho[c] : 0);
      }
      rowStart[N] = nnz;
    };
    /** Gauss-Seidel sweeps of the policy's system: the fallback when the Krylov solve breaks down. */
    const sweepPolicy = (rate: number) => {
      const tolS = 1e-7 * Math.max(1, base);
      for (let it = 0; it < 5000; it++) {
        let delta = 0;
        for (let i = N - 1; i >= 0; i--) {
          let fi = bF[i], si = bS[i];
          for (let x = rowStart[i]; x < rowStart[i + 1]; x++) { fi += vals[x] * F[cols[x]]; si += vals[x] * S[cols[x]]; }
          const d = Math.abs(si - S[i]) + Math.abs(fi - F[i]) * (rate || 1);
          if (!(d <= delta)) delta = d === d ? d : Infinity; // a NaN never reads as converged
          F[i] = fi; S[i] = si;
        }
        if (delta < tolS) break;
      }
    };
    const evaluate = (rate: number) => {
      system();
      const A = { rowStart, cols, vals, n: N };
      // A breakdown leaves its partial steps in x: the sweeps start again from the last good values.
      const F0 = F.slice(), S0 = S.slice();
      if (!solveLinear(A, bF, F, 1e-12) || !solveLinear(A, bS, S, 1e-12)) { F.set(F0); S.set(S0); sweepPolicy(rate); }
      for (let i = 0; i < N; i++) V[i] = rate * F[i] - S[i];
    };

    const values = (rate: number) => {
      for (let i = 0; i < N; i++) V[i] = rate * U[i];
      const tol = 1e-9 * Math.max(1, rate * Math.abs(maxU));
      // Value-iteration sweeps from the stop values (a lower bound, so they only go up) give the first policy.
      for (let it = 0; it < 300; it++) {
        let delta = 0;
        for (let i = N - 1; i >= 0; i--) {
          let best = rate * U[i];
          if (restart && i !== fresh && V[fresh] - base > best) best = V[fresh] - base;
          for (let k = f.tStart[i]; k < f.tStart[i + 1]; k++) { const q = this.qValue(f, V, i, k); if (q > best) best = q; }
          const d = best - V[i];
          if (d > delta) delta = d;
          V[i] = best;
        }
        if (delta < tol) break;
      }
      // Policy iteration: the policy's worth solved exactly, then each state switches to a move clearly better under
      // it, until none does. Ties go to stopping (no spend for nothing), then to moves before starting over.
      const eps = 1e-9 * Math.max(1, rate * Math.abs(maxU));
      let stable = false;
      for (let round = 0; round < 50; round++) {
        let changed = 0;
        for (let i = 0; i < N; i++) {
          let c = STOP, best = rate * U[i] + eps;
          for (let k = f.tStart[i]; k < f.tStart[i + 1]; k++) { const q = this.qValue(f, V, i, k); if (q > best) { best = q; c = k; } }
          if (restart && i !== fresh && V[fresh] - base > best + eps) { c = RESTART_MOVE; best = V[fresh] - base; }
          if (round > 0 && c !== choice[i]) {
            // Only a clear gain over the current choice switches it (no flip-flop between equal moves).
            const cur = choice[i], q = cur === STOP ? rate * U[i] : cur === RESTART_MOVE ? V[fresh] - base : this.qValue(f, V, i, cur);
            if (best <= q + eps) continue;
          }
          if (c !== choice[i]) changed++;
          choice[i] = c;
        }
        // Option picks of reveal offers follow the worth too: done when no choice switched and the worth held.
        if (round > 0 && !changed && stable) break;
        const before = Float64Array.from(V);
        evaluate(rate);
        let moved = 0;
        for (let i = 0; i < N; i++) moved = Math.max(moved, Math.abs(before[i] - V[i]));
        stable = moved <= 1e3 * tol;
      }
    };

    const vs = this.o.value!;
    let rate = vs.rate;
    if (rate === undefined) {
      const budget = vs.budget ?? 500;
      const gain = maxU - U[fresh];
      // The rate at which the spend from state `at` is the budget on average: it grows with the rate, so bracket the
      // budget, then bisect on a log scale. Undefined when it never gets there (no move allowed from there, or the
      // whole route costs less): any rate would do, and a huge one would buy any click at any price.
      const calibrate = (at: number): number | undefined => {
        const spend = (r: number) => { values(r); return S[at]; };
        let hi = budget / gain, sHi = spend(hi), k = 0;
        while (sHi < budget && k++ < 10) { hi *= 4; sHi = spend(hi); }
        if (sHi < budget) return undefined;
        if (sHi === budget) return hi;
        let lo = hi / 4, sLo = spend(lo);
        for (let j = 0; sLo > budget && j < 12; j++) { hi = lo; lo /= 4; sLo = spend(lo); }
        for (let j = 0; j < 14 && hi / lo > 1.02; j++) {
          const mid = Math.sqrt(lo * hi);
          if (spend(mid) <= budget) lo = mid; else hi = mid;
        }
        return lo;
      };
      // From white, else from the item itself, else the whole route worth the budget (then no plan spends more).
      rate = !(gain > 1e-9) || !(budget > 0) ? 0
        : calibrate(fresh) ?? (this.startIdx !== fresh ? calibrate(this.startIdx) : undefined) ?? budget / gain;
    }
    values(rate);
    this.rate = rate;
    this.V = Array.from(V);
    this.choice = choice; this.fin = F; this.spd = S;
  }

  /** What the policy does at state i (best-route mode). */
  private valueChoice(i: number): number { return this.choice[i] ?? STOP; }

  /** Best-route summary from the current item. */
  valueSummary(): ValueSummary {
    const i = this.startIdx, j = this.freshIdx;
    return {
      rate: this.rate, now: this.nodes[i].pts, final: this.fin[i], spend: this.spd[i], stop: this.valueChoice(i) === STOP,
      full: this.o.value!.points(this.target.requirements.map(() => 'ok')),
      fresh: { final: this.fin[j], spend: this.spd[j], stop: this.valueChoice(j) === STOP },
    };
  }

  /** Moves from the current state, best first, by rate x final points - spend (each done once, then the policy). */
  private rankedValue(): RankedAction[] {
    const f = this.fl!, i = this.startIdx, n = this.nodes[i];
    const V = Float64Array.from(this.V), F = this.fin, S = this.spd;
    const st0 = this.abstractKey(n.rep).status;
    const res: RankedAction[] = [];
    const describe = (j: number) => this.describeChange(n.rep, this.nodes[j].rep, st0, this.abstractKey(this.nodes[j].rep).status);
    // The policy's own choice leads the list: the Next move shown is the move the forecast and the path follow.
    const choice = this.valueChoice(i);
    let chosen: RankedAction | undefined;
    n.trans.forEach((t, idx) => {
      const k = f.tStart[i] + idx;
      if (n.dead || k >= f.tStart[i + 1]) return;
      const items = actionItems(t.action, n.rep);
      const pr = this.price(items);
      const [final, spend] = this.follow(f, V, F, S, i, k, true);
      // Where the move lands: each outcome, or the option kept from each offer.
      const lands: [number, number][] = t.offers ? t.offers.map((o) => [o.opts.reduce((a, b) => (V[b] > V[a] ? b : a)), o.p]) : t.outs;
      let pDone = 0, pGain = 0, pLoss = 0, net = -t.cost;
      const merged = new Map<string, OutcomeSummary>();
      for (const [j, p] of lands) {
        const m = this.nodes[j];
        const full = this.abstractKey(m.rep).done;
        net += p * V[j];
        if (full) pDone += p;
        if (m.pts > n.pts + 1e-9) pGain += p;
        if (m.pts < n.pts - 1e-9) pLoss += p;
        const label = describe(j);
        const kind: OutcomeSummary['kind'] = full ? 'done' : m.pts > n.pts + 1e-9 ? 'gain' : m.pts < n.pts - 1e-9 ? 'loss' : j === i ? 'same' : 'neutral';
        const e = merged.get(label);
        if (e) e.p += p; else merged.set(label, { label, p, kind });
      }
      if (t.offers) net = this.qValue(f, V, i, k);
      const entry: RankedAction = {
        action: t.action, label: describeAction(t.action, n.rep), items, cost: pr.ex, costEstimate: pr.estimate,
        expected: spend, final, spend, net, pDone, pGain, pLoss, outcomes: [...merged.values()].sort((a, b) => b.p - a.p),
        sampled: t.meta.sampled, approx: t.meta.approx,
      };
      if (k === choice) chosen = entry;
      res.push(entry);
    });
    const stop: RankedAction = {
      action: { kind: 'stop', omens: [] }, label: 'Stop: keep the item as it is', items: [], cost: 0, costEstimate: false,
      expected: 0, final: n.pts, spend: 0, net: this.rate * n.pts, pDone: 0, pGain: 0, pLoss: 0, outcomes: [],
    };
    res.push(stop);
    if (choice === STOP) chosen = stop;
    if (this.o.restart && i !== this.freshIdx) {
      const j = this.freshIdx, base = this.target.basePrice ?? 0;
      res.push({
        action: { kind: 'restart', omens: [] }, label: 'Start over on a fresh base', items: [], cost: base, costEstimate: false,
        expected: base + S[j], final: F[j], spend: base + S[j], net: V[j] - base, pDone: 0, pGain: 0, pLoss: 0, outcomes: [],
      });
      if (choice === RESTART_MOVE) chosen = res[res.length - 1];
    }
    // Near-equal worth (within a thousandth of the rate x points scale): the cheaper move first, after the policy's.
    const tol = 1e-3 * Math.max(1, this.rate * Math.abs(n.pts));
    res.sort((a, b) => (Math.abs(b.net! - a.net!) > tol ? b.net! - a.net! : a.cost - b.cost));
    if (chosen) { res.splice(res.indexOf(chosen), 1); res.unshift(chosen); }
    return res;
  }

  /** Most likely sequence under the best-route policy, until it stops. */
  private pathValue(maxSteps = 12): PlanStep[] {
    const f = this.fl!, steps: PlanStep[] = [], seen = new Set<number>();
    const V = Float64Array.from(this.V);
    let i = this.startIdx;
    for (let k = 0; k < maxSteps; k++) {
      const c = this.valueChoice(i), n = this.nodes[i];
      if (c === STOP) { if (k) steps.push({ action: 'Stop: keep the item as it is', expected: 0, state: n.key }); break; }
      if (c === RESTART_MOVE) {
        steps.push({ action: 'Start over on a fresh base', expected: this.spd[i], state: n.key });
        if (seen.has(this.freshIdx)) break;
        seen.add(i); i = this.freshIdx; continue;
      }
      const t = f.T[c];
      steps.push({ action: describeAction(t.action, n.rep), items: actionItems(t.action, n.rep), expected: this.spd[i], state: n.key });
      seen.add(i);
      // "If it works": the likeliest landing worth more than here (the move paid off), else the likeliest one.
      const lands: [number, number][] = t.offers ? t.offers.map((o) => [o.opts.reduce((a, b) => (V[b] > V[a] ? b : a)), o.p]) : t.outs;
      const up = lands.filter(([j]) => j !== i && V[j] > V[i] + 1e-9);
      const pool = up.length ? up : lands.filter(([j]) => j !== i);
      const next = pool.reduce((a, b) => (b[1] > a[1] ? b : a), [-1, -1])[0];
      if (next < 0 || seen.has(next)) break;
      i = next;
    }
    return steps;
  }

  /** Simulated crafts under the best-route policy: sorted spends, and the final points of each run (same order). */
  private runValue(runs: number, seed: number): { costs: number[]; finals: number[]; steps: number; capped: number } {
    const MAX_ACTIONS = 100_000, cap = Math.max(2e4, 60 * (this.spd[this.startIdx] || 0));
    const f = this.fl!, rng = mulberry32(seed), V = this.V;
    const out: [number, number][] = [];
    let steps = 0, capped = 0;
    for (let r = 0; r < runs; r++) {
      let i = this.startIdx, c = 0, k = 0;
      for (;;) {
        const ch = this.valueChoice(i);
        if (ch === STOP) break;
        if (k >= MAX_ACTIONS || c >= cap) { capped++; break; }
        if (ch === RESTART_MOVE) { c += this.target.basePrice ?? 0; i = this.freshIdx; k++; continue; }
        const t = f.T[ch];
        k++;
        c += t.cost;
        if (t.offers) {
          const best = (o: { opts: number[] }) => o.opts.reduce((a, b) => (V[b] > V[a] ? b : a));
          let j = best(pick(t.offers.map((x) => [x, x.p] as const), rng));
          if (t.echo !== undefined) {
            const e = t.offers.reduce((a, x) => a + x.p * V[best(x)], 0);
            if (V[j] < e - t.echo) { c += t.echo; j = best(pick(t.offers.map((x) => [x, x.p] as const), rng)); }
          }
          i = j;
        } else i = pick(t.outs, rng);
      }
      out.push([c, this.nodes[i].pts]);
      steps += k;
    }
    out.sort((a, b) => a[0] - b[0]);
    return { costs: out.map((x) => x[0]), finals: out.map((x) => x[1]), steps, capped };
  }

  /** Ranked actions from the current state. */
  ranked(): RankedAction[] {
    if (this.o.value) return this.rankedValue();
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
    if (this.o.value) return this.pathValue(maxSteps);
    const steps: PlanStep[] = [];
    let i = this.startIdx;
    const seen = new Set<number>();
    for (let k = 0; k < maxSteps; k++) {
      const n = this.nodes[i];
      if (n.done) break;
      const t = this.bestTrans(i);
      if (!t) { steps.push({ action: 'Start over on a fresh base', expected: this.restartValue(), state: '' }); i = this.freshIdx; if (seen.has(i)) break; seen.add(i); continue; }
      steps.push({ action: describeAction(t.action, n.rep), items: actionItems(t.action, n.rep), expected: this.V[i], state: n.key });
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
    const r = this.o.value ? this.runValue(runs, seed) : this.run(runs, seed, Math.max(budget * 20 + 1e4, this.costCap()));
    const st = costStats(r.costs, budget);
    return { runs, mean: st.mean, p50: st.p50, p90: st.p90, pWithinBudget: st.pWithinBudget, avgSteps: r.steps / runs, capped: r.capped };
  }

  /** Sorted costs of simulated crafts, for budget questions that come later (any budget, no re-run). */
  costs(runs = 1500, seed = 7): number[] {
    if (this.o.value) return this.runValue(runs, seed).costs;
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
  const value = o.value ? p.valueSummary() : undefined;
  return {
    // Best route: no finish line, "expected" is the spend until the plan stops.
    expected: value ? value.spend : p.value(), fromScratch: value ? value.fresh.spend : p.value(p.freshIndex), done: value ? value.stop : ev.done, status: ev.status, value,
    ranked: p.ranked(), path: p.path(), states: p.stateCount, truncated: p.truncated,
    approx: [...p.approx], priceEstimates: [...p.estimates],
    simulate: (budget, runs) => p.simulate(budget, runs),
    costs: (runs) => p.costs(runs),
  };
}

export { VEILED };
