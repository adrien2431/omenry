// Craft targets: which modifiers the finished item must have.
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { type ItemState, VEILED } from './state.ts';
import { spawnable } from './pool.ts';

export interface Requirement {
  /** Display label, e.g. "+# to maximum Life (T1-T2)". */
  label: string;
  /** Acceptable mod ids (any one of them satisfies the requirement). */
  mods: string[];
}

export interface Target {
  pool: string;
  base?: string;
  ilvl?: number;
  requirements: Requirement[];
  /** How many requirements must be met (default: all). */
  need?: number;
  /** Cost in exalts of a fresh base, used when the plan restarts (default 0). */
  basePrice?: number;
  name?: string;
}

/** Target as JSON written by hand or by the AI: requirements by text search + max tier. */
export interface TargetSpec {
  base?: string;          // base name or id (sets pool)
  pool?: string;
  ilvl?: number;
  need?: number;
  basePrice?: number;
  /** Price of the finished item on trade (exalts), for the craft-or-buy advice. Not used by the planner. */
  buyPrice?: number;
  name?: string;
  /** `key` (a ladder key from ladders()) picks the exact modifier; `match` is a text search used when it is missing. */
  mods: TargetMod[];
}

export interface TargetMod { match: string; key?: string; maxTier?: number; side?: Side; ids?: string[] }

export type ReqStatus =
  | 'ok'        // satisfied by a removable modifier
  | 'locked'    // satisfied by a fractured modifier
  | 'missing'   // nothing of this family on the item
  | 'wrong'     // family taken by an unacceptable (removable) modifier
  | 'blocked';  // family taken by a fractured unacceptable modifier, or unreachable

export interface LadderInfo { key: string; side: Side; families: string[]; label: string; tiers: ModDef[] }

