// Market check: what the outcomes of a craft sell for, priced by how many of the route's modifiers comparable items hold.
// A fake trade client answers from a table of prices per count; no network.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyPrices } from '@omenry/engine';
import { countQuery, marketCurve, requirementsMet, searchQuery } from '../src/main/market.ts';
import { laddersText, priceText } from '../src/main/coach.ts';
import { matchStat, RateLimitError, statIndexOf, type TradeClient, type TradeData } from '../src/main/trade.ts';
import type { MarketProbe } from '../src/shared/types.ts';
import type { Listing, PriceCheckResult } from '../src/shared/trade-types.ts';

const FX = join(__dirname, 'fixtures');
const fx = (name: string) => JSON.parse(readFileSync(join(FX, name), 'utf8'));
const data: TradeData = { stats: fx('data-stats.json'), items: fx('data-items.json'), static: fx('data-static.json'), leagues: fx('data-leagues.json') };

const probe: MarketProbe = {
  key: 'k1', goal: 'life-res', itemClass: 'Rings', base: 'Gold Ring',
  probes: [['+120 to maximum Life'], ['+36% to Fire Resistance'], ['+36% to Cold Resistance'], ['+30% to Lightning Resistance']],
};

/** Fake client: the median price for a count of modifiers (undefined: nothing listed), or the listings fetched for it. */
function fake(byCount: Record<number, number | undefined>, searches: Record<string, unknown>[] = [], listingsBy: Record<number, Listing[]> = {}, totals: Record<number, number> = {}) {
  return {
    league: async () => 'Test League',
    loadData: async () => data,
    searchPrice: async (body: Record<string, unknown>, o?: { beforeSearch?: () => void | Promise<void> }): Promise<PriceCheckResult> => {
      await o?.beforeSearch?.();
      searches.push(body);
      const k = ((body as any).query.stats[0].value.min) as number;
      const median = byCount[k];
      return {
        source: 'trade', league: 'Test League', queryId: `q${k}`, url: `https://www.pathofexile.com/trade2/search/poe2/Test/q${k}`,
        total: median === undefined ? 0 : totals[k] ?? 10, listings: listingsBy[k] ?? [], estimate: median === undefined ? undefined : { low: median, median, high: median, confidence: 'high' },
        verdict: { kind: 'sell', text: '' } as never, divineInEx: 250, checkedAt: '',
      };
    },
  } as unknown as TradeClient;
}
const listing = (ex: number, explicit: string[], account: string): Listing => ({ amount: ex, currency: 'exalted', ex, indexed: '', account, explicit, mods: explicit });
const opts = () => ({ prices: emptyPrices(), cacheFile: join(mkdtempSync(join(tmpdir(), 'omenry-market-')), 'm.json') });

