// What the outcomes of a craft sell for: the cheapest comparable items on the official trade site, priced by how
// many of the route's modifiers they hold. The planner weighs every move against this, in exalts: a craft that costs
// more than it adds to the item's worth stops ("sell it now"), and a base whose finished items sell for less than the
// craft costs is not started. The same figure is the price of buying such an item instead.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { PriceTable } from '@omenry/engine';
import { estimatePrice, matchStat, statIndexOf, tradeCategory, RateLimitError, type StatIndex, type TradeClient } from './trade.ts';
import type { MarketCurve, MarketProbe } from '../shared/types.ts';
import type { Listing } from '../shared/trade-types.ts';

/** A curve stays good this long: listings move slowly, and every refresh costs trade searches. */
const TTL_MS = 3 * 3600_000;
/** Under this, fewer modifiers sell for no more (junk floor): smaller counts are not searched. */
const FLOOR_EX = 2;
/** No listing holds that many modifiers: worth this much more than one modifier less (a guess, flagged as such). */
const UNLISTED_STEP = 1.5;
/** Fewer real listings than this is a thin market: a few dear asks, not a price (6 jackets asking 5 divines while 97
 *  with one modifier less ask 11 exalts). */
const THIN = 8;
/** A thin count is worth at most this many times the count below it (flagged as a guess). */
const THIN_STEP = 3;

/** What the searches of a route found, count by count (the curve is derived from it each time). */
interface Found {
  at: number;
  /** Median price of the listings really holding k requirements; null: none listed. Only where `searched`. */
  raw: (number | null)[];
  searched: boolean[];
  /** Listings found, and of them about how many really hold k requirements (the fetched ones checked). */
  totals: number[]; real: number[]; urls: string[];
  /** The junk floor was reached at this count: every count below sells for no more (not searched). */
  floorAt?: number;
}
type Cache = Record<string, Found>;
/** Curves by cache file, read once. */
const caches = new Map<string, Cache>();

function load(file: string): Cache {
  let c = caches.get(file);
  if (!c) {
    try { c = JSON.parse(readFileSync(file, 'utf8')) as Cache; } catch { c = {}; }
    caches.set(file, c);
  }
  return c;
}

export interface SearchSpec {
  /** Trade category id (tradeCategory), and the exact base type. */
  category?: string; base?: string;
  stats: { id: string; min?: number; max?: number }[];
  /** At least this many of the stats; all of them when left out. */
  count?: number;
  rarity?: 'nonunique' | 'rare' | 'magic' | 'normal' | 'unique';
  corrupted?: boolean;
  ilvl?: number;
}

/** Search body: instant buyout listings, cheapest first, uncorrupted unless asked, non-unique unless asked. */
export function searchQuery(q: SearchSpec): Record<string, unknown> {
  const filters = q.stats.map((x) => ({ id: x.id, value: { ...(x.min !== undefined ? { min: x.min } : {}), ...(x.max !== undefined ? { max: x.max } : {}) } }));
  return {
    query: {
      status: { option: 'securable' },
      ...(q.base ? { type: q.base } : {}),
      stats: [q.count !== undefined ? { type: 'count', value: { min: q.count }, filters } : { type: 'and', filters }],
      filters: {
        type_filters: { filters: { ...(q.category ? { category: { option: q.category } } : {}), rarity: { option: q.rarity ?? 'nonunique' }, ...(q.ilvl ? { ilvl: { min: q.ilvl } } : {}) } },
        misc_filters: { filters: { corrupted: { option: q.corrupted ? 'true' : 'false' } } },
        trade_filters: { filters: { collapse: { option: 'true' } } },
      },
    },
    sort: { price: 'asc' },
  };
}

/** Search body: rares or magic items of the base (its class when the base is not given) holding at least `k` of these
 *  stats, uncorrupted, instant buyout, cheapest first. */
export function countQuery(category: string, stats: { id: string; min: number }[], k: number, base?: string): Record<string, unknown> {
  return searchQuery({ category, base, stats, count: k });
}

export interface MarketOptions {
  prices: PriceTable;
  league?: string;
  cacheFile: string;
  log?: (...parts: unknown[]) => void;
  now?: () => number;
  /** Progress: searches done, searches planned at most. */
  onProgress?: (done: number, of: number) => void;
  /** Called before each trade search that goes out (none when the curve or the search result is cached): may wait to
   *  space searches, or throw to stop, e.g. a RateLimitError when the searches the caller allows are used up. */
  beforeSearch?: () => void | Promise<void>;
  /** Longest wait for the trade site's own rate limits before giving up (default: the client's). */
  maxWaitMs?: number;
  /** Lowest count to price (the item's own count less one); lower counts are left to a guess until an item needs them.
   *  Default 1: all of them. */
  from?: number;
}

