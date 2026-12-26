// What a stack is worth on the in-game Currency Exchange, from GGG's public hourly history of it
// (https://www.pathofexile.com/developer/docs/reference#currencyexchange, no account needed). Every market of the
// hour comes with the units traded on both sides, so a price is what players really paid, not what sellers ask.

import type { PriceTable } from './prices.ts';

const ORBS = 'Metadata/Items/Currency/';
/** The three currencies a value is shown in. */
export const ANCHORS = { div: `${ORBS}CurrencyModValues`, chaos: `${ORBS}CurrencyRerollRare`, ex: `${ORBS}CurrencyAddModToRare` } as const;
export type Anchor = keyof typeof ANCHORS;
const ANCHOR_KEYS = Object.keys(ANCHORS) as Anchor[];

/** One hour of a league: for each item, the units traded against each anchor and what was paid for them. */
export interface ExchangeHour {
  /** Start of the hour, Unix seconds. */
  hour: number;
  items: Record<string, Partial<Record<Anchor, [units: number, paid: number]>>>;
}

export interface ExchangeRates {
  /** The hour the prices are from. */
  hour: number;
  chaosPerDiv: number;
  chaosPerEx: number;
  /** Item id -> value of one, in chaos. `thin`: few trades in that hour, or a price that jumps about: it
   *  can be off. */
  chaos: Record<string, { each: number; thin: boolean }>;
}

/** Hours of volume that choose the market an item is priced on. */
export const EXCHANGE_HOURS = 24;
/** Under this many units traded in the hour a price is marked as thin. */
const THIN_UNITS = 5;
/** An hour further than this many times from the day's average is a few odd trades, not the price. */
const STEADY = 1.5;

export const exchangeUrl = (hour: number) => `https://web.poecdn.com/api/currency-exchange/poe2/${hour}`;
/** The last hour that is over: the current one is still being traded. */
export const lastExchangeHour = (now: number) => Math.floor(now / 3_600_000) * 3600 - 3600;

/** Keeps the markets of one league against an anchor. Undefined when the hour is not published yet. */
export function parseExchangeHour(raw: any, hour: number, league: string): ExchangeHour | undefined {
  if (!Array.isArray(raw?.markets)) return undefined;
  const items: ExchangeHour['items'] = Object.create(null); // no prototype: the keys come from the network
  for (const m of raw.markets) {
    if (m?.league !== league || !Array.isArray(m.market_pair)) continue;
    const [a, b] = m.market_pair as [string, string];
    for (const [item, other] of [[a, b], [b, a]]) {
      const anchor = ANCHOR_KEYS.find((k) => ANCHORS[k] === other);
      const units = m.volume_traded?.[item], paid = m.volume_traded?.[other];
      if (anchor && units > 0 && paid > 0) (items[item] ??= {})[anchor] = [units, paid];
    }
  }
  return Object.keys(items).length ? { hour, items } : undefined;
}

/** Prices each item on the market (divine, chaos or exalted) where most units of it changed hands over all the hours,
 *  at the average paid in the latest hour it traded there, or over all of them when that hour is far off. Undefined
 *  without the divine and exalted rates. */
export function exchangeRates(hours: ExchangeHour[]): ExchangeRates | undefined {
  const byNewest = [...hours].sort((a, b) => b.hour - a.hour);
  const rate = (item: string, anchor: Anchor) => {
    for (const h of byNewest) { const t = h.items[item]?.[anchor]; if (t) return t[1] / t[0]; }
    return undefined;
  };
  const chaosPerDiv = rate(ANCHORS.div, 'chaos'), chaosPerEx = rate(ANCHORS.ex, 'chaos');
  if (!chaosPerDiv || !chaosPerEx) return undefined;
  const inChaos: Record<Anchor, number> = { div: chaosPerDiv, chaos: 1, ex: chaosPerEx };
  const chaos: ExchangeRates['chaos'] = {};
  for (const item of new Set(byNewest.flatMap((h) => Object.keys(h.items)))) {
    const total = (k: Anchor, side: 0 | 1) => byNewest.reduce((n, h) => n + (h.items[item]?.[k]?.[side] ?? 0), 0);
    const units = (k: Anchor) => total(k, 0);
    const market = ANCHOR_KEYS.reduce((best, k) => (units(k) > units(best) ? k : best));
    const now = rate(item, market)!, day = total(market, 1) / units(market);
    const steady = Math.max(now / day, day / now) <= STEADY;
    chaos[item] = { each: (steady ? now : day) * inChaos[market], thin: !steady || (byNewest[0].items[item]?.[market]?.[0] ?? 0) < THIN_UNITS };
  }
  for (const k of ANCHOR_KEYS) chaos[ANCHORS[k]] = { each: inChaos[k], thin: false };
  return { hour: byNewest[0].hour, chaosPerDiv, chaosPerEx, chaos };
}

/** The price table on these rates. What they lack (items the history cannot name) keeps its price in divines: the exalt
 *  moves the most between two readings. `ids`: item name -> id. */
export function withExchange(t: PriceTable, r: ExchangeRates, ids: Map<string, string>): PriceTable {
  const divineInEx = r.chaosPerDiv / r.chaosPerEx, k = divineInEx / t.divineInEx;
  const ex = Object.fromEntries(Object.entries(t.ex).map(([name, v]) => [name, v * k]));
  for (const [name, id] of ids) if (r.chaos[id]) ex[name] = r.chaos[id].each / r.chaosPerEx;
  return { ...t, updated: new Date((r.hour + 3600) * 1000).toISOString(), ex, divineInEx, chaosInEx: 1 / r.chaosPerEx };
}

/** A value in the largest currency it makes at least one of: divine, else chaos, else exalted. */
export function inLargest(chaos: number, r: Pick<ExchangeRates, 'chaosPerDiv' | 'chaosPerEx'>): { amount: number; unit: Anchor } {
  if (chaos >= r.chaosPerDiv) return { amount: chaos / r.chaosPerDiv, unit: 'div' };
  if (chaos >= 1) return { amount: chaos, unit: 'chaos' };
  return { amount: chaos / r.chaosPerEx, unit: 'ex' };
}
