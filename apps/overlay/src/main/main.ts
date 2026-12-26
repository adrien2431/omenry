// Omenry - Electron main process.
// In game: a transparent click-through overlay attached to the "Path of Exile 2" window (electron-overlay-window,
// the same model as Exiled Exchange 2). It reacts when YOU copy an item with Ctrl+Alt+C: a passive key listener sees
// the key press and we read the clipboard once for it (GGG: one read per manual key press). We never send keys or
// clicks to the game, never read its memory or files. The one exception to "never its screen": while the game has focus,
// a small capture a few times a second looks for the panels the game cannot copy (the Runeshape Combinations of a
// Runic Remnant, the Well of Souls) and reads them (screen-watch.ts, scanners/). Settings turn it off. The stash key
// captures the stash once per press (stash.ts).
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, screen, shell, Tray } from 'electron';
import { Worker } from 'node:worker_threads';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OverlayController, OVERLAY_WINDOW_OPTS } from 'electron-overlay-window';
import { fetchNinjaPrices, emptyPrices, isItemText, parseCurrencyStack, parseItemText, STASH_HEIGHT, withExchange, type Pixels, type PriceTable, type StashIcon, type StashStack, type TargetSpec } from '@omenry/engine';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { RateLimitError, TradeApiError, TradeClient } from './trade.ts';
import { marketCurve } from './market.ts';
import { startUpdater, type Updater } from './updater.ts';
import { ScreenReader } from './screen.ts';
import { ExchangePrices, stashMarks } from './stash.ts';
import { ScreenWatcher, type Scanner } from './screen-watch.ts';
import { remnantScanner } from './scanners/remnant.ts';
import { wellScanner } from './scanners/well.ts';
import { getLang, pickLang, setLang, t } from '../shared/i18n.ts';
import type { PriceCheckFilters } from '../shared/trade-types.ts';
import { baseKey } from '../shared/basekey.ts';
import { DEFAULT_CONFIG, type Analysis, type AltView, type Config, type AiContext, type ChatMsg, type MarketCurve, type MarketProbe, type PlanView, type UpdateStatus } from '../shared/types.ts';
import { ask, cancelAll, cleanAiDir, coachSystem, COACH_SITES } from './ai.ts';
import { laddersText, mcpConfigFile, mcpScript, priceText, startBridge, type Bridge, type LadderText } from './coach.ts';
import type { TargetArgs } from './coach-tools.ts';
import { matchStat, statIndexOf, tradeCategory } from './trade.ts';
import { searchQuery, type SearchSpec } from './market.ts';
import { randomUUID } from 'node:crypto';

const STANDALONE = process.argv.includes('--no-overlay') || process.argv.includes('--standalone');
const DIST = __dirname;
// --profile=<dir> runs a separate copy (own settings, own single-instance lock), for testing next to the real one.
const PROFILE = process.argv.find((a) => a.startsWith('--profile='))?.slice('--profile='.length);
if (PROFILE) app.setPath('userData', PROFILE);
const USER = app.getPath('userData');
const CONFIG_FILE = join(USER, 'config.json');
const PRICES_FILE = join(USER, 'prices.json');

if (!app.requestSingleInstanceLock()) app.exit(0);
// Starting the app again (Start menu, desktop shortcut) shows the running one.
app.on('second-instance', () => { send('panel', { visible: true }); if (STANDALONE) win?.focus(); });
if (process.platform === 'win32' && !STANDALONE) app.disableHardwareAcceleration(); // needed for a transparent overlay

let config: Config = { ...DEFAULT_CONFIG };
let prices: PriceTable = emptyPrices();
let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let updater: Updater | undefined;
/** Game patch of the bundled game data (RePoE version), shown in Settings. */
let dataPatch: string | undefined;
let gameActive = false;
let attached = false; // the panel asks for it on load: the attach event can come before the panel listens
let interactive = false;
let panelRect: { x: number; y: number; width: number; height: number } | null = null;
let currentText = '';
let lastAnalysis: Analysis | undefined;
let analyzeSeq = 0;
/** The analysis run `lastAnalysis` belongs to: a newer one may be on its way. */
let lastSeq = 0;
let quitting = false;

// Panel errors and crashes go to userData/log.txt (Tray > Open settings folder).
function log(...parts: unknown[]) {
  try { mkdirSync(USER, { recursive: true }); appendFileSync(join(USER, 'log.txt'), `${new Date().toISOString()} ${parts.map(String).join(' ')}
`); } catch { /* ignore */ }
}
process.on('uncaughtException', (e) => log('main error', e.stack ?? e));

