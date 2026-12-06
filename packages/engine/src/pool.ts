// Eligible modifier pool for "add a random modifier" actions, with weights.
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { type ItemState, openSlots, VEILED } from './state.ts';

export interface PoolOptions {
  floor?: number;              // minimum modifier level (Greater/Perfect currencies)
  sides?: Side[];              // omen side restriction
  homogenise?: boolean;        // must share a mod tag with an existing mod
  catalystTags?: string[];     // Catalysing Exaltation: boost mods with these tags
  catalystQuality?: number;
}

export interface Candidate { mod: ModDef; w: number; known: boolean }

const caches = new WeakMap<Game, Map<string, Candidate[]>>();

/** CoE-compatible: tiers below the floor drop out, but each family keeps its best tier available at this ilvl.
 *  Results are memoised per (item mods, open slots, options); callers must not mutate them. */
export function eligible(game: Game, s: ItemState, o: PoolOptions = {}): Candidate[] {
  let cache = caches.get(game);
  if (!cache) { cache = new Map(); caches.set(game, cache); }
  const open = openSlots(s);
  const key = `${s.pool}|${s.base}|${s.ilvl}|${open.prefix},${open.suffix}|${s.mods.map((m) => m.id).sort().join(',')}|${o.floor ?? 0}|${o.sides?.join() ?? ''}|${o.homogenise ? 1 : 0}|${o.catalystTags?.join() ?? ''}|${o.catalystQuality ?? 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size > 200_000) cache.clear();
  const res = computeEligible(game, s, o, open);
  cache.set(key, res);
  return res;
}

function computeEligible(game: Game, s: ItemState, o: PoolOptions, open: { prefix: number; suffix: number }): Candidate[] {
  const pool = game.pool(s.pool);
  const base = game.base(s.base);
  const tags = new Set<string>(base?.tags ?? []);
  const present = new Set<string>();
  const presentTags = new Set<string>();
  for (const im of s.mods) {
    if (im.id === VEILED) continue;
    const m = game.mod(im.id);
    m.families.forEach((f) => present.add(f));
    m.addsTags.forEach((t) => tags.add(t));
    m.tags.forEach((t) => presentTags.add(t));
  }
  const sides = new Set<Side>((o.sides ?? ['prefix', 'suffix']).filter((x) => open[x] > 0));
  if (!sides.size) return [];

  const raw: Candidate[] = [];
  for (const e of pool.normal) {
    const m = game.mod(e.mod);
    if (m.side === 'corrupted' || !sides.has(m.side)) continue;
    if (m.level > s.ilvl) continue;
    if (m.families.some((f) => present.has(f))) continue;
    if (!spawnable(m.spawn, tags)) continue;
    if (o.homogenise && !m.tags.some((t) => presentTags.has(t))) continue;
    let w = e.w;
    if (o.catalystTags?.length && m.tags.some((t) => o.catalystTags!.includes(t))) w *= 1 + 0.2 * (o.catalystQuality ?? 0);
    raw.push({ mod: m, w, known: e.known });
  }
  if (!o.floor) return raw;
  const best = new Map<string, number>();
  for (const c of raw) {
    const k = Game.ladderKey(c.mod);
    best.set(k, Math.max(best.get(k) ?? 0, c.mod.level));
  }
  return raw.filter((c) => c.mod.level >= o.floor! || c.mod.level === best.get(Game.ladderKey(c.mod)));
}

export function spawnable(spawn: [string, number][], tags: Set<string>): boolean {
  if (!spawn.length) return true;
  for (const [t, w] of spawn) if (tags.has(t)) return w > 0;
  return false;
}

export function totalWeight(c: Candidate[]) { return c.reduce((a, x) => a + x.w, 0); }

export interface LadderOdds {
  key: string;
  side: Side;
  label: string;
  /** Chance that the next added modifier is from this ladder. */
  p: number;
  /** Per tier: [tier number, chance within all adds]. */
  tiers: { tier: number; p: number; level: number; id: string }[];
  known: boolean;
}

/** Odds of the next random add (Exalted/Regal/Augment-like), grouped by tier ladder. */
export function ladderOdds(game: Game, s: ItemState, o: PoolOptions = {}): LadderOdds[] {
  const c = eligible(game, s, o);
  const W = totalWeight(c);
  if (!W) return [];
  const g = new Map<string, LadderOdds>();
  for (const x of c) {
    const k = Game.ladderKey(x.mod);
    let e = g.get(k);
    if (!e) {
      e = { key: k, side: x.mod.side as Side, label: x.mod.text.replace(/\(-?[\d.]+--?[\d.]+\)/g, '#').replace(/\n/g, ' / '), p: 0, tiers: [], known: true };
      g.set(k, e);
    }
    e.p += x.w / W;
    e.known &&= x.known;
    e.tiers.push({ tier: game.tier(s.pool, x.mod.id)?.tier ?? 0, p: x.w / W, level: x.mod.level, id: x.mod.id });
  }
  for (const e of g.values()) e.tiers.sort((a, b) => a.tier - b.tier);
  return [...g.values()].sort((a, b) => b.p - a.p);
}
