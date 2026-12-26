// Stash values: the hourly prices are fetched once and kept, and each stack gets one label in its corner.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANCHORS, EXCHANGE_HOURS, exchangeUrl } from '@omenry/engine';
import { ExchangePrices, shortAmount, stashMarks } from '../src/main/stash.ts';

const LEAGUE = 'Conquerors of Wraeclast', HOUR = 1_798_286_400;
const { ids } = JSON.parse(readFileSync(new URL('../../../packages/engine/test/fixtures/exchange-2026-12-26.json', import.meta.url), 'utf8')) as { ids: Record<string, string> };
const market = (a: string, b: string, va: number, vb: number) => ({ league: LEAGUE, market_pair: [a, b], volume_traded: { [a]: va, [b]: vb } });
const markets = [market(ANCHORS.div, ANCHORS.chaos, 100, 2500), market(ANCHORS.ex, ANCHORS.chaos, 1600, 100), market(ids['Orb of Annulment'], ANCHORS.div, 100, 40), market(ids['Vaal Orb'], ANCHORS.div, 2, 1)];

describe('stash values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omenry-stash-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const client = (asked: string[], now: number, unpublished?: string) => new ExchangePrices({
    file: join(dir, 'exchange.json'), log: () => undefined, now: () => now * 1000,
    fetch: async (url) => { asked.push(url); return { ok: url !== unpublished, status: 200, headers: { get: () => null }, json: async () => ({ markets }) } as never; },
  });

  it('fetches a day of prices once, then only the hours it lacks', async () => {
    const asked: string[] = [];
    const first = client(asked, HOUR + 60, exchangeUrl(HOUR - 3600));
    expect(first.rates(LEAGUE)).toBeUndefined();
    await Promise.all([first.refresh(LEAGUE), first.refresh(LEAGUE)]);
    expect(new Set(asked).size).toBe(EXCHANGE_HOURS);
    expect(asked.length).toBe(EXCHANGE_HOURS);
    // The last hour was not out yet: it is the only one a restart asks for.
    asked.length = 0;
    await client(asked, HOUR + 300).refresh(LEAGUE);
    expect(asked).toEqual([exchangeUrl(HOUR - 3600)]);
    expect(first.rates(LEAGUE)?.hour).toBe(HOUR - 7200);
    // Hours later, the prices at hand are too old to show without asking.
    const late = client(asked, HOUR + 5 * 3600);
    void late.refresh(LEAGUE);
    expect(late.rates(LEAGUE)).toBeUndefined();
  });

  it('writes the value of each stack in the corner of its slot', async () => {
    const rates = (await client([], HOUR + 300).refresh(LEAGUE))!;
    const stack = (name: string, id: string, count: number) => ({ x: 50, y: 105, size: 70, id, name, count });
    const label = (name: string, id: string, count: number) => { const [m] = stashMarks([stack(name, id, count)], rates, { left: 0, top: 100, k: 1.25 }); return m?.kind === 'price' ? [m.text, m.icon, m.x, m.y] : undefined; };
    expect(label('Orb of Annulment', ids['Orb of Annulment'], 10)).toEqual(['4', 'Divine Orb', 96, 220]);
    expect(label('Exalted Orb', ANCHORS.ex, 329)).toEqual(['20.6', 'Chaos Orb', 96, 220]);
    expect(label('Exalted Orb', ANCHORS.ex, 3)).toEqual(['3', 'Exalted Orb', 96, 220]);
    expect(label('Vaal Orb', ids['Vaal Orb'], 4)).toEqual(['~2', 'Divine Orb', 96, 220]); // two trades in the hour
    // A count the game only shows rounded, in a smaller slot.
    expect(stashMarks([{ ...stack('Exalted Orb', ANCHORS.ex, 18200), size: 63, about: true }], rates, { left: 0, top: 100, k: 1 })).toEqual([{ kind: 'price', x: 113, y: 268, text: '~45.5', icon: 'Divine Orb' }]);
    expect(label('Never traded', 'Metadata/Items/None', 4)).toBeUndefined();
    expect([3.8314, 21.52, 2.057, 246, 1234.5, 0.0417].map(shortAmount)).toEqual(['3.83', '21.5', '2.06', '246', '1235', '0.0417']);
  });
});