/** Each requirement's trade stats, with the lowest accepted value. */
type ReqStats = Map<string, number>[];

/**
 * Requirements a listing really meets: each explicit line serves one requirement at most. A count search counts trade
 * stats, not requirements: a requirement any resistance meets is three stats, so an item with fire and cold resistance
 * and no life passes "2 of life + a resistance". Matching lines to requirements (largest matching) gives the true count.
 */
export function requirementsMet(index: StatIndex, lines: string[], reqs: ReqStats, itemClass: string): number {
  const got = lines.flatMap((l) => {
    const m = matchStat(index, l, 'explicit', itemClass);
    return m?.ids.length ? [{ ids: m.ids, v: Math.abs(m.value) }] : [];
  });
  const can = reqs.map((rs) => got.map((g) => g.ids.some((id) => rs.has(id) && g.v >= rs.get(id)! - 1e-9)));
  const owner: number[] = new Array(got.length).fill(-1);
  const take = (r: number, seen: boolean[]): boolean => {
    for (let j = 0; j < got.length; j++) {
      if (!can[r][j] || seen[j]) continue;
      seen[j] = true;
      if (owner[j] < 0 || take(owner[j], seen)) { owner[j] = r; return true; }
    }
    return false;
  };
  let n = 0;
  for (let r = 0; r < reqs.length; r++) if (take(r, new Array(got.length).fill(false))) n++;
  return n;
}

/** The price of the listings that really hold k requirements (the others dropped), else the search's own estimate when
 *  it fetched no listing to check; and about how many of the listings found really hold them. */
function priceOfMet(index: StatIndex, listings: Listing[], k: number, reqs: ReqStats, itemClass: string, fallback: number | undefined, total: number, now: number) {
  if (!listings.length) return { value: fallback, kept: 0, dropped: 0, real: total };
  const kept = listings.filter((l) => requirementsMet(index, l.explicit ?? l.mods ?? [], reqs, itemClass) >= k).map((l) => ({ ...l, ignored: undefined }));
  return { value: estimatePrice(kept, total, { now })?.median, kept: kept.length, dropped: listings.length - kept.length, real: Math.round((total * kept.length) / listings.length) };
}

/** Armour is compared on any base of its class, like its price check: the base's defences are in the item's own price
 *  (which scales the curve), and one curve then serves every base of the class with the same route. Weapons and
 *  jewellery keep their base (its damage or implicit sets the price). */
const byClass = (category: string) => category.startsWith('armour.');

/**
 * Worth (exalts) of an item of the probe's class holding k of its requirements, k = 0..n: the price of the cheapest
 * real listings (median of the five cheapest, price fixers left out) holding at least k of the route's modifiers at
 * their lowest accepted roll. Searched from k = n down to `from` (the item's own count less one: what a move that
 * takes a modifier off leaves), stopping at the junk floor; a later item that needs lower counts searches only those.
 * Counts nobody lists are guessed one step above the count below, a thin count (a few listings) is capped at a few
 * times the count below, counts never searched sell at the junk floor; all flagged. Undefined when the class or no
 * modifier maps to a trade stat, or nothing is listed. Throws what stopped a search it needed (rate limit, superseded):
 * the counts already searched stay cached.
 */
