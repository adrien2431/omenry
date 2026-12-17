// What the outcomes of a craft sell for: the cheapest comparable items on the official trade site, priced by how
// many of the route's modifiers they hold. The planner weighs every move against this, in exalts: a craft that costs
// more than it adds to the item's worth stops ("sell it now"), and a base whose finished items sell for less than the
// craft costs is not started. The same figure is the price of buying such an item instead.
import { readFileSync, writeFileSync } from 'node:fs';
import type { PriceTable } from '@omenry/engine';
import { matchStat, statIndexOf, tradeCategory, RateLimitError, type TradeClient } from './trade.ts';
import type { MarketCurve, MarketProbe } from '../shared/types.ts';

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
        type_filters: { filters: { ...(q.category ? { category: { option: q.category } } : {}), rarity: { option: q.rarity ?? 'nonunique' } } },
        misc_filters: { filters: { corrupted: { option: q.corrupted ? 'true' : 'false' }, ...(q.ilvl ? { ilvl: { min: q.ilvl } } : {}) } },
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
  /** Called before each trade search (none when the curve is cached): throws to stop, e.g. a RateLimitError when the
   *  searches the caller allows are used up. */
  beforeSearch?: () => void;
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
  let mapped = 0;
  for (const lines of probe.probes) {
    let any = false;
    for (const line of lines) {
      const m = matchStat(index, line, 'explicit', probe.itemClass);
      if (!m?.ids.length) continue;
      any = true;
      const id = m.ids[0], min = Math.floor(Math.abs(m.value) * 100) / 100;
      stats.set(id, Math.min(stats.get(id) ?? Infinity, min));
    }
    if (any) mapped++;
  }
  if (!mapped) return undefined;
  const list = [...stats.entries()].map(([id, min]) => ({ id, min }));
  const n = probe.probes.length;
  const values: (number | undefined)[] = new Array(n + 1).fill(undefined);
  const totals: number[] = new Array(n + 1).fill(0);
  const urls: string[] = new Array(n + 1).fill('');
  let done = 0;
  // Counts above what the stats can hold (a requirement no trade stat matches) are never met on trade.
  for (let k = Math.min(n, mapped); k >= 1; k--) {
    o.onProgress?.(done, Math.min(n, mapped));
    o.beforeSearch?.();
    const r = await client.searchPrice(countQuery(category, list, k, probe.base), { prices: o.prices, league, status: 'securable' });
    done++;
    totals[k] = r.total;
    urls[k] = r.url;
    values[k] = r.estimate?.median;
    o.log?.('market', probe.itemClass, `k=${k}`, r.total, 'listed', values[k] !== undefined ? `${values[k]!.toFixed(1)} ex` : '-');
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
  values[0] = Math.min(values[1] ?? FLOOR_EX, FLOOR_EX);
  const curve: MarketCurve = { key: probe.key, league, at: now(), values: values as number[], totals, urls, estimated };
  c[key] = curve;
  for (const [k, v] of Object.entries(c)) if (now() - v.at > TTL_MS) delete c[k];
  try { writeFileSync(o.cacheFile, JSON.stringify(c)); } catch { /* a cache only */ }
  return curve;
}

export { RateLimitError };