// ---------------- config ----------------
/** Builds before 0.1.0 kept settings in %APPDATA%/@poe2c/overlay: carry the config over once. */
function migrateSettings() {
  if (PROFILE) return;
  const old = join(app.getPath('appData'), '@poe2c', 'overlay', 'config.json');
  if (existsSync(CONFIG_FILE) || !existsSync(old)) return;
  try { mkdirSync(USER, { recursive: true }); copyFileSync(old, CONFIG_FILE); } catch { /* start fresh */ }
}
function loadConfig() {
  migrateSettings();
  try { config = { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) }; } catch (e) {
    config = { ...DEFAULT_CONFIG };
    // A damaged file is kept aside before the next save replaces it.
    if (existsSync(CONFIG_FILE)) { log('config unreadable, kept as config.bad.json:', (e as Error).message); try { copyFileSync(CONFIG_FILE, join(USER, 'config.bad.json')); } catch { /* ignore */ } }
  }
  // Older configs counted stacks (inventory); the currency picker replaced that.
  delete (config as Partial<Config> & { inventory?: unknown; useInventory?: unknown }).inventory;
  delete (config as Partial<Config> & { useInventory?: unknown }).useInventory;
  // 0.9.0 read the Remnant on a key press; it is watched now.
  delete (config as Partial<Config> & { remnantKey?: unknown }).remnantKey;
  // 0.15 dropped goals: an endgame base follows the route worth the most on trade.
  delete (config as Partial<Config> & { goalId?: unknown }).goalId;
  delete (config as Partial<Config> & { customGoal?: unknown }).customGoal;
  applyLang();
}
/** Tray and toasts follow the panel language. */
function applyLang() { setLang(pickLang(config.lang, app.getPreferredSystemLanguages())); }
function saveConfig() {
  mkdirSync(USER, { recursive: true });
  // Written beside, then renamed over: a crash mid-write never leaves a half file.
  const tmp = `${CONFIG_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(config, null, 2));
  renameSync(tmp, CONFIG_FILE);
}

// ---------------- engine workers ----------------
// Two engines on their own threads: 'quick' reads every copy at once (the panel opens on it), 'plan' makes the plans,
// seconds each. A copy never waits behind the plan of the one before, and a plan nobody looks at any more (a newer
// copy came) is dropped with its engine, which comes back fresh at once.
type Lane = 'quick' | 'plan';
interface Engine { w: Worker; pending: Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; seq?: number }> }
const engines: Partial<Record<Lane, Engine>> = {};
let rpcId = 0;
const laneOf = (msg: Record<string, unknown>): Lane => ((msg.type === 'analyze' && msg.withPlan) || msg.type === 'alternative' || msg.type === 'spend' ? 'plan' : 'quick');
/** One engine call. `seq`: the copy a panel plan is for (it may be dropped for a newer one). */
function rpc<T = any>(msg: Record<string, unknown>, seq?: number): Promise<T> {
  const id = ++rpcId, e = engines[laneOf(msg)]!;
  return new Promise((resolve, reject) => { e.pending.set(id, { resolve, reject, seq }); e.w.postMessage({ ...msg, id }); });
}
/** Data and prices go to both engines. */
const rpcAll = <T = any>(msg: Record<string, unknown>) => Promise.all((['quick', 'plan'] as const).map((l) => {
  const id = ++rpcId, e = engines[l]!;
  return new Promise<T>((resolve, reject) => { e.pending.set(id, { resolve, reject }); e.w.postMessage({ ...msg, id }); });
})).then((r) => r[0]);
const GAME_DATA = join(DIST, 'game-data.json');
let workerRestarts = 0;
function startEngine(lane: Lane, withData = false) {
  const w = new Worker(join(DIST, 'worker.js'));
  const e: Engine = { w, pending: new Map() };
  engines[lane] = e;
  w.on('message', (m: { id: number; result?: unknown; error?: string }) => {
    const p = e.pending.get(m.id);
    if (!p) return;
    e.pending.delete(m.id);
    // The worker sends the stack: the log keeps it, the panel shows its first line.
    if (m.error) { log('worker', m.error); p.reject(new Error(m.error.split('\n')[0].replace(/^\w*Error: /, ''))); } else p.resolve(m.result);
  });
  w.on('error', (err) => log('worker error', err.stack ?? err));
  // A crashed engine (out of memory on a huge plan...) fails what was waiting on it, then comes back, a few times.
  w.on('exit', (code) => {
    if (quitting || engines[lane] !== e) return;
    log('worker exit', lane, code);
    for (const p of e.pending.values()) p.reject(new Error('The engine stopped.'));
    e.pending.clear();
    if (++workerRestarts > 3) { send('toast', t('The engine stopped. Restart Omenry.')); return; }
    send('toast', t('The engine stopped and was restarted. Copy the item again.'));
    startEngine(lane, true);
  });
  // Posted before anything else: the engine reads them first.
  if (withData) {
    for (const msg of [{ type: 'init', dataPath: GAME_DATA }, { type: 'prices', table: prices }]) {
      const id = ++rpcId;
      e.pending.set(id, { resolve: () => undefined, reject: (err) => log('worker start', String(err)) });
      w.postMessage({ ...msg, id });
    }
  }
}
/** A newer copy came: the plan engine drops the plans of older ones it is still making (not the coach's), and starts
 *  over at once on the new one instead of making it wait seconds. */
function dropStalePlans(seq: number) {
  const e = engines.plan;
  if (!e?.pending.size || [...e.pending.values()].some((p) => p.seq === undefined || p.seq >= seq)) return;
  log('engine', `dropping ${e.pending.size} plan(s) of an older copy`);
  for (const p of e.pending.values()) p.reject(new Error('superseded'));
  e.pending.clear();
  startEngine('plan', true);
  void e.w.terminate();
}

// ---------------- prices ----------------
// GGG's hourly history of the Currency Exchange (stash.ts) comes out seconds after each hour: it prices everything it
// has. poe.ninja, slower, prices the rest, and everything while the history cannot be loaded.
let ninja: PriceTable = emptyPrices();
let pricesFrom = '';
let itemIds: Map<string, string> | undefined;
async function usePrices(league: string | undefined) {
  itemIds ??= new Map((JSON.parse(readFileSync(join(DIST, 'stash-icons.json'), 'utf8')) as StashIcon[]).flatMap((i) => i.items.map((it) => [it.name, it.id])));
  const rates = league ? exchange.rates(league) : undefined;
  const from = `${ninja.league} ${ninja.updated} ${league} ${rates?.hour}`;
  if (from === pricesFrom || (!rates && !ninja.updated)) return;
  pricesFrom = from;
  const base = !league || ninja.league === league ? ninja : { ...emptyPrices(), league };
  prices = rates ? withExchange(base, rates, itemIds) : ninja;
  await rpcAll({ type: 'prices', table: prices });
  send('prices', priceInfo());
  reanalyze();
}
async function refreshPrices(force = false) {
  try {
    // Same league as the trade site (poe.ninja's "indexed" flag can still point at the previous league).
    // A league set by hand that has ended falls back to the current one (see TradeClient.league).
    const league = await trade().league(config.league || undefined).catch(() => config.league || undefined);
    if (!force && existsSync(PRICES_FILE)) {
      const cached = JSON.parse(readFileSync(PRICES_FILE, 'utf8')) as PriceTable;
      ninja = cached;
      // The panel may have asked for the state, or an item been copied, before the cache was read.
      await usePrices(league);
      if (Date.now() - Date.parse(cached.updated) < 30 * 60_000 && (!league || cached.league === league)) return;
    }
    const t = await fetchNinjaPrices(league);
    if (Object.keys(t.ex).length > 5) {
      ninja = t;
      writeFileSync(PRICES_FILE, JSON.stringify(t));
      await usePrices(league);
    }
  } catch (e) {
    send('toast', t('Prices: {e} (using cached or estimated prices)', { e: (e as Error).message }));
  }
}

const priceInfo = () => ({ league: prices.league, updated: prices.updated, divineInEx: prices.divineInEx, count: Object.keys(prices.ex).length });

// ---------------- price check (official trade site, read-only searches) ----------------
let tradeClient: TradeClient | undefined;
function trade() {
  tradeClient ??= new TradeClient({ fetch: (url, init) => net.fetch(url, init as RequestInit) as never, cacheDir: USER, log });
  return tradeClient;
}
async function priceFilters(): Promise<PriceCheckFilters | null> {
  if (!currentText) return null;
  return trade().defaultFilters(parseItemText(currentText));
}
/** White bases priced this session (exalts), by baseKey: what a fresh base costs when a best-in-slot plan starts over. */
const basePrices: Record<string, number> = {};
async function priceCheck(filters: PriceCheckFilters, fresh = false, beforeSearch?: () => Promise<void>, text = currentText) {
  if (!text) throw new Error('Copy an item first.');
  let release = () => {};
  if (text === currentText) settle(new Promise<void>((r) => { release = r; }));
  const run = priceOf(text, filters, fresh, beforeSearch);
  pricing.set(text, run);
  try { return await run; } finally {
    release();
    if (pricing.get(text) === run) pricing.delete(text);
  }
}
/** Price checks under way, by item text: the plan of the copied item waits a little for its own (see ownPrice). */
const pricing = new Map<string, Promise<unknown>>();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The item's own price check is what it sells for now, and the best route values every move against it: the plan
 *  waits a moment for the check the panel starts as it shows the item, rather than show a price the check then
 *  contradicts. A check that comes later plans the item again (priceOf). */
async function ownPrice(text: string, quick: Analysis, current: () => boolean) {
  if (itemPrices.has(text) || !quick.autoPlan || quick.item?.rarity === 'normal' || config.autoPrice === false) return;
  // The panel asks for it a moment after the quick analysis reaches it.
  for (const t0 = Date.now(); !pricing.has(text) && Date.now() - t0 < 1000 && current();) await sleep(40);
  const p = pricing.get(text);
  if (p && current()) await Promise.race([p.catch(() => undefined), sleep(6000)]);
}
async function priceOf(text: string, filters: PriceCheckFilters, fresh: boolean, beforeSearch?: () => Promise<void>) {
  const parsed = parseItemText(text);
  // Queued behind a market search rather than failing on it (a search goes out every few seconds at most).
  const r = await trade().priceCheck(parsed, filters, { prices, league: config.league || undefined, fresh, beforeSearch, maxWaitMs: 15_000 });
  const ex = r.verdict?.listAt?.ex ?? r.estimate?.median;
  if (parsed.rarity === 'Normal' && ex && ex > 0) {
    const k = baseKey(parsed), old = basePrices[k];
    basePrices[k] = ex;
    // The plan of this base was priced without it: plan again with what a fresh one costs.
    if (!old || Math.abs(old - ex) > 0.2 * ex) { if (text === currentText) settle(reanalyze()); }
  } else if (ex && ex > 0) {
    itemPrices.delete(text);
    itemPrices.set(text, ex);
    if (itemPrices.size > 50) itemPrices.delete(itemPrices.keys().next().value!);
    // The best route was made without this price (or another one): once its plan is made, plan it again on it.
    settle((planning ?? Promise.resolve()).then(() => {
      const route = lastAnalysis?.plan?.route;
      if (text === currentText && route?.market && (route.own === undefined || Math.abs(route.own - ex) > 0.01 * ex)) return reanalyze();
    }));
  }
  return r;
}
/** Items priced this session (exalts, by item text): the floor of their worth in the best route. */
const itemPrices = new Map<string, number>();

// ---------------- market: what the outcomes of a craft sell for ----------------
/** Trade searches the market check and the coach may start in a window: the site's search rules (2026-12-18) are 5 in
 *  10 s, 15 in 60 s, 30 in 5 minutes (30 minutes of ban past it) and 600 in 6 hours (an hour of ban), shared with the
 *  player's price checks and own trade tabs. Past a window, plans are valued on the budget until a search frees up,
 *  then the copied item is priced again. */
const MARKET_WINDOWS = [{ max: 20, ms: 10 * 60_000 }, { max: 300, ms: 6 * 3600_000 }];
/** Market and coach searches go out this far apart: bursts got the IP banned well under the advertised limits (the
 *  player's own trade tabs share the quota). Each search fetches its cheapest listings right after. */
const MARKET_GAP_MS = 5000;
const marketSearches: number[] = [];
/** No market searches before this time (the site said to slow down). */
let marketPausedUntil = 0;
/** The next market or coach search may go out at this time. */
let nextSearchAt = 0;
const MARKET_FILE = () => join(USER, 'market-cache.json');

/** A search given up: the item it was for is not the copied one any more. */
class Superseded extends Error {}

/** One trade search for the market check or the coach, if the hour's count and a pause the site asked for allow it,
 *  once its turn comes (searches spaced by MARKET_GAP_MS). Searches the result cache answers never come here. */
async function takeSearch() {
  const paused = (t: number) => { if (t < marketPausedUntil) throw new RateLimitError(Math.ceil((marketPausedUntil - t) / 1000)); };
  const at = Date.now();
  const longest = MARKET_WINDOWS[MARKET_WINDOWS.length - 1].ms;
  while (marketSearches.length && at - marketSearches[0] > longest) marketSearches.shift();
  paused(at);
  for (const w of MARKET_WINDOWS) {
    const inside = marketSearches.filter((x) => at - x <= w.ms);
    if (inside.length >= w.max) throw new RateLimitError(Math.ceil((inside[inside.length - w.max] + w.ms - at) / 1000));
  }
  marketSearches.push(at);
  const slot = Math.max(at, nextSearchAt);
  nextSearchAt = slot + MARKET_GAP_MS;
  if (slot > at) await new Promise((r) => setTimeout(r, slot - at));
  paused(Date.now());
}

/** The other routes of an item are priced only while this many searches are left in the window: the routes the item
 *  leans to most come first. */
const SPARE_SEARCHES = 8;
/** A search left out: only cached curves were asked for. */
class CacheOnly extends Error {}
/** Searches still free in the window (the coach's included). */
function searchesLeft() {
  const at = Date.now();
  if (at < marketPausedUntil) return 0;
  return Math.min(...MARKET_WINDOWS.map((w) => w.max - marketSearches.filter((x) => at - x <= w.ms).length));
}
let resumeTimer: ReturnType<typeof setTimeout> | undefined;
/** Once searches are allowed again, the copied item valued on the budget for want of them is priced on trade. */
function resumeAfterPause() {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    const r = lastAnalysis?.plan?.route;
    if (currentText && lastAnalysis?.autoPlan && r && !r.market && config.marketCheck !== false) void reanalyze();
  }, Math.max(0, marketPausedUntil - Date.now()) + 1500);
}

/** The market curves of an item's best routes (one per goal weighed): from the cache, else priced on trade now (each
 *  route from its top count down to the item's own count less one), progress shown on the panel. `cacheOnly`: no
 *  search, the routes cached so far. A route left without one (check off, paused, failed, nothing listed) is valued
 *  on the budget, or left out of the comparison when another route has trade prices; the note says why. */
async function marketFor(probes: MarketProbe[], onProgress: (done: number, of: number) => void, stale: () => boolean = () => false, cacheOnly = false): Promise<{ curves: MarketCurve[]; note?: string; missing: MarketProbe[] }> {
  const curves: MarketCurve[] = [], missing: MarketProbe[] = [];
  if (config.marketCheck === false) return { curves, missing };
  let note: string | undefined;
  for (const probe of probes) {
    // A newer copy came: this item's searches stop (the ones made stay cached for its next copy).
    if (stale()) break;
    try {
      const curve = await marketCurve(trade(), probe, {
        prices, league: config.league || undefined, cacheFile: MARKET_FILE(), log, maxWaitMs: 30_000, from: (probe.met ?? 0) - 1, onProgress,
        beforeSearch: async () => {
          if (cacheOnly) throw new CacheOnly();
          if (stale()) throw new Superseded();
          await takeSearch();
          if (stale()) throw new Superseded();
        },
      });
      if (curve) curves.push(curve); else note ??= t('No comparable item listed on trade: valued on your budget.');
    } catch (e) {
      if (e instanceof Superseded) break;
      if (e instanceof CacheOnly) { missing.push(probe); continue; }
      if (e instanceof RateLimitError) {
        marketPausedUntil = Math.max(marketPausedUntil, Date.now() + Math.max(60, e.retryInSec) * 1000);
        log('market', 'paused', e.message);
        note = t('Trade searches paused for {m} min (rate limit): valued on your budget meanwhile.', { m: Math.max(1, Math.ceil((marketPausedUntil - Date.now()) / 60_000)) });
        resumeAfterPause();
      } else if (e instanceof TradeApiError && (e.status ?? 0) >= 500) {
        // The site is down: tried again in a minute on the item then copied.
        marketPausedUntil = Math.max(marketPausedUntil, Date.now() + 60_000);
        log('market', 'site down', e.message);
        note = t('The trade site is not answering: valued on your budget for now.');
        resumeAfterPause();
      } else {
        log('market', 'failed', String((e as Error).stack ?? e));
        note = t('Market check failed ({e}): valued on your budget.', { e: (e as Error).message });
      }
    }
  }
  return { curves, note, missing };
}

// ---------------- analysis ----------------
/** The hooks still call for a moment while the app quits, its window already gone. */
function send(channel: string, payload: unknown) { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); }
/** The plan of the copied item while it is being made (market searches included): the coach waits for it. */
let planning: Promise<void> | undefined;
/** A price check of the copied item and the plan made again on its price: the coach waits for them too, or it would
 *  answer on the plan the panel is about to replace. */
let settling: Promise<void> | undefined;
function settle(p: Promise<unknown>) {
  const mine: Promise<void> = Promise.all([settling, p]).then(() => undefined, () => undefined)
    .finally(() => { if (settling === mine) settling = undefined; });
  settling = mine;
}

async function analyze(text: string, show = false) {
  // A currency stack (currency, essences, bones, omens...): its market value, like Exiled Exchange 2.
  const stack = parseCurrencyStack(text);
  if (stack) {
    ++analyzeSeq;
    if (show) currencyCopy++;
    currentText = text;
    screenWatch.reread();
    lastAnalysis = currencyAnalysis(stack); lastSeq = analyzeSeq;
    send('analysis', lastAnalysis);
    if (show) showPanel();
    return;
  }
  const seq = ++analyzeSeq;
  dropStalePlans(seq);
  const quick = await rpc<Analysis>({ type: 'analyze', text, config: { ...config, basePrices }, withPlan: false });
  if (seq !== analyzeSeq) return;
  if (!quick.ok && quick.error === 'currency') return;
  currentText = text;
  // A panel read against the copied item (the Well of Souls) is judged again on this one.
  screenWatch.reread();
  lastAnalysis = quick; lastSeq = seq;
  const planned = (!!config.target || !!quick.autoPlan) && !!quick.item;
  send('analysis', { ...quick, planPending: planned });
  if (show) showPanel();
  if (planned && quick.ok) {
    let done!: () => void;
    const mine = planning = new Promise<void>((r) => { done = r; });
    let full: Analysis | undefined;
    try { full = await plan(); } finally { if (planning === mine) planning = undefined; done(); }
    if (full && !full.plan?.auto) await alternatives(text, full, seq);
  }
  async function plan(): Promise<Analysis | undefined> {
    const current = () => seq === analyzeSeq;
    // A best route is valued on what its outcomes sell for. The route the item leans to most is priced on trade first
    // and planned; the other routes weighed come from the cache, and the ones missing are priced after the first plan
    // shows, only while searches are left over and the item is still the copied one (a new copy stops them): scanning
    // items one after the other spends searches on the routes that matter.
    let market: Market = { curves: [], missing: [] };
    const [lead, ...rest] = quick.marketProbes ?? [];
    if (lead) {
      market = await marketFor([lead], (done, of) => {
        if (current()) send('analysis', { ...quick, planPending: true, marketPending: { done, of } });
      }, () => !current());
      if (!current()) return undefined;
      const cached = await marketFor(rest, () => undefined, () => !current(), true);
      market = { curves: [...market.curves, ...cached.curves], note: market.note, missing: cached.missing };
      send('analysis', { ...quick, planPending: true });
    }
    await ownPrice(text, quick, current);
    if (!current()) return undefined;
    const full = await planWith(market);
    if (!full || !market.missing.length || searchesLeft() < SPARE_SEARCHES) return full;
    send('analysis', { ...full, planPending: true });
    const more = await marketFor(market.missing, () => undefined, () => !current());
    if (!current()) return undefined;
    if (!more.curves.length) { send('analysis', full); return full; }
    return (await planWith({ ...market, curves: [...market.curves, ...more.curves], missing: [] }, full)) ?? full;
  }
  /** `shown`: the plan on screen, kept when this one fails. */
  async function planWith(market: Market, shown?: Analysis): Promise<Analysis | undefined> {
    let full: Analysis;
    try {
      full = await rpc<Analysis>({ type: 'analyze', text, config: { ...config, basePrices, markets: market.curves, itemPrice: itemPrices.get(text) }, withPlan: true }, seq);
      // A note only when the route followed has no trade prices.
      const r = full.plan?.route;
      if (market.note && r && !r.market) full = { ...full, plan: { ...full.plan!, errors: [...full.plan!.errors, market.note] } };
    } catch (err) {
      // The quick analysis (or the plan shown) stays, without the "planning" spinner (a plan dropped for a newer copy
      // says nothing).
      if (seq === analyzeSeq) { send('analysis', shown ?? quick); send('toast', t('Planning failed: {e}', { e: (err as Error).message })); }
      return undefined;
    }
    if (seq !== analyzeSeq) return undefined;
    lastAnalysis = full;
    send('analysis', full);
    return full;
  }
}
type Market = { curves: MarketCurve[]; note?: string; missing: MarketProbe[] };
let currencyCopy = 0;
function currencyAnalysis(stack: { name: string; count: number; itemClass: string }): Analysis {
  const known = stack.name in prices.ex;
  return {
    ok: true, warnings: [], ms: 0,
    currency: {
      name: stack.name, itemClass: stack.itemClass, stack: stack.count, each: known ? prices.ex[stack.name] : undefined,
      league: prices.league, tradeLeague: config.league || '', copy: currencyCopy,
    },
  };
}
async function exchangeCheck(fresh = false) {
  const stack = currentText ? parseCurrencyStack(currentText) : undefined;
  if (!stack) throw new Error('Copy a currency stack first.');
  return trade().exchangeCheck(stack.name, { prices, league: config.league || undefined, fresh });
}
/** The copied item again, after a setting or prices changed. */
function reanalyze(): Promise<void> {
  return currentText ? analyze(currentText).catch((err) => send('toast', String(err.message ?? err))) : Promise.resolve();
}

/** Easier versions of the target, planned one per worker call so a new copy only waits for the one in progress, and
 *  shown as each lands. On their own only when the target is out of reach; else when the player asks (they cost
 *  seconds of planning each). */
async function alternatives(text: string, full: Analysis, seq: number, asked = false) {
  const p = full.plan;
  if (!p || p.done || (!asked && isFinite(p.expected))) return;
  const alts: AltView[] = [];
  const push = (pending: boolean) => { lastAnalysis = { ...full, plan: { ...p, alternatives: [...alts], altPending: pending } }; send('analysis', lastAnalysis); };
  push(true);
  for (let i = 0; ; i++) {
    let r: { total: number; alt?: AltView };
    // One easier version that fails to plan ends the list, it never leaves the spinner on or breaks the analysis.
    try { r = await rpc({ type: 'alternative', text, config, index: i }, seq); }
    catch (err) { log('alternative', String(err)); if (seq === analyzeSeq) push(false); return; }
    if (seq !== analyzeSeq) return;
    if (r.alt) alts.push(r.alt);
    const more = i + 1 < r.total;
    push(more);
    if (!more) return;
  }
}

// The user's own Ctrl+Alt+C puts the item text on the clipboard. The hook only listens (it never blocks or sends a
// key); when C is released after a Ctrl+C / Ctrl+Alt+C made in the game, we wait for that copy, once per key press.
// The game writes the clipboard a moment after the key, sometimes after it is released (currency stacks). Like Exiled
// Exchange 2, an item text already on the clipboard is cleared when C goes down, then the clipboard is read until the
// game writes an item there, 600 ms at most. A Ctrl+C that copies nothing (no item under the cursor, C pressed for the
// character panel while Ctrl is held) shows nothing: the previous item used to come back then, in the middle of a fight.
// Copying the same item twice still works, the game writes it again. Only an item text is ever cleared, never what
// the user copied elsewhere, and it is put back when no copy comes. Each copy has a number: only the latest one may
// show an item or put one back, a slower earlier one never overrides it.
// The clipboard is asynchronous since Electron 44: the clearing is chained, and reading waits for it, so a poll never
// sees the old item that was about to be cleared.
const COPY_POLL_MS = 40, COPY_WAIT_MS = 600;
let copyGen = 0;
/** The item text taken off the clipboard by the latest copy, to put back if no copy comes. */
let clearedItem: string | undefined;
/** The last item text a copy showed. */
let shownCopy = '';
/** The clearing started by the latest copy key. */
let clearing: Promise<void> = Promise.resolve();
const readClipboard = () => clipboard.readText().catch(() => '');
function beginCopy(): number {
  clearing = clearing.then(async () => {
    const t = await readClipboard();
    if (isItemText(t)) { await clipboard.writeText(''); clearedItem = t; }
  }).catch((err) => log('copy', 'clipboard', String(err)));
  return ++copyGen;
}
function showCopy(t: string, waited: number) {
  const name = t.replace(/\r/g, '').split('\n').slice(0, 4).find((l, i) => i > 0 && !/^(Item Class|Rarity):/.test(l));
  log('copy', name, `${waited} ms`);
  shownCopy = t;
  void analyze(t, true).catch((err) => send('toast', String(err.message ?? err)));
}
async function readItemFromClipboard(gen: number) {
  const t0 = Date.now();
  await clearing;
  const poll = async () => {
    if (gen !== copyGen) return; // a newer copy took over
    const t = await readClipboard();
    if (gen !== copyGen) return;
    const waited = Date.now() - t0;
    if (isItemText(t)) { clearedItem = undefined; showCopy(t, waited); return; }
    if (waited < COPY_WAIT_MS) { setTimeout(() => void poll(), COPY_POLL_MS); return; }
    const back = clearedItem;
    clearedItem = undefined;
    if (!back || t !== '') { log('copy', `nothing copied after ${waited} ms`); return; }
    await clipboard.writeText(back).catch(() => {});
    // Not the item shown last: the game wrote it before the key reached us (the main thread was busy a moment) and it
    // was cleared by mistake. It is this copy.
    if (back !== shownCopy) showCopy(back, waited);
    else log('copy', `nothing copied after ${waited} ms`);
  };
  await poll();
}
let injecting = false; // our own Ctrl+Alt+C (custom copy key) is on its way: the listener ignores it
function watchCopyKey() {
  // Ctrl is tracked from its own key events: the hook's ctrlKey flag can miss it.
  const CTRL = new Set<number>([UiohookKey.Ctrl, UiohookKey.CtrlRight]);
  let ctrl = false, cDown = false, cAt = 0, pending: number | undefined;
  // What is on the clipboard at launch is an old copy: never shown as one the game was faster to write.
  void readClipboard().then((t) => { if (!shownCopy) shownCopy = t; });
  // Ctrl is tracked even while our own Ctrl+Alt+C is on its way: the user may let go of Ctrl meanwhile.
  uIOhook.on('keydown', (e) => {
    if (CTRL.has(e.keycode)) { ctrl = true; return; }
    if (e.keycode !== UiohookKey.C) return;
    // Key repeat while C is held (a keydown every ~30 ms) is the same press: it must not clear the copy the game just
    // wrote. A key-up that never came does not make the next press a repeat: C is still for a second by then.
    const repeat = cDown && Date.now() - cAt < 1000;
    cDown = true; cAt = Date.now();
    if (repeat) return;
    // Every new press decides afresh: a plain C (the character panel) drops a copy left pending.
    pending = !injecting && (ctrl || e.ctrlKey) && (STANDALONE || gameActive) ? beginCopy() : undefined;
  });
  uIOhook.on('keyup', (e) => {
    if (CTRL.has(e.keycode)) { ctrl = false; return; }
    if (e.keycode !== UiohookKey.C) return;
    cDown = false;
    const gen = pending;
    pending = undefined;
    // During our own Ctrl+Alt+C, copyFromGame reads the copy (its number is newer: this one would stop at once).
    if (gen !== undefined && !injecting) void readItemFromClipboard(gen);
  });
  uIOhook.start();
}

// A custom copy key (Settings), like Exiled Exchange 2: each press sends the game's own Ctrl+Alt+C once, then the
// copy is read from the clipboard. With the default Ctrl+Alt+C nothing is ever sent: the game copies by itself.
const MODS: Record<string, number> = { Ctrl: UiohookKey.Ctrl, Alt: UiohookKey.Alt };
function normKey(k: string) { return k.replace(/\s+/g, '').replace(/CommandOrControl|CmdOrCtrl|Control/gi, 'Ctrl'); }
function isNativeCopyKey(k: string) { return /^ctrl\+(alt\+)?c$|^alt\+ctrl\+c$/i.test(normKey(k)); }
async function copyFromGame(held: string[]) {
  if (!gameActive || interactive || injecting) return;
  injecting = true;
  const gen = beginCopy();
  // The old item is off the clipboard before the game is asked for the new one.
  await clearing;
  // Press only the modifiers the user is not already holding for their own key.
  const press = ['Ctrl', 'Alt'].filter((m) => !held.includes(m)).map((m) => MODS[m]);
  for (const k of press) uIOhook.keyToggle(k, 'down');
  uIOhook.keyTap(UiohookKey.C);
  for (const k of press.reverse()) uIOhook.keyToggle(k, 'up');
  setTimeout(() => { injecting = false; void readItemFromClipboard(gen); }, 150);
}

// ---------------- screen scanners ----------------
// While the game has focus, the watcher looks for the panels the game cannot copy and writes over them (screen-watch.ts);
// each scanner knows one panel (scanners/).
let screenReader: ScreenReader | undefined;
const reader = () => (screenReader ??= new ScreenReader(log));
const scanners: Scanner<any>[] = [
  remnantScanner(() => ({ on: config.remnantWatch, minEx: config.remnantMinEx, byRunes: config.remnantPick !== 'price', showRunes: config.remnantRunes, prices, overrides: config.priceOverrides })),
  // Judged on the last copied item when it is the one in the Well (engine well.ts).
  wellScanner({ on: () => config.wellWatch, rate: (panel) => rpc({ type: 'well', panel, text: currentText, config, goalId: lastAnalysis?.ok && lastAnalysis.item ? lastAnalysis.goal?.id : undefined }) }),
];
const screenWatch = new ScreenWatcher({
  game: gameRect,
  grab: (r, width) => unseen(() => reader().grab(r, width)),
  // The last capture of each panel read stays in the settings folder (remnant.png), to see what was read; a search's
  // (the whole window) is deleted once read.
  ocr: async (r, { id, scale, keep }) => {
    const file = keep ? join(USER, `${id}.png`) : join(tmpdir(), `omenry-${id}-search.png`);
    try { return await unseen(() => reader().ocr(r, { file, scale })); } finally { if (!keep) rmSync(file, { force: true }); }
  },
  draw: (id, marks) => send('marks', { id, marks }),
  log,
}, scanners);
/** The game window in physical screen pixels, and physical pixels per window DIP. */
function gameRect() {
  if (!win) return undefined;
  const b = win.getBounds(), p = screen.dipToScreenRect(null, b);
  return p.width > 0 && b.width > 0 ? { rect: { x: p.x, y: p.y, w: p.width, h: p.height }, k: p.width / b.width } : undefined;
}
/** The overlay stays out of its own captures (Windows display affinity): its marks are never read as the game. The
 *  screen shows the change on the next frames, so the capture waits for them. */
const UNSEEN_MS = 50;
let unseenBy = 0; // captures under way: the stash key can come during one of the watcher's
async function unseen<T>(fn: () => Promise<T>): Promise<T> {
  if (!win) return fn();
  unseenBy++;
  win.setContentProtection(true);
  try { await new Promise((r) => setTimeout(r, UNSEEN_MS)); return await fn(); } finally { if (!--unseenBy) win?.setContentProtection(false); }
}
/** Watches while the game has focus; forgets every panel once the game window is gone. */
function watchScreen() {
  if (!attached) screenWatch.forgetAll();
  screenWatch.update(!STANDALONE && attached && gameActive);
}

// ---------------- stash values ----------------
// The stash key reads the open tab once and writes on each stack what it is worth (stash.ts). The labels go at the first
// click, wheel or key that could change what is under them; nothing looks at the screen again until the next press.
/** Where the stash can be in a window STASH_HEIGHT high: it is docked to the left. */
const STASH_AREA = { x: 0, y: 100, w: 890, h: 940 };
const exchange = new ExchangePrices({
  // GGG lets even a "not published yet" be cached for a year.
  fetch: (url, init) => net.fetch(url, { ...(init as RequestInit), cache: 'no-store' }) as never, file: join(USER, 'exchange.json'), log,
});
const exchangeLeague = () => trade().league(config.league || undefined);
let stashGen = 0, stashAt = 0;
function clearStash() {
  // The key press that asked for the labels reaches the hook too.
  if (Date.now() - stashAt < 150) return;
  stashGen++;
  send('marks', { id: 'stash', marks: [] });
}
const readStacks = (image: Pixels) => rpc<StashStack[]>({ type: 'stash', image, iconsPath: join(DIST, 'stash-icons.json') });
async function showStash() {
  const g = gameRect();
  if (!gameActive || !g) return;
  const gen = ++stashGen;
  stashAt = Date.now();
  send('marks', { id: 'stash', marks: [] });
  if (g.rect.h !== STASH_HEIGHT) { send('toast', t('Stash values need a game window {h} pixels high (yours: {n}).', { h: STASH_HEIGHT, n: g.rect.h })); return; }
  try {
    const { x, y, w, h } = STASH_AREA;
    const image = await unseen(() => reader().grab({ x: g.rect.x + x, y: g.rect.y + y, w, h }, w));
    const league = await exchangeLeague();
    const ready = exchange.rates(league);
    if (!ready) send('toast', t('Loading the exchange prices…'));
    const [stacks, rates] = await Promise.all([readStacks(image), ready ?? exchange.refresh(league)]);
    if (gen !== stashGen) return;
    log('stash', `${stacks.length} stacks`, `${Date.now() - stashAt} ms`);
    if (!rates) { send('toast', t('No exchange prices right now. Try again in a minute.')); return; }
    const marks = stashMarks(stacks, rates, { left: x, top: y, k: g.k });
    if (!exchange.fresh(rates)) send('toast', t('Exchange prices are from {h}: newer ones could not be loaded.', { h: new Date(rates.hour * 1000).toLocaleString() }));
    if (!marks.length) send('toast', t('No stack read here. Open a stash tab and keep the mouse off its items.'));
    send('marks', { id: 'stash', marks });
  } catch (e) {
    log('stash', String(e));
    send('toast', t('The stash could not be read: {e}', { e: (e as Error).message }));
  }
}
/** Prices follow the exchange hour by hour: only the hours not at hand are asked for. */
async function refreshExchange() {
  try {
    const league = await exchangeLeague();
    await exchange.refresh(league);
    await usePrices(league);
  } catch (e) { log('exchange', String(e)); }
}
function watchStash() {
  if (STANDALONE) return;
  const quiet = new Set<number>([UiohookKey.Ctrl, UiohookKey.CtrlRight, UiohookKey.Alt, UiohookKey.AltRight, UiohookKey.Shift, UiohookKey.ShiftRight]);
  // A held key repeats every ~30 ms: only its first press counts.
  let last = 0, lastAt = 0;
  uIOhook.on('keydown', (e) => {
    if (quiet.has(e.keycode)) return;
    const repeat = e.keycode === last && Date.now() - lastAt < 600;
    last = e.keycode; lastAt = Date.now();
    if (!repeat) clearStash();
  });
  uIOhook.on('keyup', () => { last = 0; });
  uIOhook.on('mousedown', clearStash);
  uIOhook.on('wheel', clearStash);
}

// ---------------- overlay window ----------------
function showPanel() {
  send('panel', { visible: true });
}

function setInteractive(v: boolean) {
  if (STANDALONE || v === interactive) return;
  interactive = v;
  // Esc or the overlay key with the cursor on the panel: it stays with the game until the cursor leaves the panel.
  if (!v) { hold = false; waitLeave = true; }
  if (v) OverlayController.activateOverlay(); else OverlayController.focusTarget();
  send('interactive', v);
}

// The panel follows the mouse, like Exiled Exchange 2: resting on it hands it the mouse, leaving it hands the mouse
// back to the game, so the inventory stays usable without pressing Esc. The hook only listens, it never sends input.
const DWELL_MS = 250, LEAVE_PAD = 6;
let hold = false; // the panel keeps the mouse while it is being dragged or a dropdown is open
let holdAt = 0, waitLeave = false;
function setHold(v: boolean) { hold = v; holdAt = Date.now(); }
function onPanel(p: Electron.Point, pad = 0) {
  if (!win || !panelRect) return false;
  const b = win.getContentBounds(), x = b.x + panelRect.x, y = b.y + panelRect.y;
  return p.x >= x - pad && p.x <= x + panelRect.width + pad && p.y >= y - pad && p.y <= y + panelRect.height + pad;
}
function trackMouse() {
  if (STANDALONE) return;
  let dwell: NodeJS.Timeout | undefined, entered = false;
  // A dropdown closed without a change keeps its focus and sends nothing: the next click or Esc ends the hold.
  // The click that opened it reaches the hook before the panel's message, hence the delay.
  const release = () => { if (hold && Date.now() - holdAt > 100) hold = false; };
  // Esc, or a click away from the panel, puts it away (the hook only listens: the game still gets the key and the
  // click). Not while the panel holds the mouse (a dropdown open, a drag): that click or Esc only ends the hold.
  // panelRect is null while the panel is hidden.
  // Not once the user moved to another app: the panel stays "interactive" until the game has focus again, and hiding
  // it then would hand the focus back to the game.
  const engaged = () => !!panelRect && (gameActive || (interactive && !!win?.isFocused()));
  uIOhook.on('mousedown', (e) => {
    const held = hold;
    release();
    if (!held && engaged() && !onPanel(screen.screenToDipPoint({ x: e.x, y: e.y }))) send('dismiss', 'click');
  });
  uIOhook.on('keydown', (e) => {
    if (e.keycode !== UiohookKey.Escape) return;
    const held = hold;
    release();
    if (!held && engaged()) send('dismiss', 'escape');
  });
  const stopDwell = () => { clearTimeout(dwell); dwell = undefined; };
  uIOhook.on('mousemove', (e) => {
    if (!win || !panelRect) { stopDwell(); return; }
    const p = screen.screenToDipPoint({ x: e.x, y: e.y });
    if (interactive) {
      stopDwell();
      // Shift+Space can activate the panel with the mouse elsewhere: wait until it has been on the panel once.
      if (onPanel(p)) entered = true;
      else if (entered && !hold && !onPanel(p, LEAVE_PAD)) { setInteractive(false); waitLeave = false; } // already left
      return;
    }
    entered = false;
    if (!onPanel(p)) waitLeave = false;
    if (!gameActive || waitLeave || !onPanel(p)) { stopDwell(); return; }
    dwell ??= setTimeout(() => {
      dwell = undefined;
      if (gameActive && !interactive && onPanel(screen.getCursorScreenPoint())) { entered = true; setInteractive(true); }
    }, DWELL_MS);
  });
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  if (STANDALONE) return;
  const key = config.overlayKey.replace(/\s+/g, '');
  // Shows the panel with the mouse on it; pressed again, puts it away.
  const ok = globalShortcut.register(key, () => {
    if (interactive) send('panel', { visible: false });
    else { send('panel', { visible: true }); setInteractive(true); }
  });
  if (!ok) send('toast', t('The key {k} is taken by another app. Change it in Settings.', { k: config.overlayKey }));
  if (!globalShortcut.register(normKey(config.stashKey), () => void showStash())) send('toast', t('The key {k} is taken by another app. Change it in Settings.', { k: config.stashKey }));
  if (!config.copyKey || isNativeCopyKey(config.copyKey)) return;
  const copy = normKey(config.copyKey);
  const held = copy.split('+').slice(0, -1).map((m) => (/^ctrl$/i.test(m) ? 'Ctrl' : /^alt$/i.test(m) ? 'Alt' : m));
  if (!globalShortcut.register(copy, () => void copyFromGame(held))) send('toast', t('The key {k} is taken by another app. Change it in Settings.', { k: config.copyKey }));
}

function watchPanel(w: BrowserWindow) {
  w.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log('panel', e.level, e.message, `${e.sourceId}:${e.lineNumber}`); });
  w.webContents.on('render-process-gone', (_e, d) => log('panel crashed', d.reason));
}

function createWindow() {
  const webPreferences = { preload: join(DIST, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
  if (STANDALONE) {
    win = new BrowserWindow({ width: 900, height: 860, title: 'Omenry', backgroundColor: '#14110d', autoHideMenuBar: true, webPreferences });
    win.loadFile(join(DIST, 'renderer', 'index.html'), { query: { mode: 'standalone' } });
    win.on('closed', () => app.quit());
    watchPanel(win);
    return;
  }
  win = new BrowserWindow({ ...OVERLAY_WINDOW_OPTS, width: 800, height: 600, webPreferences });
  watchPanel(win);
  win.setMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'reload' }, { role: 'toggleDevTools' }]));
  win.loadFile(join(DIST, 'renderer', 'index.html'), { query: { mode: 'overlay' } });
  // Esc is the hook's (trackMouse): it sees it whether the game or the panel has the keyboard.
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') e.preventDefault(); });
  OverlayController.events.on('attach', (ev: { hasAccess?: boolean }) => {
    if (ev.hasAccess === false) {
      dialog.showErrorBox(t('PoE2 window - no access'), t('Path of Exile 2 runs with administrator rights.\nRestart Omenry as administrator.'));
    }
    // The library treats the game as focused on attach, but sends no 'focus' event for it.
    gameActive = true;
    registerShortcuts();
    attached = true;
    send('attached', true);
    watchScreen();
  });
  OverlayController.events.on('focus', () => { gameActive = true; hold = false; if (interactive) { interactive = false; send('interactive', false); } registerShortcuts(); watchScreen(); });
  OverlayController.events.on('blur', () => { gameActive = false; clearStash(); if (!interactive) globalShortcut.unregisterAll(); watchScreen(); });
  OverlayController.events.on('detach', () => { gameActive = false; clearStash(); attached = false; send('attached', false); watchScreen(); });
  OverlayController.attachByTitle(win, config.windowTitle, { hasTitleBarOnMac: true });
}

function trayIcon() {
  // tray.png is drawn for 16 px; Electron loads tray@1.25x.png ... tray@2x.png beside it for scaled displays.
  const file = join(DIST, 'tray.png');
  if (existsSync(file)) return nativeImage.createFromPath(file);
  return nativeImage.createEmpty();
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip(`Omenry ${app.getVersion()}`);
  refreshTray();
}

function refreshTray() {
  if (!tray) return;
  const u = updater?.status();
  const update: Electron.MenuItemConstructorOptions[] = !u || u.status === 'disabled' ? []
    : u.status === 'ready' ? [{ label: t('Restart to update to {v}', { v: u.next ?? '' }), click: () => updater?.install() }]
    : u.status === 'downloading' ? [{ label: t('Downloading {v}…', { v: u.next ?? '' }), enabled: false }]
    : [{ label: t('Check for updates'), click: () => void updater?.check().then(announce) }];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Omenry ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: t('Show panel'), click: () => { send('panel', { visible: true }); setInteractive(true); } },
    { label: t('Refresh prices'), click: () => void refreshPrices(true) },
    { label: t('Open settings folder'), click: () => shell.openPath(USER) },
    ...update,
    { type: 'separator' },
    { label: t('Quit'), role: 'quit' },
  ]));
}

// ---------------- updates ----------------
function startUpdates() {
  let lastStatus: UpdateStatus['status'] | undefined;
  updater = startUpdater({
    log,
    onChange: (s) => {
      send('update', s);
      if (s.status !== lastStatus) refreshTray();
      if (s.status === 'ready' && lastStatus !== 'ready') send('toast', t('Version {v} is ready. It installs when you quit, or restart now from the tray or Settings.', { v: s.next ?? '' }));
      lastStatus = s.status;
    },
  });
}

/** Feedback for a check the user asked for. */
function announce(s: UpdateStatus) {
  if (s.status === 'latest') send('toast', t('You have the latest version ({v}).', { v: s.current }));
  else if (s.status === 'error') send('toast', t('Update check failed: {e}', { e: s.error ?? '' }));
}

// ---------------- IPC ----------------
function ipc() {
  ipcMain.handle('get-state', () => ({
    config, analysis: lastAnalysis, mode: STANDALONE ? 'standalone' : 'overlay',
    prices: priceInfo(),
    interactive, attached, icons: loadIcons(), update: updater?.status(), dataPatch, chat: chat.msgs,
  }));
  ipcMain.handle('update-check', async () => { const s = await updater?.check(); if (s) announce(s); return s; });
  ipcMain.on('update-install', () => updater?.install());
  ipcMain.handle('catalog', () => rpc({ type: 'catalog' }));
  ipcMain.handle('set-config', async (_e, patch: Partial<Config>) => {
    const leagueChanged = patch.league !== undefined && patch.league !== config.league;
    const keyChanged = (['overlayKey', 'copyKey', 'stashKey'] as const).some((k) => patch[k] !== undefined && patch[k] !== config[k]);
    config = { ...config, ...patch };
    saveConfig();
    if (keyChanged && gameActive) registerShortcuts();
    if (patch.lang !== undefined) { applyLang(); refreshTray(); }
    if (leagueChanged) void refreshPrices(true);
    watchScreen();
    // What is shown may rest on a setting (the goal, the skip threshold, the language): judged and drawn again.
    screenWatch.reread();
    screenWatch.refresh();
    reanalyze();
    return config;
  });
  ipcMain.handle('analyze-text', (_e, text: string) => analyze(text, true));
  ipcMain.handle('ladders', () => (currentText ? rpc({ type: 'ladders', text: currentText }) : []));
  ipcMain.handle('spend', () => (currentText ? rpc({ type: 'spend', text: currentText, config }) : null));
  ipcMain.handle('refresh-prices', () => refreshPrices(true));
  ipcMain.handle('price-filters', () => priceFilters());
  // Only on the plan of the latest analysis: one still on its way would be overwritten by these.
  ipcMain.handle('find-alternatives', () => (currentText && lastAnalysis?.plan && lastSeq === analyzeSeq ? alternatives(currentText, lastAnalysis, analyzeSeq, true) : undefined));
  ipcMain.handle('price-check', (_e, filters: PriceCheckFilters, fresh?: boolean) => priceCheck(filters, fresh));
  ipcMain.handle('exchange-check', (_e, fresh?: boolean) => exchangeCheck(fresh));
  ipcMain.on('focus-game', () => setInteractive(false));
  ipcMain.on('panel-rect', (_e, r) => { panelRect = r; });
  ipcMain.on('panel-hold', (_e, v: boolean) => { setHold(v === true); });
  // Only known PoE sites: the panel can never make the app open an arbitrary URL.
  ipcMain.on('open-external', (_e, url: string) => { if (externalAllowed(url)) void shell.openExternal(url); });
  ipcMain.handle('ai-chat', async (_e, message: string) => chatSend(message));
  ipcMain.on('ai-chat-new', () => chatNew());
  ipcMain.on('ai-cancel', () => { stopWait?.(); cancelAll(); });
  // Standalone test: every scanner reads a saved screenshot of the game, its marks drawn over it (1 image pixel = 1 DIP).
  ipcMain.handle('scan-image', async (_e, file: string) => {
    if (!STANDALONE) return;
    const image = `data:image/jpeg;base64,${nativeImage.createFromPath(file).toJPEG(85).toString('base64')}`;
    for (const s of scanners) {
      const value = await s.read(await reader().ocrFile(file, s.ocrScale));
      send('marks', { id: s.id, marks: value === undefined ? [] : s.marks(value), image });
    }
    const shot = nativeImage.createFromPath(file), { width, height } = shot.getSize();
    const rates = height === STASH_HEIGHT ? await exchange.refresh(await exchangeLeague()) : undefined;
    if (rates) send('marks', { id: 'stash', marks: stashMarks(await readStacks({ data: shot.toBitmap(), width, height, channels: 4 }), rates, { left: 0, top: 0, k: 1 }), image });
  });
}

let icons: Record<string, string> | undefined;
function loadIcons() {
  if (!icons) { try { icons = JSON.parse(readFileSync(join(DIST, 'renderer', 'icons', 'icons.json'), 'utf8')); } catch { icons = {}; } }
  return icons;
}

/** Links the panel opens in the browser: the sites it links to, and the ones the coach reads and cites. */
function externalAllowed(url: string): boolean {
  if (/^https:\/\/(www\.)?(pathofexile\.com\/trade2\/|craftofexile\.com\/|poe2db\.tw\/|poe\.ninja\/|github\.com\/adrien2431\/omenry)/.test(url)) return true;
  try { const u = new URL(url); return u.protocol === 'https:' && COACH_SITES.includes(u.hostname); } catch { return false; }
}

/** The AI answers in the panel language. */
const aiLangNote = (fr: string) => (getLang() === 'fr' ? `\n\n${fr}` : '');
const aiOpts = () => ({ claudePath: config.claudePath || undefined, model: config.aiModel, workDir: join(USER, 'ai') });

let recipes = '';
/** The planner's answer for the coach: the move the panel shows, what the item is worth and spends, the alternatives. */
function aiDecision(p: PlanView, white: boolean): AiContext['decision'] {
  const r = p.route, top = p.ranked[0], n = p.status.length;
  const stopNet = r ? r.rate * r.now : 0;
  return {
    next: p.done && !r ? 'Done: the item meets the target' : r?.stop ? 'Stop: keep the item as it is (sell or use it)' : p.restart ? 'Start over on a fresh base' : top?.label ?? 'No move helps',
    nextCost: r?.stop || (p.done && !r) ? 0 : top?.cost,
    ifItWorks: p.path.map((s) => s.action),
    requirements: p.status,
    stop: r?.stop ?? p.done,
    worth: r && {
      market: r.market, unit: r.market ? 'ex (now: the item\'s own price check; the rest: trade prices of comparable items, scaled to it)' : `${r.unit} (goal points, ${r.rate.toFixed(3)} ex each)`,
      now: r.now, whenDone: r.final, spendUntilDone: r.spend, aboveBudget: r.spend > r.budget * 1.0001 || undefined,
      // From white only: on a crafted item the route keeps its lower tiers, which a fresh base would not aim at.
      ...(white ? { freshBaseNet: r.fresh.net, freshBaseNotWorthCrafting: r.fresh.stop } : {}),
      buyFinished: r.buy, buyFinishedIsGuess: r.estimated?.[n],
    },
    alternatives: p.ranked.slice(r?.stop ? 0 : 1, 7).map((x) => ({
      move: x.label, cost: x.cost, worthWhenDone: x.final, spendUntilDone: x.spend, netVsStopping: x.net !== undefined ? x.net - stopNet : undefined,
      expectedCost: r ? undefined : x.expected, pBetter: x.pGain, pWorse: x.pLoss,
    })),
    notes: p.errors,
  };
}

/** What the coach gets with an item: the item as the panel reads it, its grade, and the planner's decision (the one-click
 *  advice only when there is no plan: it can disagree with the plan, and the plan is the answer). */
function coachContext(a: Analysis): AiContext {
  return {
    item: a.item, grade: a.grade && { tier: a.grade.tier, verdict: a.grade.verdict, reasons: a.grade.reasons }, dps: a.dps,
    ...(a.plan && isFinite(a.plan.expected)
      ? { decision: aiDecision(a.plan, a.item?.rarity === 'normal') }
      : { advice: a.advice && { ...a.advice, options: a.advice.options.slice(0, 8) }, plan: a.plan }),
    currencies: config.allowed, budgetEx: config.budgetUnit === 'div' ? config.budget * (prices.divineInEx || 500) : config.budget,
    divineInEx: prices.divineInEx || undefined,
  };
}

// ---------------- AI coach: a chat session about the copied item ----------------
/** The coach's conversation: one claude session, resumed at each message. The copied item is attached to the next
 *  message whenever it changed. */
const chat = {
  id: undefined as string | undefined, msgs: [] as ChatMsg[], itemText: '', ctx: '', busy: false, gen: 0,
  /** The item the conversation is about (the one sent with the messages): its tools work on it, not on a copy made
   *  in game while the coach answers. */
  subject: undefined as { text: string; a: Analysis } | undefined,
};
let bridge: Bridge | undefined;
/** Stops a turn still waiting for the plan (Stop, New chat). */
let stopWait: (() => void) | undefined;

function coachItem() {
  const s = chat.subject;
  if (!s?.a.ok || !s.a.item) throw new Error('No item attached: the player has to copy one in game (Ctrl+Alt+C).');
  return { text: s.text, a: s.a, item: s.a.item };
}
function coachTarget(args: Record<string, unknown>): TargetSpec {
  const t0 = args as unknown as TargetArgs;
  if (!Array.isArray(t0.mods) || !t0.mods.length) throw new Error('Give at least one modifier (words from a mod_tiers label).');
  return {
    name: String(t0.name ?? 'Coach target').slice(0, 60), pool: coachItem().item.pool, need: t0.need ? Number(t0.need) : undefined,
    // T1-T2 unless said (the tool's description promises it).
    mods: t0.mods.map((m) => ({ match: String(m.match), maxTier: Number(m.maxTier) || 2 })),
  };
}
async function resolved(spec: TargetSpec) {
  const r = await rpc<{ target?: { requirements: unknown[] }; errors: string[] }>({ type: 'resolveTarget', spec });
  if (!r.target?.requirements.length) throw new Error(r.errors.join(' ') || 'The target matches no modifier of this item.');
  return r.errors;
}

/** One coach tool call (mcp.ts forwards them here). */
async function coachTool(name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case 'price_item': {
      const { text } = coachItem();
      const f = await trade().defaultFilters(parseItemText(text));
      return priceText(await priceCheck(f, false, takeSearch, text));
    }
    case 'trade_search': {
      const a = args as { itemClass?: string; base?: string; stats?: { text: string; max?: number }[]; count?: number; rarity?: SearchSpec['rarity']; corrupted?: boolean; itemLevel?: number };
      // Another base named without its class: the base alone (the attached item's class would find nothing).
      const itemClass = a.itemClass || (a.base ? '' : chat.subject?.a.item?.itemClass ?? '');
      const client = trade();
      const index = statIndexOf(await client.loadData());
      const stats: SearchSpec['stats'] = [], unmatched: string[] = [];
      for (const st of a.stats ?? []) {
        const m = matchStat(index, String(st.text), 'explicit', itemClass) ?? matchStat(index, String(st.text), 'implicit', itemClass);
        if (!m?.ids.length) { unmatched.push(String(st.text)); continue; }
        // "reduced" wording matches the "increased" stat with a negative value: at most that much.
        if (m.value < 0) { stats.push({ id: m.ids[0], max: m.value }); continue; }
        const min = Math.floor(m.value * 100) / 100;
        stats.push({ id: m.ids[0], min: min || undefined, max: typeof st.max === 'number' ? st.max : undefined });
      }
      if (!stats.length && unmatched.length) throw new Error(`No trade stat matches: ${unmatched.join('; ')}. Write the lines as the game does, e.g. "+100 to maximum Life".`);
      const category = itemClass ? tradeCategory(itemClass)?.id : undefined;
      const r = await client.searchPrice(searchQuery({ category, base: a.base || undefined, stats, count: a.count, rarity: a.rarity, corrupted: a.corrupted, ilvl: a.itemLevel }),
        { prices, league: config.league || undefined, status: 'securable', beforeSearch: takeSearch, maxWaitMs: 30_000 });
      return `${unmatched.length ? `Not matched, left out: ${unmatched.join('; ')}\n` : ''}${priceText(r)}`;
    }
    case 'mod_tiers': {
      const { text } = coachItem();
      return laddersText(await rpc<LadderText[]>({ type: 'ladders', text }), typeof args.filter === 'string' ? args.filter : undefined);
    }
    case 'plan_craft': {
      const { text } = coachItem();
      const spec = coachTarget(args);
      const errors = await resolved(spec);
      const a = await rpc<Analysis>({ type: 'analyze', text, config: { ...config, basePrices, target: spec }, withPlan: true, whatIf: true });
      const p = a.plan;
      if (!p) throw new Error('No plan.');
      if (p.done) return `This item already meets "${spec.name}".`;
      if (!isFinite(p.expected)) return `Not reachable: ${p.errors.join(' ')}`;
      return [
        `Target "${spec.name}": ${p.status.map((x) => `${x.label} (${x.status})`).join(', ')}${errors.length ? `. Notes: ${errors.join(' ')}` : ''}`,
        `Expected cost from this item: ${p.expected.toFixed(1)} ex${p.sim ? `; typical ${p.sim.p50.toFixed(1)} ex, unlucky ${isFinite(p.sim.p90) ? `${p.sim.p90.toFixed(1)} ex` : 'never finishes in 1 of 10'}; ${Math.round(p.sim.pWithinBudget * 100)}% within the budget of ${Math.round(p.sim.budget)} ex` : ''}.`,
        `From a fresh base: ${(p.basePrice ?? 0) + p.fromScratch < 1e9 ? `${((p.basePrice ?? 0) + p.fromScratch).toFixed(1)} ex` : 'not reachable'}.`,
        `Next move: ${p.restart ? 'start over on a fresh base' : p.ranked[0]?.label ?? 'none'}${p.ranked[0] ? ` (${p.ranked[0].cost.toFixed(1)} ex per use)` : ''}.`,
        p.path.length > 1 ? `If it works: ${p.path.slice(1, 6).map((x) => x.action).join(' -> ')}.` : '',
        p.truncated ? 'Large plan: the cost is an estimate.' : '',
        ...p.errors,
      ].filter(Boolean).join('\n');
    }
    case 'set_target': {
      const spec = coachTarget(args);
      const errors = await resolved(spec);
      config.target = spec;
      saveConfig(); send('config', config); reanalyze();
      return `Target "${spec.name}" set in the overlay: the panel now plans toward it.${errors.length ? ` Notes: ${errors.join(' ')}` : ''}`;
    }
  }
  throw new Error(`Unknown tool ${name}.`);
}

async function chatSend(message: string): Promise<ChatMsg[]> {
  if (chat.busy) throw new Error('The coach is still answering.');
  chat.busy = true;
  // A New chat meanwhile: this answer belongs to the old one and is dropped.
  const gen = chat.gen;
  try {
    if (!recipes) { try { recipes = readFileSync(join(DIST, 'recipes.md'), 'utf8'); } catch { recipes = '(none)'; } }
    // The coach answers with the plan the panel shows: wait for it while it is made (market searches included), the
    // latest copy's if another one comes meanwhile. Stop and New chat end the wait.
    let stopped = false;
    const stop = new Promise<void>((r) => { stopWait = () => { stopped = true; r(); }; });
    for (let p: Promise<void> | undefined; (p = planning ?? settling) && !stopped;) {
      send('ai-status', 'waiting for the plan');
      await Promise.race([p, stop]);
    }
    stopWait = undefined;
    if (stopped || gen !== chat.gen) return chat.msgs;
    const a = lastAnalysis;
    const item = currentText && a?.ok && a.item ? currentText : undefined;
    if (item) chat.subject = { text: item, a: a! };
    // The item goes with the message when it changed; the planner's answer alone when only it changed (a setting).
    const ctx = item ? JSON.stringify(coachContext(a!), null, 1) : '';
    const attach = !!item && item !== chat.itemText;
    const update = !attach && !!item && ctx !== chat.ctx;
    const q = message.trim() || 'What should I do next with this item, and why?';
    const prompt = attach ? `${q}\n\nATTACHED ITEM (as copied in game):\n${item}\n\nENGINE:\n${ctx}`
      : update ? `${q}\n\nENGINE (updated for the same item: a setting changed or the plan was made again; this replaces the previous one):\n${ctx}` : q;
    chat.msgs.push({ role: 'user', text: q, item: attach ? a!.item!.name || a!.item!.base : undefined });
    send('ai-chat', chat.msgs);
    bridge ??= await startBridge(coachTool);
    const workDir = join(USER, 'ai');
    const id = chat.id ?? randomUUID();
    try {
      const text = await ask(prompt + aiLangNote('Answer in French. Keep item, modifier and currency names in English, as the game shows them.'), coachSystem(recipes, dataPatch), aiOpts(),
        { onDelta: (d) => send('ai-delta', d), onStatus: (st) => send('ai-status', st) },
        {
          session: { id, resume: !!chat.id }, tools: ['WebSearch', 'WebFetch'],
          allowed: ['WebSearch', ...COACH_SITES.map((d) => `WebFetch(domain:${d})`), 'mcp__omenry'],
          mcpConfig: mcpConfigFile(workDir, bridge, mcpScript(DIST)),
        });
      if (gen !== chat.gen) return chat.msgs;
      chat.id = id;
      if (attach || update) { chat.itemText = item!; chat.ctx = ctx; }
      chat.msgs.push({ role: 'assistant', text });
    } catch (e) {
      if (gen !== chat.gen) return chat.msgs;
      // The item was not seen: it is attached again with the next message.
      chat.msgs.push({ role: 'assistant', text: (e as Error).message, error: true });
    }
  } finally { chat.busy = false; }
  send('ai-chat', chat.msgs);
  return chat.msgs;
}

function chatNew() {
  if (chat.busy) { stopWait?.(); cancelAll(); }
  chat.gen++;
  chat.id = undefined; chat.msgs = []; chat.itemText = ''; chat.ctx = ''; chat.subject = undefined;
  send('ai-chat', chat.msgs);
}

// ---------------- start ----------------
app.whenReady().then(async () => {
  loadConfig();
  cleanAiDir(join(USER, 'ai'));
  startEngine('quick');
  startEngine('plan');
  dataPatch = ((await rpcAll({ type: 'init', dataPath: GAME_DATA })) as { patch?: string } | undefined)?.patch;
  ipc();
  createWindow();
  if (!STANDALONE) createTray();
  startUpdates();
  watchCopyKey();
  trackMouse();
  watchStash();
  void refreshExchange();
  setInterval(() => void refreshExchange(), 60_000);
  void refreshPrices();
  setInterval(() => void refreshPrices(), 30 * 60_000);
});
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { quitting = true; globalShortcut.unregisterAll(); uIOhook.stop(); cancelAll(); screenWatch.update(false); screenReader?.stop(); });
