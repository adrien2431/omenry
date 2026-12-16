// Omenry - Electron main process.
// In game: a transparent click-through overlay attached to the "Path of Exile 2" window (electron-overlay-window,
// the same model as Exiled Exchange 2). It reacts when YOU copy an item with Ctrl+Alt+C: a passive key listener sees
// the key press and we read the clipboard once for it (GGG: one read per manual key press). We never send keys or
// clicks to the game, never read its memory or files. The one exception to "never its screen": while the game has focus,
// a small capture a few times a second looks for the panels the game cannot copy (the Runeshape Combinations of a
// Runic Remnant, the Well of Souls) and reads them (screen-watch.ts, scanners/). Settings turn it off.
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, screen, shell, Tray } from 'electron';
import { Worker } from 'node:worker_threads';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OverlayController, OVERLAY_WINDOW_OPTS } from 'electron-overlay-window';
import { fetchNinjaPrices, emptyPrices, isItemText, parseCurrencyStack, parseItemText, GOALS, type PriceTable, type TargetSpec } from '@omenry/engine';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { TradeClient } from './trade.ts';
import { startUpdater, type Updater } from './updater.ts';
import { ScreenReader } from './screen.ts';
import { ScreenWatcher, type Scanner } from './screen-watch.ts';
import { remnantScanner } from './scanners/remnant.ts';
import { wellScanner } from './scanners/well.ts';
import { getLang, pickLang, setLang, t } from '../shared/i18n.ts';
import type { PriceCheckFilters } from '../shared/trade-types.ts';
import { baseKey } from '../shared/basekey.ts';
import { DEFAULT_CONFIG, type Analysis, type AltView, type Config, type AiContext, type UpdateStatus } from '../shared/types.ts';
import { ask, cancelAll, cleanAiDir, GOAL_SYSTEM, goalPrompt, parseJsonAnswer, strategySystem, strategyPrompt, type LadderBrief } from './ai.ts';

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
let worker: Worker;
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

// ---------------- engine worker ----------------
let rpcId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
function rpc<T = any>(msg: Record<string, unknown>): Promise<T> {
  const id = ++rpcId;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ ...msg, id }); });
}
const GAME_DATA = join(DIST, 'game-data.json');
let workerRestarts = 0;
function startWorker() {
  const w = new Worker(join(DIST, 'worker.js'));
  worker = w;
  w.on('message', (m: { id: number; result?: unknown; error?: string }) => {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    // The worker sends the stack: the log keeps it, the panel shows its first line.
    if (m.error) { log('worker', m.error); p.reject(new Error(m.error.split('\n')[0].replace(/^\w*Error: /, ''))); } else p.resolve(m.result);
  });
  w.on('error', (e) => log('worker error', e.stack ?? e));
  // A crashed engine (out of memory on a huge plan...) fails what was waiting on it, then comes back, a few times.
  w.on('exit', (code) => {
    if (quitting || worker !== w) return;
    log('worker exit', code);
    for (const p of pending.values()) p.reject(new Error('The engine stopped.'));
    pending.clear();
    if (++workerRestarts > 3) { send('toast', t('The engine stopped. Restart Omenry.')); return; }
    send('toast', t('The engine stopped and was restarted. Copy the item again.'));
    startWorker();
    rpc({ type: 'init', dataPath: GAME_DATA }).then(() => rpc({ type: 'prices', table: prices })).catch((e) => log('worker restart', String(e)));
  });
}

