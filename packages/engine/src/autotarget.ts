// Auto target: the best-in-slot core an expert would craft this item toward, so "improve" mode can be planned with the
// same exact planner as a hand-made target (omens, annulment, Omen of Light, Abyssal Echoes, fracturing, essences,
// desecration, starting over on a fresh base), instead of the greedy one-click advice.
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { type ItemState, type ItemMod, isFlaskPool, caps, VEILED } from './state.ts';
import { score, type Goal } from './score.ts';
import { idealItem } from './grade.ts';
import { ladders, labelOf, requirementFromLadder, evaluate, type LadderInfo, type ReqStatus, type Requirement, type Target } from './target.ts';
import { ENDGAME_ILVL } from './improve.ts';

export interface AutoTargetOptions {
  /** Requirements to craft toward on top of the ones the item already meets (default 3 on a fresh base, 2 after). */
  fresh?: number;
  /** Cap on all requirements: each one multiplies the planner's states (default 4). */
  max?: number;
  /** Tiers accepted below the best one the item level can roll (default 1: T1-T2 on an item level 82 base). */
  slack?: number;
}

export interface AutoTarget extends Target {
  /** Requirements the item already meets, in the target's order. */
  kept: number;
}

/** What a mod is, with its element left out: fire, cold and lightning resistance (or added damage) read the same. */
const kind = (m: ModDef) => `${m.side}|${m.stats.map((x) => x.id.replace(/fire|cold|lightning/g, 'X')).sort().join(',')}`;

/** Ladders that only differ from `ref` by their element and whose best reachable tier is worth at least `share` of it. */
function peers(game: Game, s: ItemState, goal: Goal, all: LadderInfo[], ref: ModDef, share: number): { l: LadderInfo; top: ModDef }[] {
  const rare: ItemState = { ...s, rarity: 'rare', mods: [] };
  const base = score(game, rare, goal);
  const val = (m: ModDef) => score(game, { ...rare, mods: [{ id: m.id, side: m.side as Side }] }, goal) - base;
  const want = val(ref) * share;
  const out: { l: LadderInfo; top: ModDef }[] = [];
  for (const l of all) {
    if (l.side !== ref.side) continue;
    const top = game.ladder(s.pool, l.key).find((m) => m.level <= s.ilvl);
    if (top && kind(top) === kind(ref) && val(top) >= want - 1e-9) out.push({ l, top });
  }
  return out;
}

interface RankedReq { req: Requirement; side: Side; v: number; rep?: ItemMod; low?: ItemMod }

/** The requirement for a modifier of the ideal (or of the item): its ladder at T1 to T(best reachable + slack), merged
 *  with the ladders that only differ by their element (any of fire, cold or lightning resistance meets it). `rep` is
 *  the tier the requirement stands for when it is valued: the weighted median of its band at this item level. */
function requirementFor(game: Game, s: ItemState, goal: Goal, all: LadderInfo[], md: ModDef, slack: number, minTier = 0): { req: Requirement; rep?: ItemMod; low?: ItemMod } {
  const group = peers(game, s, goal, all, md, 0.9);
  if (!group.length) {
    // A modifier of the item no ladder top matches (an essence or desecrated one): its own ladder, its own tier.
    const l = all.find((x) => x.tiers.some((m) => m.id === md.id));
    const req = l ? requirementFromLadder(game, s.pool, l, Math.max(minTier, game.tier(s.pool, md.id)?.tier ?? 99)) : { label: labelOf(md), mods: [md.id] };
    return { req: req.mods.includes(md.id) ? req : { ...req, mods: [...req.mods, md.id] }, rep: { id: md.id, side: md.side as Side } };
  }
  const parts = group.map((p) => requirementFromLadder(game, s.pool, p.l, Math.max(minTier, (game.tier(s.pool, p.top.id)?.tier ?? 1) + slack)));
  // "+#% to Fire Resistance (T1-T2)" x3 -> "+#% to Fire/Cold/Lightning Resistance (T1-T2)".
  const els = parts.map((r) => r.label.match(/Fire|Cold|Lightning/)?.[0]);
  const label = parts.length > 1 && els.every(Boolean) ? parts[0].label.replace(els[0]!, els.join('/')) : parts.map((r) => r.label).join(' or ');
  const mods = [...new Set(parts.flatMap((r) => r.mods))];
  // The tier it stands for: weighted median of the normal tiers of the first ladder this item level rolls in the band.
  const own = new Set(parts[0].mods);
  const tiers = game.ladder(s.pool, group[0].l.key).filter((m) => m.level <= s.ilvl);
  // Below the band: what a lower roll of the family (the requirement's 'wrong' status) is typically worth.
  return { req: { label, mods }, rep: median(game, s.pool, tiers.filter((m) => own.has(m.id))), low: median(game, s.pool, tiers.filter((m) => !own.has(m.id))) };
}