export async function marketCurve(client: TradeClient, probe: MarketProbe, o: MarketOptions): Promise<MarketCurve | undefined> {
  const now = o.now ?? Date.now;
  const c = load(o.cacheFile);
  const category = tradeCategory(probe.itemClass)?.id;
  if (!category) return undefined;
  const league = await client.league(o.league);
  const whole = byClass(category);
  const key = `${league}|${whole ? createHash('sha1').update(JSON.stringify(['class', probe.itemClass, probe.probes])).digest('hex').slice(0, 16) : probe.key}`;
  const n = probe.probes.length;

  const index = statIndexOf(await client.loadData());
  const stats = new Map<string, number>();
  const reqs: ReqStats = probe.probes.map((lines) => {
    const own = new Map<string, number>();
    for (const line of lines) {
      const m = matchStat(index, line, 'explicit', probe.itemClass);
      if (!m?.ids.length) continue;
      const id = m.ids[0], min = Math.floor(Math.abs(m.value) * 100) / 100;
      own.set(id, Math.min(own.get(id) ?? Infinity, min));
      stats.set(id, Math.min(stats.get(id) ?? Infinity, min));
    }
    return own;
  });
  const mapped = reqs.filter((r) => r.size).length;
  if (!mapped) return undefined;
  const list = [...stats.entries()].map(([id, min]) => ({ id, min }));
  // Counts above what the stats can hold (a requirement no trade stat matches, two requirements on one trade stat) are
  // never met on trade.
  const top = Math.min(n, mapped, list.length);
  const from = Math.max(1, Math.min(o.from ?? 1, top));

  const old = c[key];
  const f: Found = old && Array.isArray(old.raw) && old.raw.length === n + 1 && now() - old.at < TTL_MS ? old : {
    at: now(), raw: new Array(n + 1).fill(null), searched: new Array(n + 1).fill(false),
    totals: new Array(n + 1).fill(0), real: new Array(n + 1).fill(0), urls: new Array(n + 1).fill(''),
  };
  const known = (k: number) => f.searched[k] || (f.floorAt !== undefined && k < f.floorAt);
  const todo = Array.from({ length: top - from + 1 }, (_, i) => top - i).filter((k) => !known(k));
  let done = 0, changed = false;
  try {
    for (const k of todo) {
      // The junk floor found lower down by this run: the rest is no dearer.
      if (known(k)) continue;
      o.onProgress?.(done, todo.length);
      const r = await client.searchPrice(countQuery(category, list, k, whole ? undefined : probe.base), { prices: o.prices, league, status: 'securable', beforeSearch: o.beforeSearch, maxWaitMs: o.maxWaitMs });
      done++;
      const p = priceOfMet(index, r.listings ?? [], k, reqs, probe.itemClass, r.estimate?.median, r.total, now());
      f.searched[k] = true; f.raw[k] = p.value ?? null; f.totals[k] = r.total; f.real[k] = p.real; f.urls[k] = r.url;
      changed = true;
      o.log?.('market', probe.itemClass, `k=${k}`, r.total, 'listed', p.dropped ? `(${p.dropped} of ${p.kept + p.dropped} fetched hold fewer requirements)` : '',
        p.value !== undefined ? `${p.value.toFixed(1)} ex` : '-');
      if (p.value !== undefined && p.value <= FLOOR_EX) f.floorAt = k;
    }
  } finally {
    if (changed) {
      c[key] = f;
      for (const [k, v] of Object.entries(c)) if (now() - v.at > TTL_MS || !Array.isArray(v.raw)) delete c[k];
      try { writeFileSync(o.cacheFile, JSON.stringify(c)); } catch { /* a cache only */ }
    }
  }
  return curveOf(f, probe.key, league, n);
}

/** The curve a route's searches give: see marketCurve. */
function curveOf(f: Found, key: string, league: string, n: number): MarketCurve | undefined {
  const values: (number | undefined)[] = new Array(n + 1).fill(undefined);
  const estimated: boolean[] = new Array(n + 1).fill(false), thin: boolean[] = new Array(n + 1).fill(false);
  const totals = [...f.totals], urls = [...f.urls];
  for (let k = 1; k <= n; k++) {
    if (f.searched[k] && f.raw[k] !== null) values[k] = f.raw[k]!;
    else if (f.floorAt !== undefined && k < f.floorAt) { values[k] = f.raw[f.floorAt]!; totals[k] = f.totals[f.floorAt]; urls[k] = f.urls[f.floorAt]; }
  }
  // Nothing at all listed: no curve (the plan falls back to the budget).
  const low = values.findIndex((v, k) => k > 0 && v !== undefined);
  if (low < 0) return undefined;
  // Fewer modifiers never sell for more: carry the cheaper price down.
  for (let k = n - 1; k >= 1; k--) if (values[k] !== undefined && values[k + 1] !== undefined && values[k]! > values[k + 1]!) values[k] = values[k + 1];
  // Counts never searched (below what this item needs): the junk floor, a guess.
  for (let k = 1; k < low; k++) { values[k] = Math.min(FLOOR_EX, values[low]!); estimated[k] = true; }
  for (let k = low + 1; k <= n; k++) {
    const below = values[k - 1]!;
    // Nobody lists that many: one step above the count below.
    if (values[k] === undefined) { values[k] = below * UNLISTED_STEP; estimated[k] = true; continue; }
    // A few dear asks are not a price: at most a few times the count below.
    if (f.searched[k] && f.real[k] < THIN && values[k]! > below * THIN_STEP) { values[k] = below * THIN_STEP; estimated[k] = thin[k] = true; }
  }
  // A guess between two prices never tops the count above it.
  for (let k = n - 1; k >= 1; k--) if (values[k]! > values[k + 1]!) values[k] = values[k + 1];
  values[0] = Math.min(values[1] ?? FLOOR_EX, FLOOR_EX);
  return { key, league, at: f.at, values: values as number[], totals, urls, estimated, thin, real: [...f.real] };
}

export { RateLimitError };