/** All tier ladders of a pool (normal + essence + desecrated + otherworldly mods), best tier first. */
export function ladders(game: Game, poolKey: string): LadderInfo[] {
  const p = game.pool(poolKey);
  const all = new Map<string, ModDef>();
  for (const e of [...p.normal, ...p.desecrated, ...p.otherworldly, ...(p.bloodforged ?? [])]) all.set(e.mod, game.mod(e.mod));
  // Essence mods made for another base type (Enhancement's "% increased Armour" in an evasion pool) are left out.
  const tagSets = p.bases.map((n) => new Set(game.base(n)?.tags ?? []));
  const byEssence = new Map<string, ModDef[]>();
  for (const e of p.essences) (byEssence.get(e.essence) ?? byEssence.set(e.essence, []).get(e.essence)!).push(game.mod(e.mod));
  for (const ms of byEssence.values()) {
    const own = ms.length < 2 ? ms : ms.filter((m) => tagSets.some((t) => spawnable(m.spawn, t)));
    for (const m of own.length ? own : ms) all.set(m.id, m);
  }
  const groups = new Map<string, ModDef[]>();
  for (const m of all.values()) {
    if (m.side === 'corrupted') continue;
    const k = Game.ladderKey(m) + (m.domain === 'desecrated' ? '|d' : m.domain === 'conquerors' ? '|b' : '');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(m);
  }
  return [...groups.entries()].map(([key, ms]) => {
    ms.sort((a, b) => b.level - a.level);
    return { key, side: ms[0].side as Side, families: ms[0].families, label: labelOf(ms[0]), tiers: ms };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export function labelOf(m: ModDef): string {
  return m.text.split('\n').map((l) => l.replace(/\(-?[\d.]+--?[\d.]+\)/g, '#').replace(/\b\d+(\.\d+)?\b/g, '#')).join(' / ');
}

/** Finds ladders whose text matches all words of `query` (case-insensitive), e.g. "maximum life", "fire res". */
export function findLadders(game: Game, poolKey: string, query: string, side?: Side): LadderInfo[] {
  const words = query.toLowerCase().replace(/[#+%]/g, ' ').split(/\s+/).filter(Boolean);
  return ladders(game, poolKey).filter((l) => (!side || l.side === side) && words.every((w) => l.label.toLowerCase().includes(w)));
}

/** Requirement "tier <= maxTier" on a ladder. Tier numbering follows the normal pool (the game's "(Tier: N)").
 *  A modifier without a normal tier (essence, alloy, desecrated twin) counts only when it shows the same text as the
 *  ladder and its values reach the minimum of the `maxTier` tier: "+2 to Level of all Attack Skills" (same family)
 *  does not satisfy "+# to Level of all Projectile Skills", nor does a +327-427 Accuracy alloy satisfy T1-T2 Accuracy
 *  (451+). `ref`: the ladder whose normal tiers set the cutoff, for a twin ladder that has none of its own. */
export function requirementFromLadder(game: Game, poolKey: string, l: LadderInfo, maxTier = 99, ref: LadderInfo = l): Requirement {
  const normal = game.ladder(poolKey, ref.key);
  const of = normal.length;
  const cut = maxTier < of ? normal[Math.max(0, maxTier - 1)] : undefined;
  const mods = l.tiers.filter((m) => {
    const t = game.tier(poolKey, m.id);
    if (t) return t.tier <= maxTier;
    if (!of) return true; // no normal tiers to compare with (desecrated-only ladder)
    if (labelOf(m) !== labelOf(normal[0])) return false;
    return !cut || reaches(m, cut);
  }).map((m) => m.id);
  return { label: `${ref.label}${maxTier < of ? (maxTier <= 1 ? ' (T1)' : ` (T1-T${maxTier})`) : ''}`, mods };
}

/** Does `m` roll at least as high as the bottom of tier `cut`? Compared stat by stat on the stats they share
 *  (top of m's range against the bottom of cut's, in absolute value); by modifier level when they share none. */
function reaches(m: ModDef, cut: ModDef): boolean {
  const shared = cut.stats.filter((c) => m.stats.some((s) => s.id === c.id));
  if (!shared.length) return m.level >= cut.level;
  return shared.every((c) => {
    const s = m.stats.find((x) => x.id === c.id)!;
    return Math.max(Math.abs(s.min), Math.abs(s.max)) >= Math.min(Math.abs(c.min), Math.abs(c.max));
  });
}

/** Ladders a target modifier accepts: its exact ladder (by key) or the best text match, plus same-text twins
 *  (a desecrated or essence version of the same modifier also counts). */
export function targetLadders(game: Game, poolKey: string, r: TargetMod): LadderInfo[] {
  const all = ladders(game, poolKey);
  const exact = r.key ? all.find((l) => l.key === r.key) : undefined;
  if (exact) return all.filter((l) => l.side === exact.side && l.label === exact.label);
  const ls = findLadders(game, poolKey, r.match, r.side);
  if (!ls.length) return [];
  // Prefer the shortest matching text (the plain mod rather than hybrids) unless several have the same length.
  ls.sort((a, b) => a.label.length - b.label.length);
  return ls.filter((l) => l.label.length === ls[0].label.length);
}

/** Number of normal tiers of a ladder on this item class (0 when it has none, e.g. desecrated-only modifiers). */
export function normalTiers(game: Game, poolKey: string, l: LadderInfo): number {
  return game.ladder(poolKey, l.key).length;
}

export function resolveTarget(game: Game, spec: TargetSpec): { target?: Target; errors: string[] } {
  const errors: string[] = [];
  const base = spec.base ? game.base(spec.base) ?? game.findBaseInName(spec.base) : undefined;
  const pool = spec.pool ?? base?.pool;
  if (!pool) return { errors: [`Unknown base "${spec.base}".`] };
  const reqs: Requirement[] = [];
  for (const r of spec.mods) {
    if (r.ids?.length) { reqs.push({ label: r.match, mods: r.ids.filter((id) => game.hasMod(id)) }); continue; }
    const best = targetLadders(game, pool, r);
    if (!best.length) { errors.push(`No modifier matches "${r.match}" on ${game.pool(pool).label}.`); continue; }
    // Twins without normal tiers (an essence-only or desecrated version) take their tier cutoff from the normal ladder.
    const ref = best.find((l) => normalTiers(game, pool, l) > 0) ?? best[0];
    const req = best.map((l) => requirementFromLadder(game, pool, l, r.maxTier, normalTiers(game, pool, l) ? l : ref));
    reqs.push({ label: requirementFromLadder(game, pool, ref, r.maxTier).label, mods: [...new Set(req.flatMap((x) => x.mods))] });
  }
  return {
    target: { pool, base: base?.id, ilvl: spec.ilvl, requirements: reqs, need: spec.need, basePrice: spec.basePrice, name: spec.name },
    errors,
  };
}

const hasFractured = (s: ItemState) => s.mods.some((m) => m.fractured);

/** Per requirement, the family sets of the modifiers it accepts, one per distinct set: "+#% to Cold/Fire/Lightning
 *  Resistance" takes the fire, the cold and the lightning families, each on its own. Cached per target (the planner
 *  evaluates thousands of states on one). */
const familyCache = new WeakMap<Target, string[][][]>();
function familyGroups(game: Game, t: Target): string[][][] {
  let g = familyCache.get(t);
  if (!g) {
    g = t.requirements.map((r) => {
      const sets = new Map<string, string[]>();
      for (const id of r.mods) if (game.hasMod(id)) { const f = game.mod(id).families; sets.set([...f].sort().join('|'), f); }
      return [...sets.values()];
    });
    familyCache.set(t, g);
  }
  return g;
}

/** Per-requirement status of an item. A modifier satisfies at most one requirement. */
/** `by[i]`: the index of the item modifier that meets requirement i (-1: none). */
export function evaluate(game: Game, s: ItemState, t: Target): { status: ReqStatus[]; met: number; done: boolean; junk: number[]; by: number[] } {
  const used = new Set<number>();
  const status: ReqStatus[] = t.requirements.map(() => 'missing');
  const sets = t.requirements.map((r) => new Set(r.mods));
  const groups = familyGroups(game, t);
  // Each modifier meets one requirement, as many requirements met as can be (largest matching): first-come would give
  // a T1 fire resistance to a "T1-T3 resistance" requirement and leave the "T1-T2" one 'wrong' with a T3 lightning
  // that fits the first.
  const owner: number[] = new Array(s.mods.length).fill(-1);
  const take = (i: number, seen: boolean[]): boolean => {
    for (let k = 0; k < s.mods.length; k++) {
      if (seen[k] || !sets[i].has(s.mods[k].id)) continue;
      seen[k] = true;
      if (owner[k] < 0 || take(owner[k], seen)) { owner[k] = i; return true; }
    }
    return false;
  };
  t.requirements.forEach((_, i) => { take(i, new Array(s.mods.length).fill(false)); });
  const by: number[] = t.requirements.map(() => -1);
  owner.forEach((i, k) => { if (i >= 0) { used.add(k); by[i] = k; status[i] = s.mods[k].fractured ? 'locked' : 'ok'; } });
  t.requirements.forEach((_, i) => {
    if (status[i] !== 'missing') return;
    // A family the requirement takes is held by a modifier no requirement uses: a removable one is a low roll to
    // replace ('wrong'); a fractured one closes that family only, so a merged requirement (any resistance) stays open
    // through its other families, and is blocked when every one of them is held for good.
    let low = false, open = false;
    for (const fams of groups[i]) {
      let held = false;
      s.mods.forEach((m, k) => {
        if (used.has(k) || m.id === VEILED || !game.mod(m.id).families.some((f) => fams.includes(f))) return;
        held = true;
        if (!m.fractured) low = true;
      });
      if (!held) open = true;
    }
    if (low) status[i] = 'wrong';
    else if (!open) status[i] = 'blocked';
    // Item level gates random rolls, not essences: an essence modifier stays reachable on a low item level.
    else if (t.requirements[i].mods.every((id) => game.mod(id).level > s.ilvl && !game.isEssenceMod(s.pool, id))) status[i] = 'blocked';
    // Bloodforged modifiers only come from a reforge, and an item with a fractured modifier cannot be marked.
    else if (hasFractured(s) && t.requirements[i].mods.every((id) => game.mod(id).domain === 'conquerors')
      && !s.marks?.some((m) => m.tier === 'blood')) status[i] = 'blocked';
  });
  const met = status.filter((x) => x === 'ok' || x === 'locked').length;
  const junk = s.mods.map((_, k) => k).filter((k) => !used.has(k));
  return { status, met, done: met >= (t.need ?? t.requirements.length), junk, by };
}