// ---------------- prices ----------------
async function refreshPrices(force = false) {
  try {
    // Same league as the trade site (poe.ninja's "indexed" flag can still point at the previous league).
    // A league set by hand that has ended falls back to the current one (see TradeClient.league).
    const league = await trade().league(config.league || undefined).catch(() => config.league || undefined);
    if (!force && existsSync(PRICES_FILE)) {
      const cached = JSON.parse(readFileSync(PRICES_FILE, 'utf8')) as PriceTable;
      if (cached.updated !== prices.updated || cached.league !== prices.league) {
        prices = cached;
        await rpc({ type: 'prices', table: prices });
        // The panel may have asked for the state, or an item been copied, before the cache was read.
        send('prices', priceInfo());
        reanalyze();
      }
      if (Date.now() - Date.parse(cached.updated) < 30 * 60_000 && (!league || cached.league === league)) return;
    }
    const t = await fetchNinjaPrices(league);
    if (Object.keys(t.ex).length > 5) {
      prices = t;
      writeFileSync(PRICES_FILE, JSON.stringify(t));
      await rpc({ type: 'prices', table: prices });
      send('prices', priceInfo());
      reanalyze();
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
async function priceCheck(filters: PriceCheckFilters, fresh = false) {
  if (!currentText) throw new Error('Copy an item first.');
  const text = currentText, parsed = parseItemText(text);
  const r = await trade().priceCheck(parsed, filters, { prices, league: config.league || undefined, fresh });
  const ex = r.verdict?.listAt?.ex ?? r.estimate?.median;
  if (parsed.rarity === 'Normal' && ex && ex > 0) {
    const k = baseKey(parsed), old = basePrices[k];
    basePrices[k] = ex;
    // The plan of this base was priced without it: plan again with what a fresh one costs.
    if (!old || Math.abs(old - ex) > 0.2 * ex) { if (text === currentText) reanalyze(); }
  }
  return r;
}

// ---------------- analysis ----------------
function send(channel: string, payload: unknown) { win?.webContents.send(channel, payload); }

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
    let full: Analysis;
    try { full = await rpc<Analysis>({ type: 'analyze', text, config: { ...config, basePrices }, withPlan: true }); } catch (err) {
      // The quick analysis stays, without the "planning" spinner.
      if (seq === analyzeSeq) { send('analysis', quick); send('toast', t('Planning failed: {e}', { e: (err as Error).message })); }
      return;
    }
    if (seq !== analyzeSeq) return;
    lastAnalysis = full;
    send('analysis', full);
    if (!full.plan?.auto) await alternatives(text, full, seq);
  }
}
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
function reanalyze() {
  if (currentText) void analyze(currentText).catch((err) => send('toast', String(err.message ?? err)));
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
    try { r = await rpc({ type: 'alternative', text, config, index: i }); }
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
const COPY_POLL_MS = 40, COPY_WAIT_MS = 600;
let copyGen = 0;
/** The item text taken off the clipboard by the latest copy, to put back if no copy comes. */
let clearedItem: string | undefined;
/** The last item text a copy showed. */
let shownCopy = '';
function beginCopy(): number {
  const t = clipboard.readText();
  if (isItemText(t)) { clipboard.writeText(''); clearedItem = t; }
  return ++copyGen;
}
function showCopy(t: string, waited: number) {
  const name = t.replace(/\r/g, '').split('\n').slice(0, 4).find((l, i) => i > 0 && !/^(Item Class|Rarity):/.test(l));
  log('copy', name, `${waited} ms`);
  shownCopy = t;
  void analyze(t, true).catch((err) => send('toast', String(err.message ?? err)));
}
function readItemFromClipboard(gen: number) {
  const t0 = Date.now();
  const poll = () => {
    if (gen !== copyGen) return; // a newer copy took over
    const t = clipboard.readText();
    const waited = Date.now() - t0;
    if (isItemText(t)) { clearedItem = undefined; showCopy(t, waited); return; }
    if (waited < COPY_WAIT_MS) { setTimeout(poll, COPY_POLL_MS); return; }
    const back = clearedItem;
    clearedItem = undefined;
    if (!back || t !== '') { log('copy', `nothing copied after ${waited} ms`); return; }
    clipboard.writeText(back);
    // Not the item shown last: the game wrote it before the key reached us (the main thread was busy a moment) and it
    // was cleared by mistake. It is this copy.
    if (back !== shownCopy) showCopy(back, waited);
    else log('copy', `nothing copied after ${waited} ms`);
  };
  poll();
}
let injecting = false; // our own Ctrl+Alt+C (custom copy key) is on its way: the listener ignores it
function watchCopyKey() {
  // Ctrl is tracked from its own key events: the hook's ctrlKey flag can miss it.
  const CTRL = new Set<number>([UiohookKey.Ctrl, UiohookKey.CtrlRight]);
  let ctrl = false, cDown = false, cAt = 0, pending: number | undefined;
  // What is on the clipboard at launch is an old copy: never shown as one the game was faster to write.
  shownCopy = clipboard.readText();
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
    if (gen !== undefined && !injecting) readItemFromClipboard(gen);
  });
  uIOhook.start();
}

// A custom copy key (Settings), like Exiled Exchange 2: each press sends the game's own Ctrl+Alt+C once, then the
// copy is read from the clipboard. With the default Ctrl+Alt+C nothing is ever sent: the game copies by itself.
const MODS: Record<string, number> = { Ctrl: UiohookKey.Ctrl, Alt: UiohookKey.Alt };
function normKey(k: string) { return k.replace(/\s+/g, '').replace(/CommandOrControl|CmdOrCtrl|Control/gi, 'Ctrl'); }
function isNativeCopyKey(k: string) { return /^ctrl\+(alt\+)?c$|^alt\+ctrl\+c$/i.test(normKey(k)); }
function copyFromGame(held: string[]) {
  if (!gameActive || interactive || injecting) return;
  injecting = true;
  const gen = beginCopy();
  // Press only the modifiers the user is not already holding for their own key.
  const press = ['Ctrl', 'Alt'].filter((m) => !held.includes(m)).map((m) => MODS[m]);
  for (const k of press) uIOhook.keyToggle(k, 'down');
  uIOhook.keyTap(UiohookKey.C);
  for (const k of press.reverse()) uIOhook.keyToggle(k, 'up');
  setTimeout(() => { injecting = false; readItemFromClipboard(gen); }, 150);
}