describe('market check', () => {
  it('asks for at least k of the route stats, on the base, uncorrupted, instant buyout, cheapest first', () => {
    const q = countQuery('accessory.ring', [{ id: 'explicit.a', min: 100 }, { id: 'explicit.b', min: 30 }], 2, 'Gold Ring') as any;
    expect(q.query.type).toBe('Gold Ring');
    expect(q.query.status.option).toBe('securable');
    expect(q.query.stats[0]).toEqual({ type: 'count', value: { min: 2 }, filters: [{ id: 'explicit.a', value: { min: 100 } }, { id: 'explicit.b', value: { min: 30 } }] });
    expect(q.query.filters.misc_filters.filters.corrupted.option).toBe('false');
    expect(q.sort).toEqual({ price: 'asc' });
    const all = searchQuery({ stats: [{ id: 'explicit.a', min: 100, max: 150 }], rarity: 'rare', ilvl: 82 }) as any;
    expect(all.query.stats[0].type).toBe('and');
    expect(all.query.stats[0].filters[0].value).toEqual({ min: 100, max: 150 });
    expect(all.query.filters.type_filters.filters.ilvl).toEqual({ min: 82 });
  });

  it('prices each count from the most down, stops at the junk floor, never more for fewer mods', async () => {
    const searches: Record<string, unknown>[] = [];
    const c = (await marketCurve(fake({ 4: 300, 3: 400, 2: 1.5 }, searches), probe, opts()))!;
    // k = 4, 3, 2 searched; 2 is at the floor, so 1 is not.
    expect(searches.length).toBe(3);
    expect(c.values[4]).toBe(300);
    expect(c.values[3]).toBe(300); // 3 mods never sell for more than 4
    expect(c.values[2]).toBe(1.5);
    expect(c.values[1]).toBe(1.5);
    expect(c.values[0]).toBeLessThanOrEqual(2);
    expect(c.estimated.some(Boolean)).toBe(false);
    expect(c.urls[4]).toMatch(/q4$/);
  });

  it('a count nobody lists is guessed from the one below and flagged', async () => {
    const c = (await marketCurve(fake({ 4: undefined, 3: 60, 2: 10, 1: 1 }), probe, opts()))!;
    expect(c.values[4]).toBeCloseTo(90);
    expect(c.estimated[4]).toBe(true);
    expect(c.estimated[3]).toBe(false);
  });

  it('is cached by league and route; a searches cap stops it before any search', async () => {
    const o = opts();
    const first = await marketCurve(fake({ 4: 50, 3: 1 }), probe, o);
    let n = 0;
    const again = await marketCurve(fake({ 4: 999 }), probe, { ...o, beforeSearch: () => { n++; } });
    expect(again).toEqual(first);
    expect(n).toBe(0);
    await expect(marketCurve(fake({ 4: 50 }), { ...probe, key: 'k2' }, { ...opts(), beforeSearch: () => { throw new RateLimitError(60); } })).rejects.toBeInstanceOf(RateLimitError);
  });

  it('nothing listed at all: no curve (the plan falls back to the budget)', async () => {
    expect(await marketCurve(fake({}), probe, opts())).toBeUndefined();
  });

  it('counts requirements, not trade stats: a resistance requirement met twice is met once', async () => {
    const index = statIndexOf(data);
    const life = new Map([[matchId(index, '+120 to maximum Life'), 120]]);
    const res = new Map([[matchId(index, '+36% to Fire Resistance'), 36], [matchId(index, '+36% to Cold Resistance'), 36], [matchId(index, '+30% to Lightning Resistance'), 30]]);
    expect(requirementsMet(index, ['+40% to Fire Resistance', '+40% to Cold Resistance'], [life, res], 'Rings')).toBe(1);
    expect(requirementsMet(index, ['+130 to maximum Life', '+40% to Cold Resistance'], [life, res], 'Rings')).toBe(2);
    // Under the requirement's lowest accepted roll: not met.
    expect(requirementsMet(index, ['+90 to maximum Life', '+20% to Cold Resistance'], [life, res], 'Rings')).toBe(0);

    // "2 of life, fire, cold, lightning" also finds cheap fire + cold rings with no life: they are not the finished item.
    const merged: MarketProbe = { ...probe, key: 'k3', probes: [['+120 to maximum Life'], ['+36% to Fire Resistance', '+36% to Cold Resistance', '+30% to Lightning Resistance']] };
    const two = [
      listing(1, ['+40% to Fire Resistance', '+40% to Cold Resistance'], 'a'), listing(1, ['+38% to Fire Resistance', '+45% to Lightning Resistance'], 'b'),
      listing(2, ['+41% to Cold Resistance', '+39% to Lightning Resistance'], 'c'),
      listing(30, ['+130 to maximum Life', '+40% to Fire Resistance'], 'd'), listing(32, ['+125 to maximum Life', '+37% to Cold Resistance'], 'e'),
      listing(35, ['+140 to maximum Life', '+33% to Lightning Resistance'], 'f'),
    ];
    const c = (await marketCurve(fake({ 2: 1, 1: 1 }, [], { 2: two, 1: [listing(1, ['+40% to Fire Resistance'], 'g')] }, { 2: 100 }), merged, opts()))!;
    expect(c.values[2]).toBe(32);
    expect(c.values[1]).toBe(1);
  });
});

