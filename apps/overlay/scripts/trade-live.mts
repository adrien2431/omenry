// Live price check against the real trade site, for a few sample items. Keeps requests minimal:
// trade data comes from the disk cache when fresh, then one search + one fetch per item.
// Run from apps/overlay:  ../../packages/engine/node_modules/.bin/tsx scripts/trade-live.mts [--record]
// --record saves the search/fetch answers to test/fixtures/live-<sample>-{search,fetch}.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchNinjaPrices, parseItemText } from '@omenry/engine';
import { RARE_AMULET, RARE_BODY, RARE_CROSSBOW, RARE_RING } from '../../../packages/engine/test/samples.ts';
import { TradeClient, type FetchLike } from '../src/main/trade.ts';

const record = process.argv.includes('--record');
const fixtures = join(import.meta.dirname, '../test/fixtures');
let current = '';
const recording: FetchLike = async (url, init) => {
  const res = await fetch(url, init as RequestInit);
  const kind = /\/search\//.test(url) ? 'search' : /\/fetch\//.test(url) ? 'fetch' : '';
  const rl = ['x-rate-limit-policy', 'x-rate-limit-rules', 'x-rate-limit-ip', 'x-rate-limit-ip-state', 'retry-after']
    .map((h) => res.headers.get(h) ? `${h}: ${res.headers.get(h)}` : '').filter(Boolean).join(' | ');
  console.log(`  ${init?.method ?? 'GET'} ${url.slice(0, 110)} -> ${res.status}  ${rl}`);
  if (!record || !kind) return res;
  const body = await res.text();
  mkdirSync(fixtures, { recursive: true });
  writeFileSync(join(fixtures, `live-${current}-${kind}.json`), body);
  if (kind === 'search' && init?.body) writeFileSync(join(fixtures, `live-${current}-query.json`), init.body);
  return { ok: res.ok, status: res.status, headers: res.headers, json: async () => JSON.parse(body), text: async () => body };
};

// poe.ninja's default league can lag behind (it picks the "indexed" one): use the trade site's current league.
const probe = new TradeClient({ fetch: recording, cacheDir: join(tmpdir(), 'omenry-trade-cache') });
const prices = await fetchNinjaPrices(await probe.league());
console.log(`poe.ninja: league ${prices.league}, 1 div = ${Math.round(prices.divineInEx)} ex`);
const client = new TradeClient({ fetch: recording, cacheDir: join(tmpdir(), 'omenry-trade-cache'), log: console.log });
const league = await client.league();
console.log('trade league:', league);

for (const [name, text] of Object.entries({ ring: RARE_RING, amulet: RARE_AMULET, body: RARE_BODY, crossbow: RARE_CROSSBOW })) {
  current = name;
  const parsed = parseItemText(text);
  const filters = await client.defaultFilters(parsed);
  console.log(`\n== ${name}: ${filters.summary}`);
  for (const p of filters.item.props.filter((x) => x.enabled)) console.log(`  [prop] ${p.text} min ${p.min}`);
  for (const s of filters.stats.filter((x) => x.enabled)) console.log(`  [on]  ${s.text}  (${s.statId}${s.altStatIds ? ' +' + s.altStatIds.length : ''}) min ${s.min ?? '-'}${s.max !== undefined ? ' max ' + s.max : ''}`);
  for (const s of filters.stats.filter((x) => !x.enabled)) console.log(`  [off] ${s.text}  (${s.note ?? ''})`);
  const r = await client.priceCheck(parsed, filters, { prices, league });
  console.log(`  total ${r.total}  ${r.url}`);
  for (const l of r.listings) console.log(`   ${l.amount} ${l.currency} = ${l.ex?.toFixed(1) ?? '?'} ex  ${l.indexed.slice(0, 10)}${l.instantBuyout ? ' buyout' : ''}${l.online ? ' online' : ''}${l.ignored ? '  [' + l.ignored + ']' : ''}`);
  console.log('  estimate', JSON.stringify(r.estimate));
  console.log('  verdict ', JSON.stringify(r.verdict));
}