/** Weighted median (by spawn weight) of tiers listed best first. */
function median(game: Game, pool: string, tiers: ModDef[]): ItemMod | undefined {
  if (!tiers.length) return undefined;
  const w = tiers.map((m) => Math.max(1e-9, game.weightOf(pool, m.id)));
  const half = w.reduce((a, x) => a + x, 0) / 2;
  let acc = 0, k = 0;
  for (; k < tiers.length - 1; k++) { acc += w[k]; if (acc >= half) break; }
  return { id: tiers[k].id, side: tiers[k].side as Side };
}

/** Requirements from the ideal item for the goal, most valuable first (a merged requirement listed once per ideal mod). */
function idealRequirements(game: Game, s: ItemState, goal: Goal, slack: number): { reqs: RankedReq[]; all: LadderInfo[] } {
  const all = ladders(game, s.pool);
  const ideal = idealItem(game, s, goal, s.ilvl).mods;
  if (!ideal.length) return { reqs: [], all };
  const rare: ItemState = { ...s, rarity: 'rare' };
  const full = score(game, { ...rare, mods: ideal }, goal);
  const ranked = ideal.map((m) => ({ m, v: full - score(game, { ...rare, mods: ideal.filter((x) => x !== m) }, goal) })).sort((a, b) => b.v - a.v);
  const reqs: RankedReq[] = [];
  const groups = new Map<string, { req: Requirement; rep?: ItemMod; low?: ItemMod }>();
  for (const { m, v } of ranked) {
    const md = game.mod(m.id);
    // Interchangeable ladders (fire / cold / lightning resistance) share one accepted set: with two of them in the ideal,
    // two requirements accept any of the three, so any two resistances meet them.
    // A modifier no ladder top matches (essence or desecrated only) is a requirement of its own.
    const key = peers(game, s, goal, all, md, 0.9).map((p) => p.l.key).sort().join('&') || `own:${md.id}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = requirementFor(game, s, goal, all, md, slack));
    reqs.push({ req: g.req, rep: g.rep, low: g.low, side: md.side as Side, v });
  }
  return { reqs, all };
}

const endgameBase = (s: ItemState) => !(s.unique || s.corrupted || s.sanctified || s.ilvl < ENDGAME_ILVL || isFlaskPool(s.pool));

/**
 * The target: requirements already met by the item's good mods (never thrown away by the plan), then the next best
 * mods of the ideal item for the goal, at T1-T2 of what the item level rolls. Interchangeable mods (fire, cold or
 * lightning resistance) are one requirement that any of them meets, as buyers and BiS lists treat them.
 * Undefined when the item is not an endgame crafting base or nothing is left to add.
 */
export function autoTarget(game: Game, s: ItemState, goal: Goal, o: AutoTargetOptions = {}): AutoTarget | undefined {
  if (!endgameBase(s)) return undefined;
  const slack = o.slack ?? 1, max = o.max ?? 4;
  const { reqs } = idealRequirements(game, s, goal, slack);
  if (!reqs.length) return undefined;
  const cap = caps({ ...s, rarity: 'rare' });

  // Met requirements first (the plan must keep them), then the most valuable missing ones.
  const st = evaluate(game, s, { pool: s.pool, requirements: reqs.map((r) => r.req) }).status;
  const met = reqs.filter((_, i) => st[i] === 'ok' || st[i] === 'locked');
  const missing = reqs.filter((_, i) => st[i] === 'missing' || st[i] === 'wrong');
  const fresh = o.fresh ?? (met.length ? 2 : 3);
  const chosen = [...met];
  const sides = { prefix: met.filter((r) => r.side === 'prefix').length, suffix: met.filter((r) => r.side === 'suffix').length };
  for (const r of missing) {
    if (chosen.length >= Math.max(max, met.length + 1) || chosen.length - met.length >= fresh) break;
    if (sides[r.side] >= cap[r.side]) continue;
    sides[r.side]++;
    chosen.push(r);
  }
  if (chosen.length === met.length) return undefined;
  return { pool: s.pool, base: s.base, ilvl: s.ilvl, requirements: chosen.map((r) => r.req), name: 'Best in slot', kept: met.length };
}

export interface BestRouteOptions {
  /** Most requirements to plan with: each one multiplies the planner's states (default 5). */
  max?: number;
  /** Tiers accepted below the best one the item level can roll (default 1). */
  slack?: number;
}

export interface BestRoute {
  target: AutoTarget;
  /** Goal points of an item holding the requirements met in `status` (on top of its base, implicits and quality). */
  points(status: ReqStatus[]): number;
  /** Per requirement, the lowest roll it accepts as item text ("+120 to maximum Life"), one line per ladder it
   *  accepts: what a trade search for comparable items asks (see probeLines). */
  probes: string[][];
}

/** Lowest accepted roll of each normal ladder a requirement accepts, as item text with the tier minimums. */
export function probeLines(game: Game, pool: string, req: Requirement): string[] {
  const floor = new Map<string, ModDef>();
  for (const id of req.mods) {
    const m = game.mod(id), t = game.tier(pool, id);
    if (!t || m.domain === 'desecrated' || m.domain === 'conquerors') continue;
    const cur = floor.get(t.key);
    if (!cur || t.tier > game.tier(pool, cur.id)!.tier) floor.set(t.key, m);
  }
  return [...floor.values()].map((m) => m.text.split('\n')[0].replace(/\((-?[\d.]+)-+(-?[\d.]+)\)/g, '$1'));
}

/**
 * Best route: what a crafter weighs at each click. Every modifier worth having on this item is a requirement, none a
 * must: the item's own good modifiers (even outside the ideal: a T1 crit kept on a physical weapon), then the ideal's
 * most valuable ones, up to `max` and the affix caps. `points` values any mix of them with the goal's own score (weapon
 * DPS multiplies flat damage, % damage and speed), each met requirement counted at the item's own roll, or at the
 * typical tier of its band when the plan adds it. The planner's best-route mode (PlanOptions.value) weighs it against
 * the spend. Undefined when the item is not an endgame crafting base or holds nothing worth keeping or adding.
 */
export function bestRoute(game: Game, s: ItemState, goal: Goal, o: BestRouteOptions = {}): BestRoute | undefined {
  if (!endgameBase(s)) return undefined;
  const slack = o.slack ?? 1, max = o.max ?? 5;
  const { reqs, all } = idealRequirements(game, s, goal, slack);
  const rare: ItemState = { ...s, rarity: 'rare' };
  const cap = caps(rare);
  const per = reqs.length ? reqs.reduce((a, r) => a + r.v, 0) / reqs.length : 0;
  if (!(per > 0)) return undefined;

  // The item's own modifiers worth a quarter of an ideal one: requirements too, at their own tier at least.
  const now = score(game, rare, goal);
  const ownReqs: RankedReq[] = [];
  for (const im of s.mods) {
    if (im.id === VEILED || im.unrevealed) continue;
    const v = now - score(game, { ...rare, mods: rare.mods.filter((x) => x !== im) }, goal);
    if (v < per * 0.25) continue;
    const md = game.mod(im.id);
    const inIdeal = reqs.find((r) => r.req.mods.includes(im.id));
    if (inIdeal) continue;
    const g = requirementFor(game, s, goal, all, md, slack, game.tier(s.pool, im.id)?.tier ?? 0);
    ownReqs.push({ req: g.req.mods.includes(im.id) ? g.req : { ...g.req, mods: [...g.req.mods, im.id] }, rep: g.rep, low: g.low, side: md.side as Side, v });
  }
  const cands = [...ownReqs, ...reqs];
  const st = evaluate(game, s, { pool: s.pool, requirements: cands.map((r) => r.req) }).status;
  const met = cands.filter((_, i) => st[i] === 'ok' || st[i] === 'locked');
  const chosen = [...met];
  const sides = { prefix: met.filter((r) => r.side === 'prefix').length, suffix: met.filter((r) => r.side === 'suffix').length };
  // Requirements drawing on the same ladders can be met together only once per ladder: a lower Spirit kept on the item
  // and the ideal's T1-T2 Spirit are one slot, not two (three resistance requirements over fire, cold and lightning fit).
  const laddersOf = (r: RankedReq) => new Set(r.req.mods.map((id) => Game.ladderKey(game.mod(id))));
  const fits = (r: RankedReq) => {
    const mine = laddersOf(r), union = new Set(mine);
    let n = 1;
    for (const c of chosen) {
      const ls = laddersOf(c);
      if (![...ls].some((k) => mine.has(k))) continue;
      n++;
      for (const k of ls) union.add(k);
    }
    return n <= union.size;
  };
  cands.forEach((r, i) => {
    // Room for one more past `max` when the item already holds that many good modifiers (a sixth slot still open).
    if (st[i] === 'ok' || st[i] === 'locked' || st[i] === 'blocked' || chosen.length >= Math.max(max, met.length + 1)) return;
    if (sides[r.side] >= cap[r.side] || !fits(r)) return;
    sides[r.side]++;
    chosen.push(r);
  });
  // Nothing to add (every slot holds a modifier worth keeping): still a route, which the plan stops on ("sell or use it").
  if (!chosen.length) return undefined;

  // Met requirements count at the item's own roll; the others at the typical tier of their band.
  const target: AutoTarget = { pool: s.pool, base: s.base, ilvl: s.ilvl, requirements: chosen.map((r) => r.req), name: 'Best route', kept: met.length };
  // Each modifier of the item stands for the met requirement it was matched to: two resistance requirements met by
  // fire and lightning count fire once and lightning once, not fire twice.
  const ev0 = evaluate(game, s, target);
  const reps = chosen.map((r, i) => (ev0.by[i] >= 0 ? s.mods[ev0.by[i]] : r.rep));
  const shell: ItemState = { base: s.base, pool: s.pool, ilvl: s.ilvl, rarity: 'rare', mods: [], fixed: s.fixed, quality: s.quality, catalyst: s.catalyst };
  // A family held by a lower roll ('wrong') counts at the typical lower tier, once per set of identical requirements:
  // two "flat elemental damage" requirements are both 'wrong' when one low roll sits in their families.
  const keys = chosen.map((r) => r.req.mods.join());
  const points = (status: ReqStatus[]) => {
    const mods: ItemMod[] = [];
    const lowSeen = new Set<string>();
    status.forEach((x, i) => {
      if (x === 'ok' || x === 'locked') { if (reps[i]) mods.push(reps[i]!); } else if (x === 'wrong' && chosen[i].low && !lowSeen.has(keys[i])) { lowSeen.add(keys[i]); mods.push(chosen[i].low!); }
    });
    return score(game, { ...shell, mods }, goal);
  };
  return { target, points, probes: target.requirements.map((r) => probeLines(game, s.pool, r)) };
}
