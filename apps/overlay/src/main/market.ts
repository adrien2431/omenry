// What the outcomes of a craft sell for: the cheapest comparable items on the official trade site, priced by how
// many of the route's modifiers they hold. The planner weighs every move against this, in exalts: a craft that costs
// more than it adds to the item's worth stops ("sell it now"), and a base whose finished items sell for less than the
// craft costs is not started. The same figure is the price of buying such an item instead.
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

type Cache = Record<string, MarketCurve>;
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
 *  it fetched no listing to check. */
function priceOfMet(index: StatIndex, listings: Listing[], k: number, reqs: ReqStats, itemClass: string, fallback: number | undefined, total: number, now: number) {
  if (!listings.length) return { value: fallback, kept: 0, dropped: 0 };
  const kept = listings.filter((l) => requirementsMet(index, l.explicit ?? l.mods ?? [], reqs, itemClass) >= k).map((l) => ({ ...l, ignored: undefined }));
  return { value: estimatePrice(kept, total, { now })?.median, kept: kept.length, dropped: listings.length - kept.length };
}

/**
 * Worth (exalts) of an item of the probe's class holding k of its requirements, k = 0..n: the price of the cheapest
 * real listings (median of the five cheapest, price fixers left out) holding at least k of the route's modifiers at
 * their lowest accepted roll. Searched from k = n down, stopping at the junk floor; counts nobody lists are guessed
 * one step above the next count down and flagged. Undefined when the class or no modifier maps to a trade stat.
 */
export async function marketCurve(client: TradeClient, probe: MarketProbe, o: MarketOptions): Promise<MarketCurve | undefined> {
  const now = o.now ?? Date.now;
  const c = load(o.cacheFile);
  const league = await client.league(o.league);
  const key = `${league}|${probe.key}`;
  const hit = c[key];
  if (hit && now() - hit.at < TTL_MS) return hit;

  const category = tradeCategory(probe.itemClass)?.id;
  if (!category) return undefined;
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
  const n = probe.probes.length;
  const values: (number | undefined)[] = new Array(n + 1).fill(undefined);
  const totals: number[] = new Array(n + 1).fill(0);
  const urls: string[] = new Array(n + 1).fill('');
  let done = 0;
  // Counts above what the stats can hold (a requirement no trade stat matches, two requirements on one trade stat) are
  // never met on trade.
  const top = Math.min(n, mapped, list.length);
  for (let k = top; k >= 1; k--) {
    o.onProgress?.(done, top);
    const r = await client.searchPrice(countQuery(category, list, k, probe.base), { prices: o.prices, league, status: 'securable', beforeSearch: o.beforeSearch, maxWaitMs: o.maxWaitMs });
    done++;
    totals[k] = r.total;
    urls[k] = r.url;
    const p = priceOfMet(index, r.listings ?? [], k, reqs, probe.itemClass, r.estimate?.median, r.total, now());
    values[k] = p.value;
    o.log?.('market', probe.itemClass, `k=${k}`, r.total, 'listed', p.dropped ? `(${p.dropped} of ${p.kept + p.dropped} fetched hold fewer requirements)` : '',
      values[k] !== undefined ? `${values[k]!.toFixed(1)} ex` : '-');
    if (values[k] !== undefined && values[k]! <= FLOOR_EX) {
      for (let j = k - 1; j >= 1; j--) { values[j] = values[k]; totals[j] = r.total; urls[j] = r.url; }
      break;
    }
  }
  // Nothing at all listed: no curve (the plan falls back to the budget).
  const known = values.findIndex((v, k) => k > 0 && v !== undefined);
  if (known < 0) return undefined;
  const estimated = values.map(() => false);
  // Fewer modifiers never sell for more: carry the cheaper price down, then fill the counts above with a guess.
  for (let k = n - 1; k >= 1; k--) if (values[k] !== undefined && values[k + 1] !== undefined && values[k]! > values[k + 1]!) values[k] = values[k + 1];
  for (let k = 1; k <= n; k++) {
    if (values[k] !== undefined) continue;
    const below = values[k - 1];
    values[k] = below === undefined ? undefined : below * UNLISTED_STEP;
    estimated[k] = true;
  }
  for (let k = n - 1; k >= 1; k--) if (values[k] === undefined) { values[k] = values[k + 1]; estimated[k] = true; }
  // A guess between two prices never tops the count above it.
  for (let k = n - 1; k >= 1; k--) if (values[k]! > values[k + 1]!) values[k] = values[k + 1];
  values[0] = Math.min(values[1] ?? FLOOR_EX, FLOOR_EX);
  const curve: MarketCurve = { key: probe.key, league, at: now(), values: values as number[], totals, urls, estimated };
  c[key] = curve;
  for (const [k, v] of Object.entries(c)) if (now() - v.at > TTL_MS) delete c[k];
  try { writeFileSync(o.cacheFile, JSON.stringify(c)); } catch { /* a cache only */ }
  return curve;
}

export { RateLimitError };
