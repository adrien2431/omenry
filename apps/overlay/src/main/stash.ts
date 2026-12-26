// What the stacks of the open stash tab are worth: the prices (GGG's hourly history of the Currency Exchange, kept in
// the settings folder) and the labels written on the slots. The reading itself is the engine's (stash.ts).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EXCHANGE_HOURS, exchangeRates, exchangeUrl, inLargest, lastExchangeHour, parseExchangeHour, type ExchangeHour, type ExchangeRates, type StashStack } from '@omenry/engine';
import type { Mark } from '../shared/types.ts';
import type { FetchLike } from './trade.ts';

const PARALLEL = 4;

export class ExchangePrices {
  private league = '';
  private hours: ExchangeHour[] = [];
  private running?: Promise<ExchangeRates | undefined>;

  constructor(private deps: { fetch: FetchLike; file: string; log: (...parts: unknown[]) => void; now?: () => number }) {}

  /** Fetches the hours missing from the last day (all of them once, then one an hour) and prices every item. */
  refresh(league: string): Promise<ExchangeRates | undefined> {
    this.running ??= this.update(league).finally(() => { this.running = undefined; });
    return this.running;
  }

  /** The prices at hand, without waiting; undefined when they are not of the last hours. */
  rates(league: string) {
    const r = this.league === league ? exchangeRates(this.hours) : undefined;
    return r && this.fresh(r) ? r : undefined;
  }

  /** Of the last full hour, or of the one before while GGG has not published it. */
  fresh(r: ExchangeRates) { return r.hour >= lastExchangeHour(this.now()) - 3600; }

  private now() { return this.deps.now?.() ?? Date.now(); }

  private async update(league: string) {
    if (this.league !== league) {
      this.hours = [];
      try {
        const kept = existsSync(this.deps.file) ? JSON.parse(readFileSync(this.deps.file, 'utf8')) : undefined;
        if (kept?.league === league) this.hours = kept.hours;
      } catch (e) { this.deps.log('exchange', 'cache unreadable', String(e)); }
      this.league = league;
    }
    const last = lastExchangeHour(this.now());
    const wanted = Array.from({ length: EXCHANGE_HOURS }, (_, i) => last - i * 3600);
    this.hours = this.hours.filter((h) => wanted.includes(h.hour));
    const missing = wanted.filter((hour) => !this.hours.some((h) => h.hour === hour));
    const got: ExchangeHour[] = [];
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let hour = missing.shift(); hour !== undefined; hour = missing.shift()) {
        try {
          const r = await this.deps.fetch(exchangeUrl(hour), {});
          // The last hour comes out seconds after it ends: asked again at the next refresh.
          const h = r.ok ? parseExchangeHour(await r.json(), hour, league) : undefined;
          if (h) got.push(h);
        } catch (e) { this.deps.log('exchange', hour, String(e)); missing.length = 0; }
      }
    }));
    if (got.length) {
      this.hours.push(...got);
      writeFileSync(this.deps.file, JSON.stringify({ league, hours: this.hours }));
    }
    return exchangeRates(this.hours);
  }
}

const UNIT_ICONS = { div: 'Divine Orb', chaos: 'Chaos Orb', ex: 'Exalted Orb' } as const;
/** Three digits, more only for the whole part. */
export const shortAmount = (n: number) => String(n >= 100 ? Math.round(n) : Number(n.toPrecision(3)));

/** One label in the bottom right corner of each stack that has a price. (left, top): the capture's corner in the game
 *  window; k: physical pixels per window DIP. */
export function stashMarks(stacks: StashStack[], rates: ExchangeRates, { left, top, k }: { left: number; top: number; k: number }): Mark[] {
  return stacks.flatMap((s): Mark[] => {
    const price = rates.chaos[s.id];
    if (!price) return [];
    const { amount, unit } = inLargest(price.each * s.count, rates);
    return [{ kind: 'price', x: (left + s.x + s.size) / k, y: (top + s.y + s.size) / k, text: `${price.thin || s.about ? '~' : ''}${shortAmount(amount)}`, icon: UNIT_ICONS[unit] }];
  });
}