// ---------------- screen scanners ----------------
// While the game has focus, the watcher looks for the panels the game cannot copy and writes over them (screen-watch.ts);
// each scanner knows one panel (scanners/).
let screenReader: ScreenReader | undefined;
const reader = () => (screenReader ??= new ScreenReader(log));
const scanners: Scanner<any>[] = [
  remnantScanner(() => ({ on: config.remnantWatch, minEx: config.remnantMinEx, byRunes: config.remnantPick !== 'price', showRunes: config.remnantRunes, prices, overrides: config.priceOverrides })),
  // Judged on the last copied item when it is the one in the Well (engine well.ts).
  wellScanner({ on: () => config.wellWatch, rate: (panel) => rpc({ type: 'well', panel, text: currentText, config }) }),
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
async function unseen<T>(fn: () => Promise<T>): Promise<T> {
  if (!win) return fn();
  win.setContentProtection(true);
  try { await new Promise((r) => setTimeout(r, UNSEEN_MS)); return await fn(); } finally { win?.setContentProtection(false); }
}
/** Watches while the game has focus; forgets every panel once the game window is gone. */
function watchScreen() {
  if (!attached) screenWatch.forgetAll();
  screenWatch.update(!STANDALONE && attached && gameActive);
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
  if (!config.copyKey || isNativeCopyKey(config.copyKey)) return;
  const copy = normKey(config.copyKey);
  const held = copy.split('+').slice(0, -1).map((m) => (/^ctrl$/i.test(m) ? 'Ctrl' : /^alt$/i.test(m) ? 'Alt' : m));
  if (!globalShortcut.register(copy, () => copyFromGame(held))) send('toast', t('The key {k} is taken by another app. Change it in Settings.', { k: config.copyKey }));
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
  OverlayController.events.on('blur', () => { gameActive = false; if (!interactive) globalShortcut.unregisterAll(); watchScreen(); });
  OverlayController.events.on('detach', () => { gameActive = false; attached = false; send('attached', false); watchScreen(); });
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
    config, analysis: lastAnalysis, mode: STANDALONE ? 'standalone' : 'overlay', goals: GOALS.map((g) => ({ id: g.id, label: g.label, unit: g.unit, description: g.description })),
    prices: priceInfo(),
    interactive, attached, icons: loadIcons(), update: updater?.status(), dataPatch,
  }));
  ipcMain.handle('update-check', async () => { const s = await updater?.check(); if (s) announce(s); return s; });
  ipcMain.on('update-install', () => updater?.install());
  ipcMain.handle('catalog', () => rpc({ type: 'catalog' }));
  ipcMain.handle('set-config', async (_e, patch: Partial<Config>) => {
    const leagueChanged = patch.league !== undefined && patch.league !== config.league;
    const keyChanged = (['overlayKey', 'copyKey'] as const).some((k) => patch[k] !== undefined && patch[k] !== config[k]);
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
  ipcMain.on('open-external', (_e, url: string) => { if (/^https:\/\/(www\.)?(pathofexile\.com\/trade2\/|craftofexile\.com\/|poe2db\.tw\/|poe\.ninja\/|github\.com\/adrien2431\/omenry)/.test(url)) void shell.openExternal(url); });
  ipcMain.handle('ai-goal', async (_e, wish: string) => aiGoal(wish));
  ipcMain.handle('ai-explain', async (_e, question: string) => aiExplain(question));
  ipcMain.on('ai-cancel', () => cancelAll());
  // Standalone test: every scanner reads a saved screenshot of the game, its marks drawn over it (1 image pixel = 1 DIP).
  ipcMain.handle('scan-image', async (_e, file: string) => {
    if (!STANDALONE) return;
    const image = `data:image/jpeg;base64,${nativeImage.createFromPath(file).toJPEG(85).toString('base64')}`;
    for (const s of scanners) {
      const value = await s.read(await reader().ocrFile(file, s.ocrScale));
      send('marks', { id: s.id, marks: value === undefined ? [] : s.marks(value), image });
    }
  });
}

let icons: Record<string, string> | undefined;
function loadIcons() {
  if (!icons) { try { icons = JSON.parse(readFileSync(join(DIST, 'renderer', 'icons', 'icons.json'), 'utf8')); } catch { icons = {}; } }
  return icons;
}

/** The AI answers in the panel language. */
const aiLangNote = (fr: string) => (getLang() === 'fr' ? `\n\n${fr}` : '');
const aiOpts = () => ({ claudePath: config.claudePath || undefined, model: config.aiModel, workDir: join(USER, 'ai') });

async function aiGoal(wish: string): Promise<{ note: string; kind: string; errors?: string[] }> {
  // A copied currency stack is not an item: nothing to build a goal on.
  if (!currentText || !lastAnalysis?.item) throw new Error('Copy an item first (Ctrl+Alt+C on it in game).');
  // The answer takes seconds: it applies to this item, not to one copied meanwhile.
  const forText = currentText, pool = lastAnalysis?.item?.pool;
  const ladders = await rpc<LadderBrief[]>({ type: 'ladders', text: forText });
  const it = lastAnalysis?.item;
  const item = it && { class: it.itemClass, base: it.base, itemLevel: it.ilvl, rarity: it.rarity, mods: it.mods.map((m) => `${m.side}: ${m.label}${m.tier ? ` (T${m.tier})` : ''}`) };
  send('ai-status', t('Thinking…'));
  const text = await ask(goalPrompt(wish, item, ladders) + aiLangNote('Write "note" and the goal label in French. Keep "match" words in English, as in the ladder labels.'), GOAL_SYSTEM, aiOpts(), { onStatus: (s) => send('ai-status', s) });
  if (currentText !== forText) throw new Error('Another item was copied meanwhile. Ask again.');
  const j = parseJsonAnswer(text);
  if (j.mode === 'improve') {
    if (j.preset && GOALS.some((g) => g.id === j.preset)) { config.goalId = j.preset; config.target = undefined; }
    else {
      const known = new Set(ladders.flatMap((l) => l.stats));
      const weights = Object.fromEntries(Object.entries(j.goal?.weights ?? {}).filter(([k, v]) => known.has(k) && typeof v === 'number')) as Record<string, number>;
      if (!Object.keys(weights).length) throw new Error('The AI goal used no known stat. Try rephrasing.');
      // Made from this item's mod ladders: it applies to items of the same kind only (customGoalFits).
      config.customGoal = { id: 'custom', label: String(j.goal.label ?? 'My goal').slice(0, 40), kind: 'weights', unit: String(j.goal.unit ?? 'pts').slice(0, 8), weights, description: wish, pool };
      config.goalId = 'custom';
      config.target = undefined;
    }
    saveConfig(); send('config', config); reanalyze();
    return { note: String(j.note ?? ''), kind: 'improve' };
  }
  if (j.mode === 'target') {
    const spec: TargetSpec = { name: String(j.target?.name ?? wish).slice(0, 60), pool, mods: (j.target?.mods ?? []).map((m: any) => ({ match: String(m.match), maxTier: Number(m.maxTier) || undefined })), need: j.target?.need };
    const r = await rpc<{ target?: unknown; errors: string[] }>({ type: 'resolveTarget', spec });
    if (!r.target) throw new Error(r.errors.join(' '));
    config.target = spec;
    saveConfig(); send('config', config); reanalyze();
    return { note: String(j.note ?? ''), kind: 'target', errors: r.errors };
  }
  throw new Error('Unexpected AI answer.');
}

let recipes = '';
async function aiExplain(question: string): Promise<string> {
  if (!lastAnalysis?.ok || !lastAnalysis.item) throw new Error('Copy an item first (Ctrl+Alt+C on it in game).');
  if (!recipes) { try { recipes = readFileSync(join(DIST, 'recipes.md'), 'utf8'); } catch { recipes = '(none)'; } }
  const a = lastAnalysis;
  const ctx: AiContext = {
    item: a.item, goal: a.goal, score: a.score,
    advice: a.advice && { ...a.advice, options: a.advice.options.slice(0, 10) },
    plan: a.plan, currencies: config.allowed,
  };
  return ask(strategyPrompt(question, ctx) + aiLangNote('Answer in French. Keep item, modifier and currency names in English, as the game shows them.'), strategySystem(recipes), aiOpts(), {
    onDelta: (t) => send('ai-delta', t), onStatus: (s) => send('ai-status', s),
  });
}

// ---------------- start ----------------
app.whenReady().then(async () => {
  loadConfig();
  cleanAiDir(join(USER, 'ai'));
  startWorker();
  dataPatch = ((await rpc({ type: 'init', dataPath: GAME_DATA })) as { patch?: string } | undefined)?.patch;
  ipc();
  createWindow();
  if (!STANDALONE) createTray();
  startUpdates();
  watchCopyKey();
  trackMouse();
  void refreshPrices();
  setInterval(() => void refreshPrices(), 30 * 60_000);
});
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { quitting = true; globalShortcut.unregisterAll(); uIOhook.stop(); cancelAll(); screenWatch.update(false); screenReader?.stop(); });
