// Prices from GGG's Currency Exchange history, against what PoE Overlay II showed for the same hour (2026-12-26 13:00
// UTC, Conquerors of Wraeclast): its market page and the stacks of a real stash.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANCHORS, emptyPrices, exchangeRates, inLargest, lastExchangeHour, parseExchangeHour, withExchange, type Anchor } from '../src/index.ts';

const LEAGUE = 'Conquerors of Wraeclast';
const F = JSON.parse(readFileSync(new URL('./fixtures/exchange-2026-12-26.json', import.meta.url), 'utf8')) as { ids: Record<string, string>; hours: { hour: number; markets: unknown[] }[] };
const hours = F.hours.map((h) => parseExchangeHour(h, h.hour, LEAGUE)!);
const rates = exchangeRates(hours)!;
const unit = { div: rates.chaosPerDiv, chaos: 1, ex: rates.chaosPerEx };
const each = (name: string, u: Anchor) => rates.chaos[F.ids[name]].each / unit[u];

describe('currency exchange prices', () => {
  // As displayed: "2,61 <-> 1 div" is one divine for 2.61 of them.
  it.each<[string, number, Anchor]>([
    ['Mirror of Kalandra', 2060, 'div'], ["Hinekora's Lock", 387, 'div'], ['Fracturing Orb', 2.74, 'div'], ['Perfect Chaos Orb', 2.6, 'div'],
    ['Perfect Exalted Orb', 2.14, 'div'], ['Divine Orb', 24.5, 'chaos'], ["Perfect Jeweller's Orb", 10.3, 'chaos'], ['Orb of Annulment', 1 / 2.61, 'div'],
    ['Cryptic Key', 6.71, 'chaos'], ['Perfect Orb of Augmentation', 1 / 4.62, 'div'], ['Greater Chaos Orb', 2.91, 'chaos'], ['Perfect Regal Orb', 1.64, 'chaos'],
    ['Perfect Orb of Transmutation', 1.5, 'chaos'], ['Orb of Chance', 1 / 1.07, 'chaos'], ['Greater Exalted Orb', 1 / 2.53, 'chaos'], ['Vaal Orb', 1 / 64.6, 'div'],
    ["Gemcutter's Prism", 1 / 4.4, 'chaos'], ["Armourer's Scrap", 1 / 5.65, 'chaos'], ['Greater Regal Orb', 1 / 5.68, 'chaos'],
  ])('%s is %f %s', (name, shown, u) => {
    // Shown with three digits: within the rounding.
    expect(Math.abs(each(name, u) / shown - 1)).toBeLessThan(0.006);
  });

  it('shows a stack in the largest currency it makes one of', () => {
    const stack = (name: string, n: number) => { const v = inLargest(rates.chaos[F.ids[name]].each * n, rates); return `${v.amount.toPrecision(3)} ${v.unit}`; };
    expect(stack('Orb of Annulment', 10)).toBe('3.83 div');
    expect(stack('Exalted Orb', 329)).toBe('21.5 chaos');
    expect(stack('Orb of Augmentation', 8)).toBe('2.06 ex');
    expect(stack('Divine Orb', 246)).toBe('246 div');
  });

  it('marks a price with few trades in the last hour, and keeps the latest one it had', () => {
    const lock = F.ids["Hinekora's Lock"], last = hours.at(-1)!;
    const quiet = exchangeRates([...hours.slice(0, -1), { ...last, items: { ...last.items, [lock]: {} } }])!;
    expect(quiet.chaos[lock].thin).toBe(true);
    expect(quiet.chaos[lock].each / quiet.chaosPerDiv).toBeGreaterThan(300);
    expect(rates.chaos[F.ids['Orb of Annulment']].thin).toBe(false);
  });

  it('takes the average of the day when the last hour is a few odd trades', () => {
    const at = (hour: number, units: number, paid: number) => ({ hour, items: { [ANCHORS.div]: { chaos: [1, 25] }, [ANCHORS.ex]: { chaos: [15, 1] }, x: { ex: [units, paid] } } }) as never;
    const odd = exchangeRates([at(0, 100, 100), at(3600, 100, 100), at(7200, 50, 10)])!;
    expect(odd.chaos.x.thin).toBe(true);
    expect(odd.chaos.x.each / odd.chaosPerEx).toBeCloseTo(210 / 250);
    const usual = exchangeRates([at(0, 100, 100), at(3600, 100, 100), at(7200, 50, 40)])!;
    expect([usual.chaos.x.thin, usual.chaos.x.each / usual.chaosPerEx]).toEqual([false, expect.closeTo(0.8)]);
  });

  it('prices the table on the exchange, and keeps the rest in divines', () => {
    const t = withExchange({ ...emptyPrices(), league: LEAGUE, divineInEx: 100, ex: { 'Orb of Annulment': 1, 'Some Gem': 50 } }, rates, new Map([['Orb of Annulment', F.ids['Orb of Annulment']]]));
    expect(t.divineInEx).toBeCloseTo(rates.chaosPerDiv / rates.chaosPerEx);
    expect(t.ex['Orb of Annulment'] / t.divineInEx).toBeCloseTo(1 / 2.61, 2);
    expect(t.ex['Some Gem'] / t.divineInEx).toBeCloseTo(0.5);
    expect(t.updated).toBe(new Date((rates.hour + 3600) * 1000).toISOString());
  });

  it('gives nothing without a rate, for an hour not published yet or another league', () => {
    expect(exchangeRates([])).toBeUndefined();
    expect(parseExchangeHour({ markets: [] }, 0, LEAGUE)).toBeUndefined();
    expect(parseExchangeHour({ error: 'x' }, 0, LEAGUE)).toBeUndefined();
    expect(parseExchangeHour(F.hours[0], 0, 'Standard')).toBeUndefined();
    expect(lastExchangeHour(Date.UTC(2026, 11, 26, 14, 59))).toBe(Date.UTC(2026, 11, 26, 13) / 1000);
  });
});