describe('market check: fewer searches, no thin-market prices', () => {
  it('a thin count (a few dear asks) is capped at 3x the count below and flagged', async () => {
    // The Blood Veil case: 6 jackets ask 5 divines with 5 of the mods, 97 ask 11 exalts with 4.
    const c = (await marketCurve(fake({ 4: 1230, 3: 10.9, 2: 1 }, [], {}, { 4: 6, 3: 97 }), probe, opts()))!;
    expect(c.values[4]).toBeCloseTo(32.7, 1);
    expect(c.thin?.[4]).toBe(true);
    expect(c.estimated[4]).toBe(true);
    expect(c.values[3]).toBe(10.9);
    expect(c.estimated[3]).toBe(false);
  });

  it('searches only down to the item\'s count less one, and later only the counts a new item needs', async () => {
    const o = opts(), searches: Record<string, unknown>[] = [];
    const table = { 4: 300, 3: 100, 2: 50, 1: 1 };
    const k = (b: Record<string, unknown>) => (b as any).query.stats[0].value.min as number;
    const c = (await marketCurve(fake(table, searches), probe, { ...o, from: 3 }))!;
    expect(searches.map(k)).toEqual([4, 3]);
    expect(c.values[3]).toBe(100);
    // Never searched: the junk floor, a guess.
    expect(c.values[2]).toBeLessThanOrEqual(2);
    expect(c.estimated[2]).toBe(true);
    // An item with fewer of the mods needs the lower counts: those only.
    const c2 = (await marketCurve(fake(table, searches), probe, { ...o, from: 1 }))!;
    expect(searches.map(k)).toEqual([4, 3, 2, 1]);
    expect(c2.values[2]).toBe(50);
    expect(c2.estimated.some(Boolean)).toBe(false);
    // All known now: no search at all.
    await marketCurve(fake(table, searches), probe, { ...o, from: 1, beforeSearch: () => { throw new Error('no search expected'); } });
    expect(searches.length).toBe(4);
  });

  it('armour is compared on any base of its class: one curve serves every base with the same route', async () => {
    const o = opts(), searches: Record<string, unknown>[] = [];
    const chest: MarketProbe = { key: 'jacket', goal: 'life-res', itemClass: 'Body Armours', base: 'Clandestine Jacket', probes: [['+120 to maximum Life'], ['+36% to Fire Resistance']] };
    await marketCurve(fake({ 2: 40, 1: 1 }, searches), chest, o);
    expect((searches[0] as any).query.type).toBeUndefined();
    expect((searches[0] as any).query.filters.type_filters.filters.category.option).toBe('armour.chest');
    const other = await marketCurve(fake({ 2: 999 }, searches), { ...chest, key: 'coat', base: 'Another Coat' }, o);
    expect(searches.length).toBe(2);
    expect(other!.values[2]).toBe(40);
    expect(other!.key).toBe('coat');
    // Jewellery keeps its base.
    await marketCurve(fake({ 4: 50, 3: 1 }, searches), probe, opts());
    expect((searches[2] as any).query.type).toBe('Gold Ring');
  });

  it('a search stopped midway keeps what it found: the next copy goes on from there', async () => {
    const o = opts(), searches: Record<string, unknown>[] = [];
    let left = 1;
    const stop = () => { if (left-- <= 0) throw new RateLimitError(60); };
    await expect(marketCurve(fake({ 4: 300, 3: 100, 2: 1 }, searches), probe, { ...o, beforeSearch: stop })).rejects.toBeInstanceOf(RateLimitError);
    expect(searches.length).toBe(1);
    const c = (await marketCurve(fake({ 4: 300, 3: 100, 2: 1 }, searches), probe, o))!;
    expect(searches.length).toBe(3);
    expect(c.values[4]).toBe(300);
  });
});

function matchId(index: ReturnType<typeof statIndexOf>, line: string): string {
  return matchStat(index, line, 'explicit', 'Rings')!.ids[0];
}

describe('coach texts', () => {
  it('a price check reads as totals, estimate, verdict, listings and the search link', () => {
    const text = priceText({
      source: 'trade', league: 'L', queryId: 'q', url: 'https://www.pathofexile.com/trade2/search/poe2/L/q', total: 12,
      listings: [{ amount: 3, currency: 'exalted', ex: 3, indexed: '', mods: ['+100 to maximum Life'] }],
      estimate: { low: 2, median: 3, high: 5, confidence: 'medium' }, verdict: { kind: 'sell', text: 'Sell for ~3 ex.' } as never, divineInEx: 250, checkedAt: '',
    }, 5);
    expect(text).toContain('12 listed');
    expect(text).toContain('median 3.0 ex');
    expect(text).toContain('1. 3 exalted (3.0 ex) — +100 to maximum Life');
    expect(text).toContain('Search: https://www.pathofexile.com/trade2/search/poe2/L/q');
  });

  it('mod tiers can be filtered by words', () => {
    const ls = [
      { side: 'prefix', label: '+# to maximum Life', desecrated: false, tierList: [{ tier: 1, level: 80, min: '150' }, { tier: 2, level: 75, min: '135' }] },
      { side: 'suffix', label: '+#% to Fire Resistance', desecrated: false, tierList: [{ tier: 1, level: 82, min: '41' }] },
    ];
    expect(laddersText(ls, 'life')).toBe('[prefix] +# to maximum Life: T1 ilvl 80 from 150, T2 ilvl 75 from 135');
    expect(laddersText(ls, 'chaos')).toMatch(/No ladder matches/);
  });
});
