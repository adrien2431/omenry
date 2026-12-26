// The panel: the copied item at a glance (tier, price, DPS), then two columns: what to click next (craft) and what it
// sells for (price check). Odds, the target planner, the AI coach and settings sit under the craft column.
import type { Analysis, CatalogView, ChatMsg, Config, CurrencyView, Mark, MarkLayer, OptionView, PlanView, SpendView, TradeItemView, UpdateStatus } from '../shared/types.ts';
import type { ExchangeResult, PriceCheckFilters, PriceCheckResult, StatFilter, RangeToggle } from '../shared/trade-types.ts';
import { getLang, LANGS, pickLang, setLang, t, tr } from '../shared/i18n.ts';
import { formatEx } from '../shared/format.ts';

interface Api {
  getState(): Promise<{ config: Config; analysis?: Analysis; mode: 'overlay' | 'standalone'; prices: PriceInfo; chat?: ChatMsg[]; interactive: boolean; attached?: boolean; icons: Record<string, string>; update?: UpdateStatus; dataPatch?: string }>;
  catalog(): Promise<CatalogView>;
  setConfig(p: Partial<Config>): Promise<Config>;
  analyzeText(t: string): Promise<void>;
  spend(): Promise<SpendView | null>;
  refreshPrices(): Promise<void>;
  priceFilters(): Promise<PriceCheckFilters | null>;
  priceCheck(f: PriceCheckFilters, fresh?: boolean): Promise<PriceCheckResult>;
  exchangeCheck(fresh?: boolean): Promise<ExchangeResult>;
  ladders(): Promise<LadderInfo[]>;
  findAlternatives(): Promise<void>;
  aiChat(message: string): Promise<ChatMsg[]>;
  aiChatNew(): void;
  aiCancel(): void;
  focusGame(): void;
  panelRect(r: { x: number; y: number; width: number; height: number } | null): void;
  panelHold(v: boolean): void;
  openExternal(url: string): void;
  checkUpdate(): Promise<UpdateStatus | undefined>;
  installUpdate(): void;
  scanImage(file: string): Promise<void>;
  onAnalysis(cb: (a: Analysis & { planPending?: boolean }) => void): void;
  onConfig(cb: (c: Config) => void): void;
  onToast(cb: (t: string) => void): void;
  onPanel(cb: (p: { visible: boolean }) => void): void;
  onInteractive(cb: (v: boolean) => void): void;
  onAttached(cb: (v: boolean) => void): void;
  onPrices(cb: (p: PriceInfo) => void): void;
  onAiDelta(cb: (t: string) => void): void;
  onAiStatus(cb: (s: string) => void): void;
  onAiChat(cb: (msgs: ChatMsg[]) => void): void;
  onUpdate(cb: (s: UpdateStatus) => void): void;
  onDismiss(cb: (why: 'escape' | 'click') => void): void;
  onMarks(cb: (layer: MarkLayer) => void): void;
}
interface PriceInfo { league: string; updated: string; divineInEx: number; count: number }
interface LadderInfo { key: string; side: string; label: string; tiers: number; tierList: TierInfo[]; desecrated: boolean; bloodforged?: string[]; example: string }
/** One tier of a modifier on this item class: required item level and the low end of its roll. */
interface TierInfo { tier: number; level: number; min: string }
/** A modifier of the target being edited. maxTier: accept T1 to this tier. */
/** `ids`: the exact modifiers of a requirement made by the best route (a merged "any resistance" one has no single
 *  ladder): kept as they are until the row's tier is changed. `tiers`: their tier text, e.g. "T1-T3". */
interface DraftMod { key?: string; match: string; side: string; maxTier: number; tierList: TierInfo[]; ids?: string[]; tiers?: string }

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Tab = 'options' | 'target' | 'ai' | 'settings';
const S = {
  mode: 'overlay' as 'overlay' | 'standalone',
  cfg: undefined as unknown as Config,
  a: undefined as (Analysis & { planPending?: boolean }) | undefined,
  /** The item shown before a copied currency stack: its draft, price check and coach answer wait for it. */
  itemA: undefined as (Analysis & { planPending?: boolean }) | undefined,
  prices: undefined as PriceInfo | undefined,
  interactive: false,
  attached: false,
  tab: 'options' as Tab,
  ladders: [] as LadderInfo[],
  ladderFilter: '',
  draft: [] as DraftMod[],
  /** "Any N of these" (undefined: all of them). */
  draftNeed: undefined as number | undefined,
  /** Saved target the draft was last loaded from, and the draft as loaded (to tell unsaved edits). */
  draftOf: '',
  draftBase: '',
  spend: undefined as SpendView | undefined,
  spending: false,
  /** The coach chat: messages, the answer being written, what it is doing, the message being typed. */
  ai: { msgs: [] as ChatMsg[], live: '', status: '', busy: false, draft: '' },
  /** Target picker: side shown (all, prefix, suffix) and order (A-Z or most likely first). */
  pick: { side: '' as '' | 'prefix' | 'suffix', sort: 'az' as 'az' | 'odds', all: false },
  /** Target tab: the optional prices section is open. */
  tPrices: false,
  allMoves: false,
  price: { filters: undefined as PriceCheckFilters | undefined, result: undefined as PriceCheckResult | undefined, busy: false, error: '', dirty: false, listings: false, more: false },
  /** Live exchange offers for a copied currency stack. */
  exch: { result: undefined as ExchangeResult | undefined, busy: false, error: '' },
  icons: {} as Record<string, string>,
  dataPatch: undefined as string | undefined,
  catalog: undefined as CatalogView | undefined,
  picker: { open: false, filter: '' },
  update: undefined as UpdateStatus | undefined,
};

// ---------- tiny DOM helper ----------
type Child = Node | string | number | null | undefined | false;
type Kids = Child | Kids[];
function h(tag: string, attrs: Record<string, any> = {}, ...kids: Kids[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of ((kids as unknown[]).flat(Infinity) as Child[])) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const fill = (el: HTMLElement, ...kids: Kids[]) => { el.replaceChildren(); for (const c of ((kids as unknown[]).flat(Infinity) as Child[])) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c)); };

// ---------- formatting ----------
const loc = () => (getLang() === 'fr' ? 'fr-FR' : 'en-US');
const pctS = (s: string) => (getLang() === 'fr' ? `${s} %` : `${s}%`);
const pct = (p: number) => (p >= 0.995 ? pctS('100') : p >= 0.1 ? pctS(String(Math.round(p * 100))) : p >= 0.001 ? pctS((p * 100).toFixed(1)) : p > 0 ? `<${pctS('0.1')}` : pctS('0'));
const oneIn = (p: number) => (p > 0 && p < 0.5 ? t('1 in {n}', { n: p > 0.01 ? (1 / p).toFixed(0) : Math.round(1 / p).toLocaleString(loc()) }) : pct(p));
const ex = (n: number, est = false) => formatEx(n, S.prices?.divineInEx || 0, est);
// Decimals keep the dot in every language: the engine and trade texts write them that way.
const num = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString(loc()) : n.toFixed(1));
const sign = (n: number) => (n > 0 ? '+' : '') + num(n);

// ---------- currency icons ----------
function icon(name: string, size = 24, extra = '') {
  const f = S.icons[name];
  if (f) return h('img', { class: `cur ${extra}`, src: `icons/${f}`, width: size, height: size, alt: name, title: name, draggable: false });
  const initials = name.replace(/^(Omen of (the )?|Orb of |Essence of (the )?)/, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2);
  return h('span', { class: `cur cur-fallback ${extra}`, style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`, title: name }, initials);
}
/** Icons of the items an action consumes ("2x" when the same one is used twice). */
function icons(items: string[], size = 24, missing?: Set<string>) {
  const counts = new Map<string, number>();
  for (const n of items) counts.set(n, (counts.get(n) ?? 0) + 1);
  return h('span', { class: 'cur-row' }, [...counts].map(([n, k]) => h('span', { class: `cur-wrap ${missing?.has(n) ? 'cur-missing' : ''}` }, icon(n, size), k > 1 ? h('b', { class: 'cur-n' }, `${k}×`) : null)));
}
// ---------- line icons: drawn, one stroke weight (24 grid, 2 px), coloured by the text around them ----------
type Shape = [string, Record<string, number | string>];
const P = (d: string): Shape => ['path', { d }];
const O = (cx: number, cy: number, r: number): Shape => ['circle', { cx, cy, r }];
const GLYPHS: Record<string, Shape[]> = {
  check: [P('M20 6 9 17l-5-5')],
  x: [P('M18 6 6 18M6 6l12 12')],
  dot: [O(12, 12, 3.5)],
  ext: [P('M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6')],
  chev: [P('m9 18 6-6-6-6')],
  up: [P('m18 15-6-6-6 6')],
  down: [P('m6 9 6 6 6-6')],
  flag: [P('M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7')],
  cart: [O(8, 21, 1), O(19, 21, 1), P('M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12')],
  crosshair: [O(12, 12, 10), P('M22 12h-4M6 12H2M12 6V2M12 22v-4')],
  target: [O(12, 12, 10), O(12, 12, 6), O(12, 12, 2)],
  route: [O(6, 19, 3), P('M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15'), O(18, 5, 3)],
  chat: [P('M7.9 20A9 9 0 1 0 4 16.1L2 22Z')],
  sliders: [P('M20 7h-9M14 17H5'), O(17, 17, 3), O(7, 7, 3)],
  info: [O(12, 12, 10), P('M12 16v-4M12 8h.01')],
  alert: [P('m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01')],
  refresh: [P('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5')],
  send: [P('M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904zM6 12h16')],
  stop: [['rect', { x: 6, y: 6, width: 12, height: 12, rx: 1 }]],
  plus: [P('M5 12h14M12 5v14')],
};
function glyph(name: string, size = 16, cls = ''): HTMLElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const attrs: Record<string, string | number> = { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: `ic ${cls}`, 'aria-hidden': 'true' };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, String(v));
  for (const [tag, a] of GLYPHS[name] ?? []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg as unknown as HTMLElement;
}
/** A square icon button: the label is its tooltip and its accessible name. */
const iconBtn = (name: string, label: string, onclick: () => void, cls = '') => h('button', { class: `icon-btn ${cls}`, title: label, 'aria-label': label, onclick }, glyph(name, 14));

const allowedSet = () => new Set(S.cfg.allowed ?? []);
const missingOf = (items: string[]) => (Array.isArray(S.cfg.allowed) ? new Set(items.filter((n) => !allowedSet().has(n))) : new Set<string>());

// ---------- render ----------
function render() {
  document.body.classList.toggle('standalone', S.mode === 'standalone');
  $('panel').classList.toggle('passive', S.mode === 'overlay' && !S.interactive);
  $('panel').classList.toggle('has-item', priceable());
  renderHead();
  renderCards();
  renderBody();
  renderTabs();
  renderTab();
  renderPrice();
  renderFoot();
  reportRect();
}
const hasItem = () => !!S.a?.ok && !!S.a.item;
/** An item priced on the trade site only (gem, waystone, tablet...): no crafting advice. */
const hasTrade = () => !!S.a?.ok && !!S.a.trade;
/** An item with a price column: craftable or trade only. */
const priceable = () => hasItem() || hasTrade();

/** Re-renders a part of the panel, keeping the focused field (by its data-fk, else its placeholder) and its caret. */
function keepFocus(root: HTMLElement, draw: () => void) {
  const act = document.activeElement as HTMLInputElement | null;
  const fk = act && root.contains(act) ? act.dataset.fk ?? (act.placeholder ? `ph:${act.placeholder}` : '') : '';
  const pos = act?.selectionStart;
  draw();
  if (!fk) return;
  const el = fk.startsWith('ph:') ? root.querySelector<HTMLInputElement>(`[placeholder="${CSS.escape(fk.slice(3))}"]`) : root.querySelector<HTMLInputElement>(`[data-fk="${CSS.escape(fk)}"]`);
  if (el) { el.focus(); if (pos != null) try { el.setSelectionRange(pos, pos); } catch { /* number fields */ } }
}

function renderHead() {
  const it = S.a?.item, cur = S.a?.currency, tv = S.a?.trade;
  $('drag').className = `head ${it ? `r-${it.rarity}` : tv ? `r-${tv.rarity.toLowerCase()}` : cur ? 'r-currency' : ''}`;
  $('item-name').textContent = it ? it.name || it.base : tv ? tv.name || tv.base : cur ? cur.name : 'Omenry';
  if (tv) {
    fill($('item-sub'),
      tv.base && tv.name && tv.name !== tv.base ? h('span', { class: 'sub-base' }, tv.base) : h('span', { class: 'prop' }, tv.itemClass),
      tv.ilvl ? h('span', { class: 'prop' }, `${t('Item level')} `, h('b', {}, String(tv.ilvl))) : null,
      tv.quality ? h('span', { class: 'prop' }, `${t('Quality')} `, h('b', {}, `+${pctS(String(tv.quality))}`)) : null,
      tv.corrupted ? h('span', { class: 'prop corrupted' }, t('corrupted')) : null);
  } else if (cur) {
    fill($('item-sub'), h('span', { class: 'prop' }, cur.itemClass || t('Currency')),
      h('span', { class: 'prop' }, `${t('Stack size')} `, h('b', {}, cur.stack.toLocaleString(loc()))));
  } else if (it) {
    fill($('item-sub'),
      it.name && it.name !== it.base ? h('span', { class: 'sub-base' }, it.base) : null,
      h('span', { class: 'prop' }, `${t('Item level')} `, h('b', {}, String(it.ilvl))),
      it.quality ? h('span', { class: 'prop' }, `${t('Quality')} `, h('b', {}, `+${pctS(String(it.quality))}`)) : null,
      it.corrupted ? h('span', { class: 'prop corrupted' }, t('corrupted')) : null);
  } else $('item-sub').textContent = t('Hover an item in game and press {k}', { k: copyKey() });
  // My crafting currency: the orb, and how many are ticked (none ticked: every move counts as available).
  const n = S.cfg.allowed?.length;
  fill($('btn-cur'), icon('Exalted Orb', 16), n == null ? null : h('span', { class: 'cur-n' }, n.toLocaleString(loc())));
  $('btn-cur').title = n == null ? t('My crafting currency: none ticked, every move counts as available') : t('My crafting currency: {n} ticked', { n });
  $('btn-cur').setAttribute('aria-label', t('My crafting currency'));
  if (!$('btn-close').firstElementChild) fill($('btn-close'), glyph('x', 14));
  $('btn-close').title = S.mode === 'overlay' ? t('Hide ({k} shows it again)', { k: S.cfg.overlayKey || 'Shift+Space' }) : t('Close');
}
const copyKey = () => S.cfg.copyKey || 'Ctrl+Alt+C';

// ---------- at a glance: tier, price, DPS, target ----------
const TIER_TEXT: Record<string, string> = { S: 'Top item', A: 'Strong item', B: 'Decent item', C: 'Weak item' };
/** What to do with the item, from the grade verdict: word, hint, colour. */
const VERDICT_CARD: Record<string, [string, string, string]> = {
  'Valuable: price check it': ['Valuable', 'price check it', 'top'],
  'Unique: price check it': ['Unique', 'price check it', 'top'],
  'Good to use or sell': ['Good', 'use or sell', 'good'],
  'Good crafting base': ['Craft it', 'good base', 'craft'],
  'Usable while leveling': ['Leveling', 'usable while leveling', 'ok'],
  'Usable: sell cheap or use it': ['Usable', 'sell cheap or use it', 'ok'],
  'Vendor it': ['Weak', 'vendor it', 'weak'],
};
function renderCards() {
  const el = $('cards'), a = S.a;
  if (a?.ok && a.currency) { el.hidden = false; fill(el, currencyCards(a.currency)); return; }
  if (!a?.ok || !a.item) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  const card = (cls: string, k: string, v: Kids, s: Kids, title = '', onclick?: () => void) =>
    h('div', { class: `kcard ${cls} ${onclick ? 'click' : ''}`, title, onclick }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 's' }, s));
  const g = a.grade;
  const kids: HTMLElement[] = [];
  if (g) {
    kids.push(card(`tier g-${g.tier}`, t('Tier'), h('span', { class: 'grade-l' }, g.tier),
      [h('b', {}, pctS(String(Math.round(g.score * 100)))), t(' of perfect')],
      [`${t(TIER_TEXT[g.tier])} · ${tr(g.verdict)}`, [g.goal.label, ...g.reasons].map(tr).join(' · '),
        g.levelScore > g.score + 0.1 ? t('{p} for its level', { p: pctS(String(Math.round(g.levelScore * 100))) }) : ''].filter(Boolean).join('\n')));
  }
  // What to do with it: the best route's decision when there is one (it weighs every craft against trade prices),
  // else the grade's verdict. Never both: on a white base the grade says "craft it" when no craft pays.
  const r = !S.cfg.target ? a.plan?.route : undefined;
  const vc = g && VERDICT_CARD[g.verdict];
  if (r && a.plan) kids.push(decisionCard(r, a.plan, card));
  else if (!S.cfg.target && a.autoPlan && a.planPending) {
    kids.push(card('decision', t('Best route'), h('span', { class: 'spin lg' }), t(a.marketPending ? 'pricing on trade' : 'planning')));
  } else if (g) {
    kids.push(vc
      ? card(`verdict v-${vc[2]}`, t('Verdict'), t(vc[0]), t(vc[1]), tr(g.verdict))
      : card('verdict', t('Verdict'), tr(g.verdict), '', tr(g.verdict)));
  }
  kids.push(priceCard());
  if (a.dps) {
    const worth = a.score != null && Math.abs(a.score - a.dps.total) > a.dps.total * 0.02;
    kids.push(card('dps', 'DPS', num(a.dps.total), `${a.dps.ele >= 1 ? `${num(a.dps.phys)} + ${num(a.dps.ele)} · ` : ''}${a.dps.aps.toFixed(2)} APS`,
      [t('{p} phys + {e} ele · {a} APS', { p: num(a.dps.phys), e: num(a.dps.ele), a: a.dps.aps.toFixed(2) }),
        worth ? `${t('· worth {n}', { n: num(a.score!) })}: ${t('DPS plus skill levels and attack bonuses, in DPS equivalents. Gains below use this.')}` : ''].filter(Boolean).join('\n')));
  }
  const pl = S.cfg.target ? a.plan : undefined;
  if (pl && (pl.done || isFinite(pl.expected))) {
    const need = pl.need ?? pl.status.length;
    const on = pl.status.filter((x) => x.status === 'ok' || x.status === 'locked').length;
    kids.push(card(`target ${pl.done ? 'done' : ''}`, t(pl.auto ? 'Best in slot' : 'Target'), pl.done ? glyph('check', 22) : ex(pl.expected), t('{k}/{n} on the item', { k: Math.min(on, need), n: need }),
      pl.done ? '' : t('Expected cost to finish from this item, playing the plan.'), () => openTab('target')));
  }
  fill(el, kids);
}

type CardFn = (cls: string, k: string, v: Kids, s: Kids, title?: string, onclick?: () => void) => HTMLElement;
/** The best route's call in one word: craft (and the net it makes), sell (and for how much), start over or keep it. */
function decisionCard(r: Route, p: PlanView, card: CardFn) {
  const open = () => openTab('options');
  if (r.stop) {
    return card('decision d-stop', t('Best route'), t(r.market ? 'Sell' : 'Keep'), r.market ? `~${ex(r.now)}` : t('use it'),
      t(r.market ? 'No craft adds more to what it sells for than it costs.' : 'No move is worth its price at your budget.'), open);
  }
  if (p.restart) return card('decision d-good', t('Best route'), t('Start over'), t('fresh base'), '', open);
  const net = r.final - r.now - r.spend;
  // Pays on average, but needs more than the budget: most runs end before it pays. Said in the card, as the coach does.
  const over = r.spend > r.budget * 1.0001;
  return card(`decision ${over ? 'd-stop' : !r.market || net >= 0 ? 'd-good' : 'd-bad'}`, t('Best route'), t('Craft'),
    [over ? glyph('alert', 12) : null, r.market ? `${net >= 0 ? '+' : '−'}${ex(Math.abs(net))} ${t('net')}` : t('{w} when done', { w: worth(r, r.final) })],
    over ? t('Above your budget ({b}): most runs end before it pays.', { b: ex(r.budget) }) : t('Expected worth when the route stops, and the currency it spends until then.'), open);
}

const VERDICT_WORD: Record<string, string> = { trash: 'Nothing listed', vendor: 'Vendor', sell: 'Sell', valuable: 'Valuable' };
/** The price at a glance: what to list it at, and what it is worth. */
function priceCard() {
  const p = S.price, r = p.result;
  const card = (cls: string, v: Kids, s: Kids, title = '') => h('div', { class: `kcard price ${cls}`, title }, h('div', { class: 'k' }, t('Price')), h('div', { class: 'v' }, v), h('div', { class: 's' }, s));
  if (p.busy) return card('busy', h('span', { class: 'spin lg' }), t('Checking…'));
  if (p.error) return card('err', '—', h('span', { class: 'bad' }, t('Error')), tr(p.error));
  if (!r) return card('none', h('button', { class: 'btn primary sm', onclick: () => void runPrice() }, t('Check')), t('trade site'));
  const e = r.estimate;
  const range = e ? exRange(e.low, e.high, 13) : null;
  const v = r.verdict.listAt ? money(r.verdict.listAt.amount, r.verdict.listAt.currency, 22) : e ? exMoney(e.median, 22) : '—';
  return card(`p-${r.verdict.kind} ${r.verdict.loosen ? 'loosen' : ''}`, v,
    r.verdict.loosen ? h('span', { class: 'warn' }, t('{n} listed', { n: r.total.toLocaleString(loc()) })) : range ?? t(VERDICT_WORD[r.verdict.kind] ?? 'Price'),
    tr(r.verdict.text));
}

function renderBody() {
  const a = S.a, body = $('body');
  if (!a) {
    const step = (icon: Kids, label: string) => h('div', { class: 'stp' }, icon, h('span', {}, label));
    fill(body, h('div', { class: 'card ready' },
      h('div', { class: 'steps' },
        step(h('kbd', {}, copyKey()), t('on an item in game')), glyph('chev', 16, 'stp-sep'),
        step(glyph('route', 22), t('read the next move')), glyph('chev', 16, 'stp-sep'),
        step(glyph('refresh', 22), t('use it, copy again'))),
      h('div', { class: 'sub' }, S.mode === 'overlay'
        ? [h('kbd', {}, S.cfg.overlayKey || 'Shift+Space'), t(' shows or hides this panel')]
        : [h('kbd', {}, 'Ctrl+V'), t(' pastes an item here')])),
      currencyBanner());
    return;
  }
  if (!a.ok) { fill(body, h('div', { class: 'notice' }, tr(a.error) || t('Cannot read this item.'))); return; }
  if (a.currency) { fill(body, exchangeCard(a.currency)); return; }
  if (a.trade) { fill(body, tradeItemCard(a.trade)); return; }
  const kids: HTMLElement[] = [];
  const banner = currencyBanner();
  if (banner) kids.push(banner);
  if (S.cfg.target) kids.push(planCard(a.plan, a.planPending));
  // An endgame base follows its best route; the one-click advice never shows meanwhile (it can disagree with it).
  else if (a.plan?.route || (a.autoPlan && a.planPending)) kids.push(routeCard(a));
  else {
    const c = adviceCard(a);
    if (c) kids.push(c);
  }
  const mods = modsCard(a);
  if (mods) kids.push(mods);
  if (a.warnings.length) kids.push(h('div', { class: 'hint' }, a.warnings.slice(0, 3).map(tr).join(' · ')));
  fill(body, kids);
}

/** An item priced only (gem, waystone, tablet...): its properties and modifiers, as the game shows them. */
function tradeItemCard(tv: TradeItemView) {
  return h('div', { class: 'card' },
    h('div', { class: 'card-k', title: t('No crafting advice for this item: its price is on the right.') }, t('Price check only')),
    tv.props.length ? tv.props.map((l) => h('div', { class: 'line' }, l)) : null,
    tv.mods.length ? h('div', { class: 'mods' }, tv.mods.map((m) => h('div', { class: `mod ${SIDE[m.kind] ? '' : 'implicit'}` },
      h('span', { class: 'side', title: tr(m.kind) }, SIDE[m.kind] ?? 'I'), h('span', { class: 'txt' }, m.label),
      h('span', { class: 'tags' }, SIDE[m.kind] ? null : h('span', { class: 'flag' }, tr(m.kind)))))) : null);
}
const SIDE: Record<string, string> = { prefix: 'P', suffix: 'S', explicit: '·', unique: '·' };

/** A figure of a move: an icon and a number, the meaning in the tooltip. */
const stat = (cls: string, icon: string | null, text: Kids, title: string) => h('span', { class: `stat ${cls}`, title }, icon ? glyph(icon, 12) : null, text);

function adviceCard(a: Analysis) {
  const adv = a.advice, unit = a.goal?.unit ?? 'pts';
  if (!adv) return null;
  const d = adv.doNow, w = adv.waitFor;
  return h('div', { class: 'card next' },
    h('div', { class: 'card-k' }, t('Next move')),
    d ? h('div', { class: 'move', title: `${t('Costs {c} · best case: {b}', { c: ex(d.cost, d.costEstimate), b: tr(d.best) })}${d.pWorse > 0 ? t(' · worst case: {w}', { w: tr(d.worst) }) : ''}` },
      icons(d.items, 40),
      h('div', { class: 'move-main' },
        h('div', { class: 'big' }, tr(d.label)),
        h('div', { class: 'stats' },
          stat(d.gain > 0 ? 'good' : 'bad', null, `${sign(d.gain)} ${unit}`, t(' on average · ').replace(/[\s·]+$/, '')),
          stat('good', 'up', pct(d.pBetter), t('{p} better', { p: pct(d.pBetter) })),
          stat(d.pWorse > 0 ? 'bad' : 'dim', 'down', pct(d.pWorse), t('{p} worse', { p: pct(d.pWorse) })),
          stat('dim', null, ex(d.cost, d.costEstimate), t('Costs {c} per use', { c: ex(d.cost, d.costEstimate) })))))
      : h('div', { class: 'big' }, tr(adv.verdict)),
    w ? h('div', { class: 'wait move sm', title: t('Then {l}: {g} {u} on average ({p} better) for {c}.', { l: tr(w.label), g: sign(w.gain), u: unit, p: pct(w.pBetter), c: ex(w.cost, w.costEstimate) }) },
      h('span', { class: 'wait-k' }, t('Worth waiting for')), icons(w.missing, 22), h('span', { class: 'wait-l' }, w.missing.join(' + ')),
      stat('good', null, `${sign(w.gain)} ${unit}`, '')) : null,
    qualityLine(a));
}

/** Cheap, guaranteed gain: raise quality to 20%. */
function qualityLine(a: Analysis) {
  const q = a.qualityTip;
  if (!q) return null;
  return h('div', { class: 'wait move sm', title: `${t('Quality to {q}%: ', { q: q.to })}${sign(q.gain)} ${a.goal?.unit ?? ''}${t(', guaranteed and cheap.')}` },
    h('span', { class: 'wait-k' }, t('Quality to {q}%: ', { q: q.to }).replace(/[\s:]+$/, '')), icons([q.currency], 22), h('span', { class: 'wait-l' }, `${q.uses} × ${q.currency}`),
    stat('good', null, `${sign(q.gain)} ${a.goal?.unit ?? ''}`, ''));
}

/** The requirements of a target or route: a tick when on the item, a cross when it cannot roll, the tier range aside. */
function reqList(status: PlanView['status'], need?: number) {
  const n = status.length;
  return h('div', { class: 'reqs' },
    status.map((s) => {
      const ok = s.status === 'ok' || s.status === 'locked', blocked = s.status === 'blocked';
      const m = /^(.*?)\s*\((T\d+(?:-T\d+)?)\)$/.exec(s.label);
      return h('div', { class: `req ${ok ? 'ok' : blocked ? 'blocked' : ''}`, title: [s.label, STATUS_TEXT[s.status] ? t(STATUS_TEXT[s.status]) : ''].filter(Boolean).join('\n') },
        glyph(ok ? 'check' : blocked ? 'x' : 'dot', 14), h('span', { class: 'req-l' }, hashy(m ? m[1] : s.label)), m ? h('span', { class: 'req-t' }, m[2]) : null);
    }),
    need !== undefined && need < n ? h('div', { class: 'req-need' }, t('Any {k} of these {n}.', { k: need, n })) : null);
}

/** The move to make now, its odds and cost, then the likeliest next clicks as icons. */
function nextMove(p: PlanView, finish = false) {
  const best = p.ranked[0];
  if (!best) return h('div', { class: 'line' }, t('No action helps from here.'));
  return h('div', { class: 'nm' },
    h('div', { class: 'card-k' }, t('Next move')),
    h('div', { class: 'move' },
      p.restart ? h('span', { class: 'move-ic' }, glyph('refresh', 26)) : best.items.length ? icons(best.items, 40) : null,
      h('div', { class: 'move-main' },
        h('div', { class: 'big' }, p.restart ? t('Start over on a fresh {b}', { b: S.a?.item?.base ?? t('base') }) : tr(best.label)),
        p.restart ? null : h('div', { class: 'stats' },
          finish ? stat('good', 'check', oneIn(best.pDone), t('Finishes the target with this one use')) : null,
          stat(best.pGain > 0 ? 'good' : 'dim', 'up', pct(best.pGain), t('Gets closer to the target')),
          stat(best.pLoss > 0 ? 'bad' : 'dim', 'down', pct(best.pLoss), t('Loses progress')),
          stat('dim', null, ex(best.cost, best.costEstimate), t('Costs {c} per use', { c: ex(best.cost, best.costEstimate) }))))),
    chain(p.path));
}

/** "If it works, then": the next clicks of the likeliest path, as their currency icons. */
function chain(path: PlanView['path']) {
  const rest = path.slice(1, 7);
  if (!rest.length) return null;
  const step = (s: PlanView['path'][number]) => /^Stop/.test(s.action) ? h('span', { class: 'chain-end', title: tr(s.action) }, glyph('flag', 15))
    : /^Start over/.test(s.action) ? h('span', { class: 'chain-end', title: tr(s.action) }, glyph('refresh', 15))
    : s.items?.length ? h('span', { class: 'chain-step', title: tr(s.action) }, icons(s.items, 24))
    : h('span', { class: 'chain-txt', title: tr(s.action) }, tr(s.action));
  return h('div', { class: 'chain', title: t('If it works, then: {s}', { s: path.slice(1).map((s) => tr(s.action)).join(' → ') }) },
    h('span', { class: 'chain-k' }, t('then')),
    rest.map((s, i) => [i ? glyph('chev', 12, 'chain-sep') : null, step(s)]),
    path.length > 7 ? h('span', { class: 'chain-txt' }, '…') : null);
}

function planCard(p: PlanView | undefined, pending?: boolean, embedded = false) {
  const wrap = (...k: Kids[]) => h('div', { class: embedded ? 'tplan' : 'card next' }, ...k);
  const head = (title: string) => embedded ? null : h('div', { class: 'card-head' }, h('span', { class: 'card-k' }, title), h('span', { class: 'grow' }), pending ? h('span', { class: 'spin', title: t('Updating…') }) : null);
  if (!p) return wrap(head(t('Target plan')), h('div', { class: 'pending' }, pending ? [h('span', { class: 'spin' }), t('Planning the cheapest route…')] : t('No plan yet.')));
  if (p.errors.length && !isFinite(p.expected)) return wrap(head(t('Target plan')), h('div', { class: 'notice' }, p.errors.map(tr).join(' ')), altBlock(p));
  if (p.done) return wrap(h('div', { class: 'verdict-box good' }, glyph('check', 22), h('div', { class: 'big' }, t('Done: this item meets "{n}".', { n: tr(p.name) }))));
  return wrap(
    head(p.auto ? t('Best in slot') : t('Target: {n}', { n: tr(p.name) })),
    embedded ? null : reqList(p.status, p.need),
    costBlock(p),
    nextMove(p, true),
    keepLine(p), buyLine(p), p.auto ? autoLine(p) : altBlock(p));
}

/** The best-in-slot core is picked from the goal: keep it as the player's own target to change tiers or mods. */
function autoLine(p: PlanView) {
  const spec = p.autoSpec;
  return h('div', { class: 'sub' }, t('Toward the best mods for {g}, T1-T2. ', { g: tr(S.a?.goal?.label ?? '') }),
    spec ? h('button', { class: 'linkish', onclick: () => useTarget(spec) }, t('Make it my target')) : null);
}

type Route = NonNullable<PlanView['route']>;
/** A worth: exalts on the market, else goal points. */
const worth = (r: Route, v: number) => (r.market ? ex(v) : `${num(v)} ${tr(r.unit)}`);

/**
 * What items holding 0..n of the route's modifiers sell for on trade: one bar each (log scale), this item's count
 * framed, the counts nobody lists hatched (a guess). A bar opens its trade search.
 */
function valueLadder(r: Route, n: number) {
  if (!r.market || !r.values?.length) return null;
  // What the plan counts each count worth (worker): the item now at its own price check, the rest scaled to it.
  const v = r.values;
  const pos = v.filter((x) => x > 0), top = Math.max(...pos, 1), lo = Math.min(...pos, top);
  const height = (x: number) => 10 + 90 * (top > lo * 1.0001 ? Math.log(Math.max(x, lo) / lo) / Math.log(top / lo) : 1);
  const scaled = r.scale !== undefined ? t('Trade prices × {f}: this item lists for less than items with as many of these modifiers.', { f: r.scale < 0.1 ? r.scale.toFixed(2) : r.scale.toFixed(1) }) : '';
  return h('div', { class: 'ladder', style: `grid-template-columns:repeat(${v.length},minmax(0,1fr))`, title: scaled || null },
    v.map((x, k) => {
      const url = r.urls?.[k] || undefined, guess = !!r.estimated?.[k], listed = r.totals?.[k];
      const why = k === r.met && r.own !== undefined ? t('This item: its price check')
        : r.thin?.[k] ? t('Only {n} listed: capped at 3× one modifier less', { n: listed ?? 0 })
          : guess ? t('Guess: none listed') : listed != null ? t('{n} listed', { n: listed.toLocaleString(loc()) }) : '';
      const tip = [`${k}/${n} · ${ex(x)}`, why, scaled && k !== r.met ? scaled : '', url ? t('Open on trade site') : ''].filter(Boolean).join('\n');
      return h(url ? 'button' : 'div', { class: `rung ${k === r.met ? 'here' : k > r.met ? 'ahead' : 'behind'} ${guess ? 'guess' : ''}`, title: tip, onclick: url ? () => api.openExternal(url) : undefined },
        h('span', { class: 'rung-v' }, `${guess ? '~' : ''}${ex(x)}`),
        h('span', { class: 'rung-well' }, h('span', { class: 'rung-bar', style: `height:${height(x).toFixed(0)}%` })),
        h('span', { class: 'rung-k' }, k === r.met ? t('now') : `${k}/${n}`));
    }));
}

/**
 * Best route of an endgame base (no target of the player's own). Every move is weighed against what it adds to the
 * item's worth: the price of comparable items on trade, else goal points valued so that a craft from white spends the
 * budget. The plan stops when nothing is worth its price ("sell or use it"), and says when a white base is not worth
 * crafting at all (buy a finished one).
 */
function routeCard(a: Analysis & { planPending?: boolean }) {
  const p = a.plan, r = p?.route;
  const choices = r?.choices && r.choices.length > 1
    ? [t('{g}: the most valuable route on trade ({n} compared). ', { g: tr(r.goal), n: r.choices.length }), ...r.choices.map((c) => `${tr(c.goal)}: ${c.net >= 0 ? '+' : '−'}${ex(Math.abs(c.net))}`)].join('\n') : '';
  const n = p?.status.length ?? 0;
  const buy = r?.market ? r.urls?.[n] || undefined : undefined;
  const head = h('div', { class: 'card-head' },
    h('span', { class: 'card-k' }, t('Best route')),
    r ? h('span', { class: 'goal-chip', title: choices || tr(r.goal) }, tr(r.goal)) : null,
    h('span', { class: 'grow' }),
    a.planPending && r ? h('span', { class: 'spin', title: t('Updating…') }) : null,
    buy ? iconBtn('cart', t('Buy one finished on trade'), () => api.openExternal(buy)) : null,
    p?.autoSpec ? iconBtn('crosshair', t('Make it my target'), () => useTarget(p.autoSpec!)) : null);
  if (!p || !r) {
    const m = a.marketPending;
    return h('div', { class: 'card next' }, head, h('div', { class: 'pending' }, h('span', { class: 'spin' }),
      m ? [t('Pricing on trade'), h('span', { class: 'segs' }, Array.from({ length: m.of }, (_, i) => h('i', { class: i < m.done ? 'on' : i === m.done ? 'cur' : '' })))]
        : t('Planning the best route…')));
  }
  const net = r.final - r.now - r.spend;
  const over = r.spend > r.budget * 1.0001;
  const tile = (v: string, label: string, title: string, cls = '') => h('div', { class: `tstat ${cls}`, title }, h('b', {}, v), h('span', {}, label));
  const op = (s: string) => h('span', { class: 'op' }, s);
  const white = a.item?.rarity === 'normal';
  const fresh = white && r.market && (r.fresh.stop || r.fresh.net < 0)
    ? h('div', { class: 'warnline', title: r.fresh.stop ? t('No craft from white pays for itself on this base.') : t('Crafting this base from white loses ~{l} on average.', { l: ex(-r.fresh.net) }) },
      glyph('alert', 14), h('span', {}, t('Not worth crafting: buy one finished')), buy ? iconBtn('cart', t('Buy one finished on trade'), () => api.openExternal(buy), 'sm') : null)
    : null;
  return h('div', { class: 'card next' },
    head,
    reqList(p.status),
    valueLadder(r, n),
    r.stop
      ? h('div', { class: 'verdict-box stop', title: t(r.market ? 'No craft adds more to what it sells for than it costs.' : 'No move is worth its price at your budget.') },
        glyph('flag', 22),
        h('div', {}, h('div', { class: 'big' }, r.market ? t('Stop · sell ~{v}', { v: ex(r.now) }) : t('Stop · use it')),
          h('div', { class: 'sub' }, t(r.market ? 'No craft pays for itself.' : 'No move is worth its price.'))))
      : [
        h('div', { class: 'eq' },
          tile(worth(r, r.now), t('now'), r.market ? t('What it sells for now: comparable items on trade, or its own price check.') : t('Goal points of this item.')),
          op('→'),
          tile(worth(r, r.final), t('when done'), t('Expected worth when the route stops (good and bad rolls averaged).')),
          op('−'),
          tile(ex(r.spend), t('spend'), over ? t('Above your budget ({b}): most runs end before it pays.', { b: ex(r.budget) }) : t('Expected currency spent until the route stops.'), over ? 'warn' : ''),
          r.market ? [op('='), tile(`${net >= 0 ? '+' : '−'}${ex(Math.abs(net))}`, t('net'), t('Worth gained minus currency spent.'), net >= 0 ? 'good' : 'bad')] : null),
        nextMove(p),
      ],
    fresh,
    p.errors.length ? h('div', { class: 'warnline' }, glyph('alert', 14), h('span', {}, p.errors.map(tr).join(' '))) : null,
    !r.market ? h('div', { class: 'sub' }, t('Valued on your budget ({b} per craft from white): no trade prices for this item.', { b: ex(r.budget) })) : null);
}

const STATUS_TEXT: Record<string, string> = {
  ok: 'On the item', locked: 'On the item, fractured', missing: 'Not on the item yet', wrong: 'On the item, but a lower tier',
  blocked: 'Cannot roll here: item level too low, or a fractured modifier is in the way',
};

// ---------- target costs ----------
const divEx = () => S.prices?.divineInEx || 500;
/** Unit the buy price is typed in. */
const priceUnit = () => S.cfg.budgetUnit ?? 'ex';

/** What finishing the target costs from this item: average, typical and unlucky. */
function costBlock(p: PlanView) {
  const s = p.sim;
  const tile = (v: string, label: string, title: string) => h('div', { class: 'tstat', title }, h('b', {}, v), h('span', {}, label));
  return h('div', { class: 'tstats' },
    tile(ex(p.expected), t('average'), t('Expected cost to finish from this item, playing the plan.')),
    s ? tile(ex(s.p50), t('typical'), t('Half the crafts cost less than this.')) : null,
    s ? tile(ex(s.p90), t('unlucky'), t(isFinite(s.p90) ? '9 crafts in 10 cost less than this.' : 'More than 1 craft in 10 never finished in the simulation.')) : null);
}

/** Keep crafting this item, or start over on a fresh base. */
function keepLine(p: PlanView) {
  if (p.restart) return h('div', { class: 'sub warn' }, p.basePrice ? t('Fixing this item costs more than starting over (a fresh base: about {c}).', { c: ex(p.basePrice) }) : t('Fixing this item costs more than starting over.'));
  if (S.a?.item?.rarity !== 'normal' && p.keepSaves && p.keepSaves > Math.max(1, 0.05 * p.expected)) {
    return h('div', { class: 'sub' }, t('Keep this item: starting over would cost '), h('b', {}, ex(p.keepSaves)), t(' more.'));
  }
  return null;
}

/** Craft or buy, when the player gave the trade price of the finished item. */
function buyLine(p: PlanView) {
  const b = p.buy;
  if (!b) return null;
  return p.expected < b.price
    ? h('div', { class: 'sub' }, h('span', { class: 'good' }, t('Craft it. ')), t('Average {a} against {b} to buy. Crafting is cheaper {p} of the time.', { a: ex(p.expected), b: ex(b.price), p: pct(b.pCraftCheaper) }))
    : h('div', { class: 'sub' }, h('span', { class: 'warn' }, t('Buy it. ')), t('Crafting averages {a}, more than the {b} to buy.', { a: ex(p.expected), b: ex(b.price) }));
}

/** Easier versions of the target (a tier lower, one modifier less, any N-1): on demand, on their own when the target
 *  is out of reach. Only the ones clearly cheaper are offered. */
function altBlock(p: PlanView) {
  const reachable = isFinite(p.expected);
  if (!p.alternatives && !p.altPending) {
    return reachable ? h('div', { class: 'wait' }, h('button', { class: 'linkish', onclick: () => void api.findAlternatives() }, t('Find cheaper versions of this target'))) : null;
  }
  const alts = (p.alternatives ?? []).filter((a) => !reachable || a.expected < p.expected * 0.9).sort((a, b) => a.expected - b.expected).slice(0, 4);
  return h('div', { class: 'wait' },
    h('div', { class: 'card-k' }, t(reachable ? 'Cheaper versions' : 'Easier targets')),
    alts.map((a) => h('div', { class: 'talt', title: `${tr(a.label)}\n${t('Average {a} · typical {b} · unlucky {c}', { a: ex(a.expected), b: ex(a.p50), c: ex(a.p90) })}${a.truncated ? `\n${t('Rough estimate (large plan)')}` : ''}` },
      h('span', { class: 'talt-l' }, tr(a.label)),
      h('b', {}, ex(a.expected)),
      reachable ? h('span', { class: 'good' }, `−${Math.round((1 - a.expected / p.expected) * 100)}%`) : h('span'),
      h('button', { class: 'btn sm', onclick: () => useTarget(a.spec) }, t('Use')))),
    !alts.length && !p.altPending ? h('div', { class: 'sub' }, t('No easier version is much cheaper.')) : null,
    p.altPending ? h('div', { class: 'sub' }, h('span', { class: 'spin' }), t(' Checking easier versions…')) : null);
}

function useTarget(spec: TargetSpec) {
  void setConfig({ target: { ...spec, name: targetName(spec.mods.map((m) => m.match), spec.need) } });
}

function modsCard(a: Analysis) {
  const it = a.item!;
  const row = (m: Analysis['item'] extends infer I ? I extends { mods: (infer M)[] } ? M : never : never) => h('div', {
    class: `mod ${m.req != null ? 'req' : ''} ${m.crafted ? 'crafted' : m.fractured ? 'fractured' : m.desecrated ? 'desecrated' : ''}`,
  },
    h('span', { class: 'side', title: m.side }, m.side === 'prefix' ? 'P' : m.side === 'suffix' ? 'S' : 'I'),
    h('span', { class: 'txt' }, m.label),
    h('span', { class: 'tags' },
      m.crafted ? h('span', { class: 'flag' }, t('crafted')) : null,
      m.fractured ? h('span', { class: 'flag' }, t('fractured')) : null,
      m.desecrated ? h('span', { class: 'flag' }, t(m.unrevealed ? 'veiled' : 'desecrated')) : null,
      m.value ? h('span', { class: 'faint', title: t('Worth for "{g}"', { g: a.goal?.label ? tr(a.goal.label) : t('your goal') }) }, `${num(m.value)}`) : null,
      m.tier ? h('span', { class: `tier t${m.tier}`, title: t('Tier {t} of {n}', { t: m.tier, n: m.of ?? '?' }) }, `T${m.tier}`) : null));
  const pre = it.mods.filter((m) => m.side === 'prefix'), suf = it.mods.filter((m) => m.side === 'suffix');
  const openText = (n: number, side: string) => t(side === 'P' ? (n > 1 ? '{n} open prefixes' : '{n} open prefix') : (n > 1 ? '{n} open suffixes' : '{n} open suffix'), { n });
  const open = (n: number, side: string) => (n > 0 && it.rarity !== 'normal' ? [h('div', { class: 'mod' }, h('span', { class: 'side' }, side), h('span', { class: 'empty-slot' }, openText(n, side)), h('span'))] : []);
  const other = it.other ?? [];
  if (!other.length && !it.mods.length && it.rarity === 'normal') return null;
  const sep = () => h('div', { class: 'sep' });
  return h('div', { class: 'mods' },
    other.length ? [...other.map((o) => h('div', { class: 'mod implicit' }, h('span', { class: 'side', title: tr(o.kind) }, o.kind === 'rune' ? 'R' : o.kind === 'enchant' ? 'E' : 'I'), h('span', { class: 'txt' }, o.label), h('span', { class: 'tags' }, h('span', { class: 'flag' }, tr(o.kind))))), pre.length || suf.length ? sep() : null] : null,
    pre.map(row), open(it.open.prefix, 'P'), pre.length || suf.length ? sep() : null, suf.map(row), open(it.open.suffix, 'S'));
}

const TABS: [Tab, string, string][] = [['options', 'Moves', 'route'], ['target', 'Target', 'target'], ['ai', 'AI coach', 'chat'], ['settings', 'Settings', 'sliders']];
function renderTabs() {
  // A currency stack or an item priced only: nothing to craft, so the first tab is what the panel shows of it, and
  // there is no target to build.
  const cur = !!S.a?.currency, plain = cur || !!S.a?.trade;
  if (plain && S.tab === 'target') S.tab = 'options';
  const tabs: [Tab, string, string][] = plain
    ? TABS.filter(([id]) => id !== 'target').map(([id, label, icon]) => (id === 'options' ? [id, cur ? 'Exchange' : 'Price', cur ? 'cart' : 'info'] : [id, label, icon]))
    : TABS;
  $('craft').className = `col col-craft view-${S.tab}`;
  fill($('tabs'), tabs.map(([id, label, icon]) => h('button', {
    class: `${S.tab === id ? 'on' : ''} ${id === 'settings' ? 'gear' : ''}`, title: id === 'settings' ? t(label) : null, 'aria-label': t(label),
    onclick: () => openTab(id),
  }, glyph(icon, 15), id === 'settings' ? null : h('span', {}, t(label)))));
}
/** Every way into the Target tab loads this item's modifiers: the picker and the draft need them. */
function openTab(id: Tab) {
  S.tab = id;
  if (id === 'target') void loadLadders();
  render();
}

function renderTab() {
  const el = $('tab');
  switch (S.tab) {
    case 'options': return fill(el, optionsTab());
    case 'target': return fill(el, targetTab());
    case 'ai': return fill(el, aiTab());
    case 'settings': return fill(el, settingsTab());
  }
}

/** How big the plan was and what it assumed: one faint line, the details in its tooltip. */
function planFoot(p: PlanView) {
  return h('div', { class: 'tfoot', title: p.approx.map(tr).join('\n') }, glyph('info', 13),
    `${t('{n} states', { n: p.states.toLocaleString(loc()) })} · ${(p.ms / 1000).toFixed(1)} s${p.truncated ? t(' · search truncated') : ''}`);
}

function optionsTab() {
  if (S.a?.currency || S.a?.trade) return null;
  const route = S.a?.plan?.route;
  if (!S.cfg.target && route && S.a?.plan?.ranked.length) {
    const p = S.a.plan, stop = route.rate * route.now;
    const netTip = route.market
      ? t('Net: what the move adds to the trade worth, minus all it spends until the route stops, against stopping now.')
      : t('Net: points gained at {r} each, minus all it spends until the route stops, against stopping now.', { r: ex(route.rate) });
    return [h('table', { class: 'moves' },
      h('tr', {}, h('th', {}, t('Move')), h('th', { class: 'num', title: t('Expected worth when the route stops (good and bad rolls averaged).') }, t('When done')),
        h('th', { class: 'num', title: t('Expected currency spent until the route stops.') }, t('Spend')), h('th', { class: 'num', title: netTip }, t('Net'))),
      p.ranked.map((r, i) => {
        const net = (r.net ?? 0) - stop;
        const lead = r.kind === 'stop' ? glyph('flag', 16) : r.kind === 'restart' ? glyph('refresh', 16) : r.items.length ? icons(r.items, 22, missingOf(r.items)) : null;
        return h('tr', { class: i === 0 ? 'top' : '', title: `${tr(r.label)}\n${t('Costs {c} per use · {p} chance to lose progress', { c: ex(r.cost, r.costEstimate), p: pct(r.pLoss) })}` },
          h('td', {}, h('div', { class: 'move sm' }, lead, h('span', {}, tr(r.label)))),
          h('td', { class: 'num' }, r.final !== undefined ? worth(route, r.final) : ''), h('td', { class: 'num' }, ex(r.spend ?? r.expected)),
          h('td', { class: `num ${net > 1e-6 ? 'good' : net < -1e-6 ? 'bad' : ''}` }, `${net >= 0 ? '+' : '−'}${ex(Math.abs(net))}`));
      })),
    planFoot(p)];
  }
  if (S.cfg.target && S.a?.plan?.ranked.length) {
    const p = S.a.plan;
    return [h('table', { class: 'moves' },
      h('tr', {}, h('th', {}, t('Move')), h('th', { class: 'num', title: t('Finishes the target with this one use') }, t('Done now')), h('th', { class: 'num', title: t('Gets closer to the target') }, t('Closer')),
        h('th', { class: 'num', title: t('Expected cost to finish from this item, playing the plan.') }, t('Exp. cost'))),
      p.ranked.map((r, i) => h('tr', { class: i === 0 ? 'top' : '', title: `${tr(r.label)}\n${t('Costs {c} per use · {p} chance to lose progress', { c: ex(r.cost, r.costEstimate), p: pct(r.pLoss) })}` },
        h('td', {}, h('div', { class: 'move sm' }, r.items.length ? icons(r.items, 22, missingOf(r.items)) : r.kind === 'restart' ? glyph('refresh', 16) : null, h('span', {}, tr(r.label)))),
        h('td', { class: 'num' }, oneIn(r.pDone)), h('td', { class: 'num' }, pct(r.pGain)), h('td', { class: 'num' }, ex(r.expected))))),
    planFoot(p)];
  }
  // An endgame base waits for its best route: the one-click list could disagree with it.
  if (!S.cfg.target && S.a?.autoPlan && S.a.planPending) return null;
  const all = S.a?.advice?.options ?? [];
  if (!all.length) return S.a ? h('div', { class: 'hint' }, t('No currency move changes this item.')) : null;
  const unit = S.a?.goal?.unit ?? '';
  // Usable moves first; the rest only on demand, so the list stays short.
  const usable = all.filter((o) => o.have), other = all.filter((o) => !o.have);
  const shown = S.allMoves ? [...usable, ...other] : usable.slice(0, 8);
  const hidden = all.length - shown.length;
  return [h('table', {},
    h('tr', {}, h('th', {}, t('Move')), h('th', { class: 'num' }, t('Avg {u}', { u: unit })), h('th', { class: 'num' }, t('Better')), h('th', { class: 'num' }, t('Cost'))),
    shown.map((o: OptionView) => h('tr', { class: o.have ? '' : 'missing', title: `${tr(o.label)}\n${t('{p} chance to make it worse', { p: pct(o.pWorse) })}${o.missing.length ? `\n${t('Not ticked: {x}', { x: o.missing.join(', ') })}` : ''}` },
      h('td', {}, h('div', { class: 'move sm' }, icons(o.items, 20, new Set(o.missing)), h('span', {}, tr(o.label), o.valuable ? h('span', { class: 'warn' }, t(' (pricey)')) : null))),
      h('td', { class: `num ${o.gain > 0 ? 'good' : o.gain < 0 ? 'bad' : ''}` }, sign(o.gain)),
      h('td', { class: 'num' }, pct(o.pBetter)), h('td', { class: 'num' }, ex(o.cost, o.costEstimate))))),
  S.a?.advice?.reserve ? h('div', { class: 'hint' }, tr(S.a.advice.reserve)) : null,
  hidden > 0 || S.allMoves ? h('button', { class: 'more', onclick: () => { S.allMoves = !S.allMoves; renderTab(); } }, S.allMoves ? t('Show fewer') : `${t('Show {n} more', { n: hidden })}${other.length ? t(' ({n} need currency you have not ticked)', { n: other.length }) : ''}`) : null,
  h('details', { open: !!S.spend },
    h('summary', {}, t('What can my currency do?')),
    spendBlock())];
}

/** Odds of the next random modifier (Exalted Orb, no omen) per tier ladder, keyed like the target picker. */
function oddsByLadder() {
  return new Map((S.a?.odds ?? []).map((o) => [o.key, o]));
}
const oddsKey = (ladderKey: string) => ladderKey.replace(/\|d$/, '');

async function loadLadders() {
  if (!S.a?.ok) return;
  try { S.ladders = await api.ladders(); } catch { S.ladders = []; }
  syncDraft();
  if (S.tab === 'target') renderTab();
}

// ---------- target builder ----------
type TargetSpec = NonNullable<Config['target']>;
/** Fresh base and trade prices typed before a target is saved (exalts). */
let draftPrice: { base?: number; buy?: number } = {};
const draftKey = (t: { mods: { key?: string; match: string; maxTier?: number }[]; need?: number; pool?: string }) =>
  JSON.stringify([t.pool ?? '', t.mods.map((m) => [m.key ?? m.match, m.maxTier ?? null]), t.need ?? null]);

/** Ladder of a saved target modifier: by key, by exact text, then by words like the engine's search. */
function ladderOf(m: { key?: string; match: string; side?: string }): LadderInfo | undefined {
  const byKey = m.key ? S.ladders.find((l) => l.key === m.key) : undefined;
  if (byKey) return byKey;
  const sideOk = (l: LadderInfo) => !m.side || l.side === m.side;
  const exact = S.ladders.find((l) => l.label === m.match && sideOk(l));
  if (exact) return exact;
  const words = m.match.toLowerCase().replace(/[#+%]/g, ' ').split(/\s+/).filter(Boolean);
  return S.ladders.filter((l) => sideOk(l) && words.every((w) => l.label.toLowerCase().includes(w))).sort((a, b) => a.label.length - b.label.length)[0];
}

/** Reloads the draft when the saved target changed (Plan it, the AI coach, an easier version). */
function syncDraft() {
  const t = S.cfg.target;
  if (!t || !S.ladders.length || (t.pool && t.pool !== S.a?.item?.pool)) return;
  const of = draftKey(t);
  if (of === S.draftOf) return;
  S.draft = t.mods.map((m) => {
    // A best-route requirement: "+# to maximum Life (T1-T3)" and its exact modifiers.
    const tt = m.ids?.length ? /^(.*?)\s*\((T\d+(?:-T\d+)?)\)$/.exec(m.match) : null;
    const l = ladderOf(tt ? { ...m, match: tt[1] } : m), tierList = l?.tierList ?? [];
    const all = tierList.length || 1;
    if (m.ids?.length) {
      const one = l && l.label === (tt?.[1] ?? m.match);
      return {
        key: one ? l.key : m.key, match: tt?.[1] ?? m.match, side: l?.side ?? m.side ?? '', tierList: one ? tierList : [], ids: m.ids,
        maxTier: one && tt ? Math.min(Number(/(\d+)$/.exec(tt[2])![1]), all) : all, tiers: tt?.[2],
      };
    }
    return { key: l?.key ?? m.key, match: l?.label ?? m.match, side: l?.side ?? m.side ?? '', maxTier: Math.min(m.maxTier ?? all, all), tierList };
  });
  S.draftNeed = t.need && t.need < t.mods.length ? t.need : undefined;
  draftPrice = { base: t.basePrice, buy: t.buyPrice };
  S.draftOf = of;
  S.draftBase = draftKey(draftSpec());
}

function draftSpec(): TargetSpec {
  const n = S.draft.length, need = S.draftNeed && S.draftNeed < n ? S.draftNeed : undefined;
  return {
    name: targetName(S.draft.map((d) => d.match), need), pool: S.a?.item?.pool, need, basePrice: draftPrice.base, buyPrice: draftPrice.buy,
    mods: S.draft.map((d) => (d.ids
      ? { match: d.tiers ? `${d.match} (${d.tiers})` : d.match, key: d.key, side: (d.side || undefined) as 'prefix' | undefined, ids: d.ids }
      : { match: d.match, key: d.key, side: (d.side || undefined) as 'prefix' | undefined, maxTier: d.tierList.length > 1 && d.maxTier < d.tierList.length ? d.maxTier : undefined })),
  };
}
const draftDirty = () => (S.cfg.target ? draftKey(draftSpec()) !== S.draftBase : S.draft.length > 0);

/** Forgets the draft, its prices and the target it came from: nothing carries over to the next target. */
function resetDraft() {
  S.draft = []; S.draftNeed = undefined; S.draftOf = ''; S.draftBase = ''; draftPrice = {};
}
function clearTarget() {
  resetDraft();
  if (S.cfg.target) void setConfig({ target: undefined }); else renderTab();
}

/** Prices that belong to the target: saved at once when a target exists, else kept for "Plan it". */
function setDraftPrice(k: 'base' | 'buy', v: number | undefined) {
  draftPrice = { ...draftPrice, [k]: v };
  const t = S.cfg.target;
  if (t) void setConfig({ target: { ...t, [k === 'base' ? 'basePrice' : 'buyPrice']: v } });
}

/** Modifier text with its value placeholders (#) dimmed. */
const hashy = (label: string) => label.split('#').flatMap((x, i) => (i ? [h('span', { class: 'hash' }, '#'), x] : [x]));
/** Prefix / suffix badge; a tick when the item already has the modifier. */
const sideBadge = (side: string, ok = false) => h('span', { class: `sbadge ${ok ? 'ok' : ''}`, title: ok ? t('On the item') : t(side === 'prefix' ? 'Prefixes' : 'Suffixes') }, ok ? glyph('check', 12) : side === 'prefix' ? 'P' : 'S');

function draftRow(d: DraftMod, i: number, ilvl: number, status?: string) {
  const L = d.tierList.length;
  const tier = (k: number) => d.tierList[k - 1];
  const opt = (k: number) => `${k === 1 ? 'T1' : k === L ? t('Any tier') : `T1-T${k}`}${tier(k).min ? ` · ${tier(k).min}+` : ''}${tier(k).level > ilvl ? ` · ${t('ilvl {n}', { n: tier(k).level })}` : ''}`;
  const low = L > 0 && tier(d.maxTier).level > ilvl;
  const ok = status === 'ok' || status === 'locked';
  return h('div', { class: `treq ${ok ? 'ok' : ''}`, title: status && STATUS_TEXT[status] ? t(STATUS_TEXT[status]) : '' },
    sideBadge(d.side, ok),
    h('span', { class: 'treq-l' }, hashy(d.match), low ? h('div', { class: 'sub bad' }, t('Needs item level {n}. This item is {i}.', { n: tier(d.maxTier).level, i: ilvl })) : null),
    L > 1
      // A new tier makes it a plain ladder requirement: its exact modifiers go.
      ? h('select', { title: t('Worst tier you accept, and its lowest roll'), onchange: (e: Event) => { d.maxTier = Number((e.target as HTMLSelectElement).value); d.ids = undefined; d.tiers = undefined; renderTab(); } },
        Array.from({ length: L }, (_, k) => h('option', { value: k + 1, selected: k + 1 === d.maxTier }, opt(k + 1))))
      : h('span', { class: 'faint tier-one' }, d.tiers ?? (L ? 'T1' : t('any tier'))),
    iconBtn('x', t('Remove'), () => { S.draft.splice(i, 1); renderTab(); }, 'ghost'));
}

/** Adds the modifiers already on the item, each at its current tier or better. */
function addFromItem() {
  for (const m of S.a?.item?.mods ?? []) {
    if (!m.key || m.unrevealed || S.draft.length >= 6 || S.draft.some((d) => d.key === m.key)) continue;
    const l = S.ladders.find((x) => x.key === m.key);
    if (!l) continue;
    const L = l.tierList.length;
    S.draft.push({ key: l.key, match: l.label, side: l.side, maxTier: L ? Math.min(L, m.tier ?? L) : 1, tierList: l.tierList });
  }
  renderTab();
}

function targetTab() {
  if (!S.a?.ok || !S.a.item) return h('div', { class: 'hint' }, t('Copy an item first: the target is built for that item class.'));
  const a = S.a, it = a.item!, tgt = S.cfg.target;
  const f = S.ladderFilter.toLowerCase();
  const picked = new Set(S.draft.map((d) => d.key ?? d.match));
  const odds = oddsByLadder();
  let avail = S.ladders.filter((l) => !picked.has(l.key) && !picked.has(l.label) && (!S.pick.side || l.side === S.pick.side) && (!f || l.label.toLowerCase().includes(f)));
  if (S.pick.sort === 'odds') avail = [...avail].sort((x, y) => (odds.get(oddsKey(y.key))?.p ?? -1) - (odds.get(oddsKey(x.key))?.p ?? -1));
  const cap = /jewel/i.test(it.pool) ? 2 : 3;
  const n = S.draft.length, nP = S.draft.filter((d) => d.side === 'prefix').length, nS = n - nP;
  const need = S.draftNeed && S.draftNeed < n ? S.draftNeed : n;
  const over = need === n && (nP > cap || nS > cap);
  const dirty = draftDirty();
  // Status of each modifier on this item, from the last plan (same order as the saved target).
  const status = !dirty && tgt ? a.plan?.status ?? [] : [];
  const unit = priceUnit();
  const numIn = (value: number | undefined, ph: string, set: (v: number | undefined) => void, step = 1) => h('input', {
    type: 'number', min: 0, step, value: value ?? '', placeholder: ph,
    onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; set(v === '' || !(Number(v) > 0) ? undefined : Number(v)); },
  });
  const buyIn = draftPrice.buy == null ? undefined : unit === 'div' ? Math.round((draftPrice.buy / divEx()) * 10) / 10 : Math.round(draftPrice.buy);
  const fromItem = it.mods.some((m) => m.key && !m.unrevealed && !picked.has(m.key));
  const count = (k: number, label: string, title: string) => h('span', { class: `count ${k > cap ? 'bad' : ''}`, title }, `${label} ${k}/${cap}`);
  const segBtn = (v: '' | 'prefix' | 'suffix', label: string) => h('button', { class: S.pick.side === v ? 'on' : '', onclick: () => { S.pick.side = v; renderTab(); } }, label);
  return [
    tgt?.pool && tgt.pool !== it.pool ? h('div', { class: 'notice' }, t('Your saved target is for another item type. Clear it, or copy an item of that type.')) : null,
    // ---- the target and its plan
    h('div', { class: 'card next tcard' },
      h('div', { class: 'thead' },
        h('span', { class: 'card-k' }, t('My target')),
        n ? [count(nP, 'P', t('Prefixes')), count(nS, 'S', t('Suffixes'))] : null,
        h('span', { style: 'flex:1' }),
        fromItem ? h('button', { class: 'btn sm', disabled: !S.ladders.length, title: t('Add the modifiers already on this item, at their tier or better'), onclick: addFromItem }, t('From this item')) : null,
        tgt || n ? h('button', { class: 'btn sm ghost', onclick: clearTarget }, t('Clear')) : null),
      n ? h('div', { class: 'tmods' }, S.draft.map((d, i) => draftRow(d, i, it.ilvl, status[i]?.status)))
        : h('div', { class: 'tempty' }, t('Pick the modifiers your finished item needs. Omenry finds the cheapest way and shows each click.')),
      over ? h('div', { class: 'sub bad' }, t('An item has {c} prefixes and {c} suffixes at most. Remove one, or set Need to any {k}.', { c: cap, k: n - 1 })) : null,
      n || tgt ? h('div', { class: 'tactions' },
        n >= 2 ? h('label', { class: 'need' }, t('Need'),
          h('select', { onchange: (e: Event) => { const v = Number((e.target as HTMLSelectElement).value); S.draftNeed = v >= n ? undefined : v; renderTab(); } },
            Array.from({ length: n }, (_, k) => n - k).map((k) => h('option', { value: k, selected: k === need }, k === n ? t('All {n}', { n }) : t('Any {k} of {n}', { k, n }))))) : null,
        dirty || !tgt
          ? h('button', { class: 'btn primary', disabled: !n || over, onclick: () => void setConfig({ target: draftSpec() }) }, t(tgt ? 'Update plan' : 'Plan it'))
          : stat('good', 'check', t('Planned'), ''),
        h('span', { class: 'tcur' }, S.cfg.allowed == null ? t('Any currency. ') : t('Your {n} currencies. ', { n: S.cfg.allowed.length }),
          h('button', { class: 'linkish', onclick: () => void openPicker() }, t(S.cfg.allowed == null ? 'Choose mine' : 'Change')))) : null,
      tgt && !dirty ? planCard(a.plan, a.planPending, true) : null,
      h('details', { class: 'tprices', open: S.tPrices, ontoggle: (e: Event) => { S.tPrices = (e.target as HTMLDetailsElement).open; reportRect(); } },
        h('summary', {}, t('Prices (optional)')),
        h('div', { class: 'tprice-grid' },
          h('label', { title: t('What a fresh base of this type costs you. Used when the plan says to start over.') }, t('Fresh base')),
          h('span', { class: 'tprice-in' }, numIn(draftPrice.base, '1', (v) => setDraftPrice('base', v)), h('span', { class: 'faint' }, 'ex')),
          h('label', { title: t('What the finished item costs on trade. Optional: compares crafting with buying.') }, t('Buy price')),
          h('span', { class: 'tprice-in' }, numIn(buyIn, t('optional'), (v) => setDraftPrice('buy', v == null ? undefined : unit === 'div' ? v * divEx() : v), unit === 'div' ? 0.1 : 10),
            h('select', { title: t('Unit'), onchange: (e: Event) => void setConfig({ budgetUnit: (e.target as HTMLSelectElement).value as 'ex' | 'div' }) },
              h('option', { value: 'ex', selected: unit === 'ex' }, t('exalts')), h('option', { value: 'div', selected: unit === 'div' }, t('divines'))))))),
    // ---- every modifier this item class can get, with its odds
    h('h4', {}, t('Add a modifier'), h('span', { class: 'h4-n' }, String(avail.length))),
    h('div', { class: 'tpick-bar' },
      h('input', { type: 'text', placeholder: t('Search (spirit, minion, life…)'), value: S.ladderFilter, oninput: (e: Event) => { S.ladderFilter = (e.target as HTMLInputElement).value; renderTabKeepFocus(); } }),
      h('div', { class: 'seg' }, segBtn('', t('All')), segBtn('prefix', 'P'), segBtn('suffix', 'S')),
      h('button', { class: `chip sm ${S.pick.sort === 'odds' ? 'on' : ''}`, title: t('Most likely first: chance the next random modifier (Exalted Orb) is this one'), onclick: () => { S.pick.sort = S.pick.sort === 'odds' ? 'az' : 'odds'; renderTab(); } }, t('Likely first'))),
    h('div', { class: 'list' }, (S.pick.all ? avail : avail.slice(0, f ? 80 : 3)).map((l) => {
      const o = odds.get(oddsKey(l.key)), top = o?.tiers[0];
      return h('div', {
        class: 'pick', onclick: () => {
          if (S.draft.length >= 6) { toast(t('Six modifiers at most.')); return; }
          const tl = l.tierList ?? [];
          const first = tl.findIndex((x) => x.level <= it.ilvl) + 1; // best tier this item level can roll (0: none)
          S.draft.push({ key: l.key, match: l.label, side: l.side, maxTier: tl.length ? Math.min(tl.length, first ? first + 1 : tl.length) : 1, tierList: tl });
          renderTab();
        },
      }, sideBadge(l.side),
      h('span', { class: 'pick-l' }, hashy(l.label), l.desecrated ? h('span', { class: 'flag desecrated' }, ` ${t('desecrated')}`) : null,
        l.bloodforged?.length ? h('span', { class: 'flag fractured', title: l.bloodforged.join(', ') }, ` ${t('Bloodforged')}`) : null),
      o ? h('span', { class: 'pick-odds', title: `${t('Chance the next random modifier (Exalted Orb, no omen) is this one')}${top ? `\n${t('Best tier here')}: T${top.tier} · ${oneIn(top.p)}` : ''}${o.known ? '' : `\n${t('Weight unknown, estimated')}`}` }, oneIn(o.p), o.known ? '' : '?') : h('span'),
      h('span', { class: 'pick-t' }, l.tierList?.length > 1 ? t('{n} tiers', { n: l.tierList.length }) : ''),
      h('span', { class: 'pick-add' }, glyph('plus', 13)));
    })),
    !f && (S.pick.all || avail.length > 3) ? h('button', { class: 'more', onclick: () => { S.pick.all = !S.pick.all; renderTab(); } },
      S.pick.all ? t('Show fewer') : t('Show {n} more', { n: avail.length - 3 })) : null,
    !S.ladders.length ? h('div', { class: 'hint' }, h('span', { class: 'spin' }), t(' Loading modifiers…')) : null,
    a.warnings.length ? h('div', { class: 'hint' }, a.warnings.slice(0, 3).map(tr).join(' · ')) : null,
  ];
}
const shortName = (label: string) => label.split(' / ')[0].replace(/[#%+]/g, '').replace(/^\s*(to|of)\s+/i, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');
// The saved name stays in English (it is data); tr() shows the "Any N: " prefix in the panel language.
const targetName = (labels: string[], need?: number) => `${need && need < labels.length ? `Any ${need}: ` : ''}${labels.map(shortName).join(' + ')}`.slice(0, 60);

// ---------- currency stacks: market value and live exchange offers (like Exiled Exchange 2) ----------
const hasCurrency = () => !!S.a?.ok && !!S.a.currency;
async function runExchange(fresh = false) {
  if (!hasCurrency()) return;
  // Results land in this stack's state: another copy meanwhile has its own.
  const st = S.exch;
  st.busy = true; st.error = ''; rerenderCurrency();
  try { const r = await api.exchangeCheck(fresh); if (S.exch === st) st.result = r; } catch (e) { st.error = errText(e); }
  st.busy = false;
  if (S.exch === st) rerenderCurrency();
}
function rerenderCurrency() { renderCards(); renderBody(); reportRect(); }
const currencyKey = (c: CurrencyView) => `${c.name}|${c.league}|${c.tradeLeague}|${c.copy}`;
/** A unit price: divines from one divine (not for the Divine Orb itself: its price in exalts is the point), whole exalts
 *  from 10, else up to two significant digits (0.05 ex). */
function unitMoney(n: number, size = 16) {
  const div = S.a?.currency?.name === CUR_NAMES.divine ? 0 : S.exch.result?.divineInEx || S.prices?.divineInEx || 0;
  if (div && n >= div) return money(Math.round((n / div) * 10) / 10, 'divine', size);
  const amount = n >= 10 ? Math.round(n) : n >= 1 ? Math.round(n * 10) / 10 : Number(n.toPrecision(2));
  return h('span', { class: 'money', title: CUR_NAMES.exalted }, h('b', {}, String(amount)), icon(CUR_NAMES.exalted, size));
}
function currencyCards(c: CurrencyView) {
  const card = (cls: string, k: string, v: Kids, s: Kids, title = '', onclick?: () => void) =>
    h('div', { class: `kcard ${cls} ${onclick ? 'click' : ''}`, title, onclick }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('div', { class: 's' }, s));
  const x = S.exch, r = x.result;
  const kids: HTMLElement[] = [
    card('price', t('Market value'), c.each != null ? unitMoney(c.each, 22) : '—', c.each != null ? t('each · Currency Exchange') : t('no Currency Exchange price'),
      c.each != null ? t('What players paid on the in-game Currency Exchange ({l}).', { l: c.league }) : ''),
  ];
  if (c.stack > 1 && c.each != null) kids.push(card('price', t('Stack of {n}', { n: c.stack.toLocaleString(loc()) }), unitMoney(c.each * c.stack, 22), t('at market value')));
  kids.push(x.busy ? card('price busy', t('Exchange'), h('span', { class: 'spin lg' }), t('Checking…'))
    : x.error ? card('price err', t('Exchange'), '—', h('span', { class: 'bad' }, t('Error')), tr(x.error))
    : r?.cheapestEx != null ? card('price', t('Exchange'), unitMoney(r.cheapestEx, 22),
      r.typicalEx != null && r.typicalEx > r.cheapestEx * 1.05 ? [t('cheapest · typical '), unitMoney(r.typicalEx, 12)] : t('cheapest offer'),
      t('Cheapest live offer on the official currency exchange. Typical: the middle of the ten cheapest.'))
    : r ? card('price p-trash', t('Exchange'), '—', t('no offer online'))
    : card('price none', t('Exchange'), h('button', { class: 'btn primary sm', onclick: () => void runExchange() }, t('Check')), t('trade site')));
  return kids;
}
/** The cheapest live offers on the official exchange. */
function exchangeCard(c: CurrencyView) {
  const x = S.exch, r = x.result;
  // The ratio only says more than the unit price for bulk offers ("1 ex : 20") or another currency than exalts.
  const ratio = !!r?.offers.some((o) => o.get !== 1 || o.currency !== 'exalted');
  return h('div', { class: 'card' },
    h('div', { class: 'col-head' },
      h('span', { class: 'col-title' }, t('Currency exchange')),
      h('button', { class: `chip sm ${autoPrice() ? 'on' : ''}`, title: t('Price check as soon as an item is copied'), onclick: () => void setConfig({ autoPrice: !autoPrice() }) }, t('Auto')),
      h('span', { style: 'flex:1' }),
      r?.url ? iconBtn('ext', t('Open on trade site'), () => api.openExternal(r.url)) : null,
      h('button', { class: `btn ${r ? '' : 'primary'}`, disabled: x.busy, onclick: () => void runExchange(true), title: t('Official trade site, read only: one exchange search per check, rate limits respected.') },
        x.busy ? h('span', { class: 'spin' }) : null, t(x.busy ? 'Searching…' : r ? 'Search again' : 'Check'))),
    x.error ? h('div', { class: 'notice' }, tr(x.error)) : null,
    r?.warning ? h('div', { class: 'hint' }, tr(r.warning)) : null,
    r && !r.offers.length ? h('div', { class: 'hint' }, t('Nobody online sells {n} right now.', { n: c.name })) : null,
    r?.offers.length ? [
      h('table', { class: 'offers' },
        h('tr', {}, h('th', {}, t('Each')), ratio ? h('th', {}, t('Ratio')) : null, h('th', { class: 'num' }, t('Stock')), h('th', { class: 'num' }, t('Listed'))),
        r.offers.map((o) => h('tr', {},
          h('td', {}, o.unitEx != null ? unitMoney(o.unitEx, 15) : h('span', { class: 'faint' }, '?')),
          ratio ? h('td', { class: 'faint' }, money(o.pay, o.currency, 15), ` : ${o.get.toLocaleString(loc())}`) : null,
          h('td', { class: 'num' }, o.stock.toLocaleString(loc())),
          h('td', { class: 'num faint' }, o.indexed ? age(o.indexed) : '')))),
      h('div', { class: 'tfoot' }, t('{n} offers online, cheapest first.', { n: r.total.toLocaleString(loc()) })),
    ] : null,
    null);
}

// ---------- price check ----------
async function runPrice(fresh = false) {
  if (!S.a?.ok) return;
  // Results land in this item's price state: another item copied meanwhile has its own.
  const st = S.price;
  st.busy = true; st.error = ''; rerenderPrice();
  try {
    if (!st.filters) st.filters = (await api.priceFilters()) ?? undefined;
    if (st.filters && S.price === st) { st.result = await api.priceCheck(st.filters, fresh); st.dirty = false; }
  } catch (e) { st.error = errText(e); }
  st.busy = false;
  if (S.price === st) rerenderPrice();
}
function rerenderPrice() { renderPrice(); renderCards(); reportRect(); }
/** Same item (name, base, item level, quality, state and modifiers): a re-analysis after a setting change keeps its
 *  price check. White bases all share their name and have no modifiers, hence the rest. */
function sameItemAs(a?: Analysis, b?: Analysis) {
  if (a?.trade || b?.trade) return !!a?.trade && JSON.stringify(a.trade) === JSON.stringify(b?.trade);
  const x = a?.item, y = b?.item;
  return !!x && !!y && x.name === y.name && x.base === y.base && x.ilvl === y.ilvl && x.quality === y.quality && x.corrupted === y.corrupted
    && x.rarity === y.rarity && JSON.stringify(x.mods) === JSON.stringify(y.mods);
}
const autoPrice = () => S.cfg.autoPrice ?? true;

const CUR_NAMES: Record<string, string> = {
  exalted: 'Exalted Orb', divine: 'Divine Orb', chaos: 'Chaos Orb', regal: 'Regal Orb', alch: 'Orb of Alchemy', annul: 'Orb of Annulment',
  vaal: 'Vaal Orb', aug: 'Orb of Augmentation', transmute: 'Orb of Transmutation',
};
function money(amount: number, currency: string, size = 16) {
  const n = CUR_NAMES[currency] ?? S.price.result?.currencies?.[currency];
  return h('span', { class: 'money', title: n ?? currency }, h('b', {}, amount % 1 ? amount.toFixed(1) : String(amount)), n ? icon(n, size) : h('span', { class: 'faint' }, ` ${currency}`));
}
const divRate = () => S.price.result?.divineInEx || S.prices?.divineInEx || 0;
const inEx = (ex: number, size: number) => money(ex >= 10 ? Math.round(ex) : Math.round(ex * 10) / 10, 'exalted', size);
const inDiv = (ex: number, div: number, size: number) => money(Math.round((ex / div) * 10) / 10, 'divine', size);
function exMoney(ex: number, size = 16) {
  const div = divRate();
  return div && ex >= div ? inDiv(ex, div, size) : inEx(ex, size);
}
/** Both ends in one unit: "120 ex – 1 div" reads as a range going down. Divines from half a divine at the low end,
 *  else exalts; each end in its own unit only when the high one is 10 div or more. */
function exRange(low: number, high: number, size = 13) {
  if (low === high) return exMoney(low, size);
  const div = divRate();
  const end = (ex: number) => !div ? inEx(ex, size) : low >= div / 2 ? inDiv(ex, div, size) : high >= div * 10 ? exMoney(ex, size) : inEx(ex, size);
  return h('span', { class: 'money-range' }, end(low), '–', end(high));
}
const age = (iso: string) => { const m = (Date.now() - Date.parse(iso)) / 60000; return m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} ${t('d')}`; };

function renderPrice() {
  const el = $('price');
  if (!priceable()) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  keepFocus(el, () => fill(el, priceColumn()));
}

/** The price column: verdict, the filters the search used (editable), the cheapest listings. */
function priceColumn() {
  const p = S.price, r = p.result, f = p.filters;
  const changed = () => { p.dirty = true; keepFocus($('price'), () => fill($('price'), priceColumn())); };
  const numIn = (x: { min?: number }, fk: string, step = 1) => h('input', {
    type: 'number', step, value: x.min ?? '', placeholder: 'min', 'data-fk': fk, class: 'pf-min',
    onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; x.min = v === '' ? undefined : Number(v); changed(); },
  });
  const check = (x: { enabled: boolean }) => h('input', { type: 'checkbox', class: 'tgl', checked: x.enabled, onchange: (e: Event) => { x.enabled = (e.target as HTMLInputElement).checked; changed(); } });
  const row = (x: { enabled: boolean }, label: Kids, tail: Child, title = '', cls = '') => h('label', { class: `pf ${x.enabled ? 'on' : ''} ${cls}`, title }, check(x), h('span', { class: 'pf-txt' }, label), tail ?? h('span'));
  const KIND_SHORT: Record<string, string> = { implicit: 'imp', rune: 'rune', enchant: 'ench', pseudo: 'Σ', fractured: 'frac', desecrated: 'des', crafted: 'craft' };
  const statRow = (st: StatFilter) => row(st,
    [st.text, st.tier ? h('span', { class: `tier t${st.tier}` }, ` T${st.tier}`) : null, st.kind !== 'explicit' ? h('span', { class: 'kind', title: tr(st.kind) }, KIND_SHORT[st.kind] ?? tr(st.kind)) : null],
    st.min != null || st.max == null ? numIn(st, st.id) : h('span', { class: 'faint pf-min' }, `≤ ${st.max}`), tr(st.note ?? ''), `k-${st.kind}`);
  const rangeRow = (label: string, x: RangeToggle, fk: string) => row(x, label, numIn(x, fk));
  const conf: Record<string, string> = { high: 'high confidence', medium: 'medium confidence', low: 'low confidence' };
  const nOn = f ? f.stats.filter((s) => s.enabled).length : 0;
  const search = h('button', {
    class: `btn ${p.dirty || !r ? 'primary' : ''} ${p.dirty ? 'pulse' : ''}`, disabled: p.busy, onclick: () => void runPrice(true),
    title: t('Official trade site, read only: one search and one or two fetches per check, rate limits respected.'),
  }, p.busy ? h('span', { class: 'spin' }) : null, t(p.busy ? 'Searching…' : p.dirty ? 'Search with these filters' : r ? 'Search again' : 'Check'));
  return [
    h('div', { class: 'col-head' },
      h('span', { class: 'col-title' }, t('Price')),
      h('button', { class: `chip sm ${autoPrice() ? 'on' : ''}`, title: t('Price check as soon as an item is copied'), onclick: () => void setConfig({ autoPrice: !autoPrice() }) }, t('Auto')),
      h('span', { style: 'flex:1' }),
      r?.url ? iconBtn('ext', t('Open on trade site'), () => api.openExternal(r.url)) : null,
      search),
    r ? h('div', { class: `price-hero p-${r.verdict.kind} ${r.verdict.loosen ? 'loosen' : ''}`, title: tr(r.verdict.text) },
      h('div', { class: 'ph-main' },
        h('div', { class: 'ph-k', title: r.verdict.listAt ? t('A bit under the cheapest real listing, to sell fast.') : '' }, t(r.verdict.listAt ? 'List at' : VERDICT_WORD[r.verdict.kind] ?? 'Price')),
        h('div', { class: 'ph-v' }, r.verdict.listAt ? money(r.verdict.listAt.amount, r.verdict.listAt.currency, 26) : r.estimate ? exMoney(r.estimate.median, 26) : '—')),
      h('div', { class: 'ph-stats' },
        r.estimate ? [
          h('div', { title: t('Middle asking price of the 5 cheapest real listings.') }, h('span', {}, t('median')), h('b', {}, exMoney(r.estimate.median, 14))),
          h('div', { title: t('Cheapest to 5th cheapest real listing. Price fixers, a seller’s other copies and old listings are left out: see Cheapest listings.') },
            h('span', {}, t('range')), h('b', {}, exRange(r.estimate.low, r.estimate.high, 13))),
        ] : null,
        h('div', { title: t('Items the trade site finds with these filters.') }, h('span', {}, t('listed')), h('b', {}, r.total.toLocaleString(loc()),
          r.estimate ? h('i', { class: `dot c-${r.estimate.confidence}`, title: conf[r.estimate.confidence] ? t(conf[r.estimate.confidence]) : r.estimate.confidence }) : null)))) : null,
    r?.verdict.loosen ? h('div', { class: 'hint warn' }, t('Few results: untick a filter or lower a minimum, then search again.')) : null,
    r?.warning ? h('div', { class: 'hint' }, tr(r.warning)) : null,
    p.error ? h('div', { class: 'notice' }, tr(p.error)) : null,
    f ? [
      f.stats.length ? [h('h4', {}, t('Modifiers'), h('span', { class: 'h4-n' }, `${nOn}/${f.stats.length}`)), h('div', { class: 'pfs' }, f.stats.map(statRow))] : null,
      h('h4', { title: f.summary ? tr(f.summary) : '' }, t('Search for')),
      h('div', { class: 'pfs' },
        f.item.name ? row(f.item.name, f.item.name.value, h('span', { class: 'pf-tag' }, t('name'))) : null,
        f.item.category ? h('div', { class: 'pf on pf-seg' },
          h('div', { class: 'seg wide' },
            h('button', { class: f.item.baseType.enabled ? 'on' : '', title: t('Base: {b}', { b: f.item.baseType.value }), onclick: () => { f.item.baseType.enabled = true; f.item.category!.enabled = false; changed(); } }, f.item.baseType.value || '?'),
            h('button', { class: f.item.category.enabled ? 'on' : '', title: t('Any base of this class'), onclick: () => { f.item.baseType.enabled = false; f.item.category!.enabled = true; changed(); } }, t('Any {c}', { c: f.item.category.label }))),
          h('span', { class: 'pf-tag' }, t('base')))
          : row(f.item.baseType, f.item.baseType.value || '?', h('span', { class: 'pf-tag' }, t('base')), t('Base: {b}', { b: f.item.baseType.value })),
        row(f.item.corrupted, t(f.item.corrupted.value ? 'Corrupted only' : 'Not corrupted'), null),
        f.item.fractured ? row(f.item.fractured, t('fractured'), null) : null),
      (() => {
        // Item properties (DPS, defences) and ranges: the ticked ones in view, the rest folded away.
        const rows: [{ enabled: boolean }, () => HTMLElement][] = [
          ...f.item.props.map((pr) => [pr, () => row(pr, pr.text, numIn(pr, `prop:${pr.id}`, 0.1))] as [{ enabled: boolean }, () => HTMLElement]),
          [f.item.ilvl, () => rangeRow(t('Item level'), f.item.ilvl, 'ilvl')], [f.item.quality, () => rangeRow(t('Quality'), f.item.quality, 'quality')],
          [f.item.sockets, () => rangeRow(t('Rune sockets'), f.item.sockets, 'sockets')],
        ];
        const on = rows.filter(([x]) => x.enabled), off = rows.filter(([x]) => !x.enabled);
        return [
          on.length ? h('div', { class: 'pfs' }, on.map(([, el]) => el())) : null,
          off.length ? h('details', { class: 'more-f', open: p.more, ontoggle: (e: Event) => { p.more = (e.target as HTMLDetailsElement).open; reportRect(); } },
            h('summary', {}, t('More filters ({n})', { n: off.length })), h('div', { class: 'pfs' }, off.map(([, el]) => el()))) : null,
        ];
      })(),
    ] : null,
    r?.listings.length ? h('details', { class: 'listings', open: p.listings, ontoggle: (e: Event) => { p.listings = (e.target as HTMLDetailsElement).open; reportRect(); } },
      h('summary', {}, t('Cheapest listings ({n} of {m})', { n: r.listings.length, m: r.total.toLocaleString(loc()) })),
      h('table', {}, r.listings.map((l) => h('tr', { class: l.ignored ? 'missing' : '', title: l.ignored ? t('Not counted: {why}', { why: tr(l.ignored) }) : (l.mods ?? []).join('\n') },
        h('td', {}, money(l.amount, l.currency, 15)),
        h('td', { class: 'num faint' }, l.ex != null ? `${num(l.ex)} ex` : ''),
        h('td', { class: 'num faint' }, age(l.indexed)),
        h('td', { class: 'faint' }, l.ignored ? t('not counted') : l.instantBuyout ? t('instant buyout') : l.online ? t('online') : ''))))) : null,
  ];
}

function spendBlock() {
  const sp = S.spend;
  if (!S.a?.ok) return null;
  return h('div', {},
    h('div', { class: 'row' }, t('Spend up to'), h('input', { type: 'number', value: S.cfg.spendBudget, min: 1, onchange: (e: Event) => void setConfig({ spendBudget: Number((e.target as HTMLInputElement).value) || 30 }) }), 'ex',
      h('button', { class: 'btn primary', disabled: S.spending, onclick: () => void doSpend() }, t(S.spending ? 'Simulating…' : 'Simulate'))),
    sp ? [
      h('div', {}, t('From {f} {u}: typical result ', { f: num(sp.from), u: sp.unit }), h('b', { class: 'good' }, num(sp.p50)), t(' (unlucky {a}, lucky {b})', { a: num(sp.p10), b: num(sp.p90) })),
      sp.firstSteps.length ? h('div', { class: 'sub' }, t('Usually starts with: {s}', { s: sp.firstSteps.map(tr).join(' → ') })) : null,
      h('div', { class: 'uses' }, h('span', { class: 'sub' }, t('Uses on average:')),
        Object.entries(sp.used).filter(([, v]) => v > 0.05).map(([k, v]) => h('span', { class: 'cur-wrap' }, icon(k, 22), h('b', { class: 'cur-n' }, v.toFixed(1))))),
    ] : h('div', { class: 'hint' }, t('Plays your ticked currencies greedily, many times, to show a typical result.')));
}

/** First run: ask which currencies to use. */
function currencyBanner() {
  if (Array.isArray(S.cfg.allowed)) return null;
  // Until currencies are ticked, every move counts as available (even a 25 ex omen). Leveling: one click to the basic orbs.
  const leveling = !S.a?.item || S.a.item.ilvl < 65;
  return h('div', { class: 'card banner', title: t('Tick it once; advice then sticks to it.') },
    glyph('sliders', 16), h('b', { class: 'grow' }, t('Which currency do you use?')),
    h('div', { class: 'row' },
      h('button', { class: `btn ${leveling ? 'primary' : ''}`, title: t('Transmutation, Augmentation, Regal, Alchemy, Exalted and Chaos orbs'), onclick: () => void useStarter() }, t('Leveling')),
      h('button', { class: `btn ${leveling ? '' : 'primary'}`, onclick: () => void openPicker() }, t('Choose'))));
}
async function useStarter() {
  if (!S.catalog) { try { S.catalog = await api.catalog(); } catch (e) { toast(errText(e)); return; } }
  await setConfig({ allowed: [...S.catalog.starter] });
}

// ---------- currency picker (modal) ----------
async function openPicker() {
  S.picker = { open: true, filter: '' };
  if (!S.catalog) { try { S.catalog = await api.catalog(); } catch (e) { toast(errText(e)); S.picker.open = false; return; } }
  renderPicker();
}
function closePicker() { saveAllowed(); S.picker.open = false; renderPicker(); }
// Ticks are saved 350 ms after the last one; until then a config from main must not undo them.
let saveTimer = 0, unsavedAllowed: string[] | undefined;
function saveAllowed() {
  clearTimeout(saveTimer);
  const allowed = unsavedAllowed;
  if (!allowed) return;
  unsavedAllowed = undefined;
  void setConfig({ allowed });
}
const keepUnsaved = (c: Config): Config => (unsavedAllowed ? { ...c, allowed: unsavedAllowed } : c);
function setAllowed(next: Set<string>) {
  unsavedAllowed = [...next];
  S.cfg = { ...S.cfg, allowed: unsavedAllowed };
  renderPicker(); renderHead();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveAllowed, 350);
}
function renderPicker() {
  const m = $('modal');
  if (!S.picker.open || !S.catalog) { m.hidden = true; m.replaceChildren(); return; }
  m.hidden = false;
  const sel = allowedSet();
  const f = S.picker.filter.toLowerCase();
  const names = (ids: RegExp) => S.catalog!.groups.filter((g) => ids.test(g.id)).flatMap((g) => g.items.map((i) => i.name));
  const presets: [string, string[]][] = [
    ['Leveling', S.catalog.starter],
    ['+ essences', [...S.catalog.starter, ...names(/^essences$/)]],
    ['All orbs', names(/orbs$/)],
    ['Everything', names(/./)],
    ['None', []],
  ];
  fill(m, h('div', { class: 'modal-box', onclick: (e: Event) => e.stopPropagation() },
    h('div', { class: 'modal-head' },
      h('div', {}, h('div', { class: 'big' }, t('My crafting currency')), h('div', { class: 'sub' }, t('{n} ticked · saved automatically · advice only uses these', { n: sel.size }))),
      h('button', { class: 'btn primary', onclick: closePicker }, t('Done'))),
    h('div', { class: 'row' }, presets.map(([label, list]) => h('button', { class: 'chip', onclick: () => setAllowed(new Set(list)) }, t(label))),
      h('input', { type: 'text', placeholder: t('Search…'), value: S.picker.filter, style: 'flex:1;min-width:90px', oninput: (e: Event) => { S.picker.filter = (e.target as HTMLInputElement).value; renderPickerKeepFocus(); } })),
    h('div', { class: 'modal-scroll' }, S.catalog.groups.map((g) => {
      const items = g.items.filter((i) => !f || i.name.toLowerCase().includes(f));
      if (!items.length) return null;
      const on = items.filter((i) => sel.has(i.name)).length;
      return h('div', { class: 'cur-group' },
        h('div', { class: 'cur-group-head' }, h('span', {}, tr(g.label), h('span', { class: 'faint' }, ` ${on}/${items.length}`)),
          h('button', { class: 'linkish', onclick: () => { const n = new Set(sel); const allOn = on === items.length; items.forEach((i) => (allOn ? n.delete(i.name) : n.add(i.name))); setAllowed(n); } }, t(on === items.length ? 'untick all' : 'tick all'))),
        h('div', { class: 'cur-grid' }, items.map((i) => h('button', {
          class: `cur-tile ${sel.has(i.name) ? 'on' : ''}`, title: `${i.name} · ${ex(i.ex, i.estimate)}`,
          onclick: () => { const n = new Set(sel); if (n.has(i.name)) n.delete(i.name); else n.add(i.name); setAllowed(n); },
        }, icon(i.name, 40), h('span', { class: 'cur-check' }, glyph('check', 11)), h('span', { class: 'cur-name' }, shortCur(i.name)), h('span', { class: 'cur-price' }, ex(i.ex, i.estimate))))));
    }))));
}
function renderPickerKeepFocus() {
  const pos = (document.activeElement as HTMLInputElement | null)?.selectionStart;
  renderPicker();
  const el = $('modal').querySelector<HTMLInputElement>('input[type=text]');
  if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); }
}
const shortCur = (n: string) => n.replace(/^Omen of (the )?/, '').replace(/Orb of /, '').replace(/ Orb$/, '').replace(/Transmutation/, 'Transmute').replace(/Augmentation/, 'Augment')
  .replace(/Essence of (the )?/, 'Ess. ').replace(/^Perfect /, 'Perf. ').replace(/^Greater /, 'Gr. ').replace(/^Lesser /, 'L. ');

async function doSpend() {
  S.spending = true; renderTab();
  try { S.spend = (await api.spend()) ?? undefined; } catch (e) { toast(errText(e)); }
  S.spending = false; renderTab();
}

const QUICK_ASKS = ['Keep crafting or sell?', 'What is it worth?', 'Explain the next move', 'Cheapest way to finish?'];
/** The coach: a chat about the copied item (attached to the next message whenever it changes). */
function aiTab() {
  if (!S.cfg.aiEnabled) return h('div', { class: 'hint' }, t('The AI coach is off (Settings).'));
  const c = S.ai, item = hasItem() ? S.a!.item!.name || S.a!.item!.base : '';
  const input = h('textarea', {
    rows: 2, placeholder: t('Ask the coach…'), value: c.draft,
    oninput: (e: Event) => { c.draft = (e.target as HTMLTextAreaElement).value; },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void doChat(); } },
  });
  const ask = (q: string) => { c.draft = t(q); void doChat(); };
  return h('div', { class: 'chat' },
    h('div', { class: 'chat-log', id: 'chat-log' },
      !c.msgs.length && !c.busy ? h('div', { class: 'chat-empty' },
        h('div', { class: 'chat-hi', title: t('The copied item is attached; the coach searches trade, poe2db and the wiki.') }, glyph('chat', 18), t('Ask about this item')),
        item ? h('div', { class: 'qasks' }, QUICK_ASKS.map((q) => h('button', { class: 'qask', onclick: () => ask(q) }, t(q)))) : null) : null,
      c.msgs.map((m) => h('div', { class: `msg ${m.role}${m.error ? ' err' : ''}` },
        m.item ? h('div', { class: 'msg-item' }, glyph('crosshair', 11), m.item) : null,
        h('div', { class: 'msg-text' }, m.role === 'assistant' && !m.error ? rich(m.text) : tr(m.text)))),
      c.busy ? h('div', { class: 'msg assistant' }, h('div', { class: 'msg-text', id: 'chat-live' }, rich(c.live)),
        h('div', { class: 'msg-status', id: 'chat-status' }, h('span', { class: 'spin' }), ` ${tr(c.status || 'starting')}…`)) : null),
    h('div', { class: 'chat-row' }, input,
      c.busy ? iconBtn('stop', t('Stop'), () => api.aiCancel(), 'send') : iconBtn('send', t('Send'), () => void doChat(), 'send primary')),
    h('div', { class: 'chat-bar' },
      h('span', { class: `chat-att ${item ? '' : 'faint'}` }, glyph('crosshair', 12), item || t('No item: copy one in game.')),
      c.msgs.length || c.busy ? iconBtn('plus', t('New chat'), () => { api.aiChatNew(); c.live = ''; }) : null));
}

/** The coach's answers: bullets, headings, **bold**, `code` and links (trade, wiki), built as elements (never HTML). */
function rich(text: string): HTMLElement[] {
  return text.split('\n').map((line) => {
    const bullet = /^\s*[-*•]\s+/.test(line), head = /^#{1,4}\s+/.test(line);
    const body = line.replace(/^\s*[-*•]\s+/, '').replace(/^#{1,4}\s+/, '');
    const parts: Kids[] = [];
    // A link ends before the punctuation that closes its sentence.
    for (const seg of body.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)>\]]*[^\s)>\].,;:!?'"])/)) {
      if (!seg) continue;
      if (/^\*\*.+\*\*$/.test(seg)) parts.push(h('b', {}, seg.slice(2, -2)));
      else if (/^`.+`$/.test(seg)) parts.push(h('code', {}, seg.slice(1, -1)));
      else if (/^https?:\/\//.test(seg)) parts.push(h('button', { class: 'linkish', title: seg, onclick: () => api.openExternal(seg) }, seg.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40) + (seg.length > 48 ? '…' : '')));
      else parts.push(seg);
    }
    return h('div', { class: bullet ? 'md-li' : head ? 'md-h' : line.trim() ? 'md-p' : 'md-gap' }, ...parts);
  });
}

const scrollChat = () => { const el = document.getElementById('chat-log'); if (el) el.scrollTop = el.scrollHeight; };

async function doChat() {
  const c = S.ai;
  if (c.busy) return;
  const msg = c.draft;
  c.draft = ''; c.busy = true; c.live = ''; c.status = 'starting';
  renderTabKeepFocus(); scrollChat();
  try { c.msgs = await api.aiChat(msg); } catch (e) { toast(errText(e)); }
  c.busy = false; c.live = '';
  if (S.tab === 'ai') { renderTabKeepFocus(); scrollChat(); }
}

/** Settings: short labels in two columns of sections, the explanations in tooltips. */
function settingsTab() {
  const c = S.cfg;
  const row = (label: string, control: Kids, tip = '') => h('div', { class: 'srow', title: tip }, h('label', {}, label), control);
  const text = (key: keyof Config, ph = '') => h('input', { type: 'text', value: String(c[key] ?? ''), placeholder: ph, onchange: (e: Event) => void setConfig({ [key]: (e.target as HTMLInputElement).value.trim() } as Partial<Config>) });
  const check = (key: keyof Config, label: string, tip = '') => h('label', { class: 'scheck', title: tip }, h('span', {}, label),
    h('input', { type: 'checkbox', class: 'sw', checked: !!c[key], onchange: (e: Event) => void setConfig({ [key]: (e.target as HTMLInputElement).checked } as Partial<Config>) }));
  const select = <K extends keyof Config>(key: K, options: [string, string][], cur: string) => h('select', { onchange: (e: Event) => void setConfig({ [key]: (e.target as HTMLSelectElement).value } as Partial<Config>) },
    options.map(([v, l]) => h('option', { value: v, selected: cur === v }, l)));
  const sect = (title: string, ...kids: Kids[]) => h('section', { class: 'ssect' }, h('h4', {}, title), ...kids);
  const p = S.prices;
  return h('div', { class: 'settings' },
    sect(t('General'),
      row(t('Language'), select('lang', LANGS.map((l) => [l.id, l.id === 'auto' ? t('Auto') : l.label]), c.lang ?? 'auto'), t('Item and modifier names stay in English, as the game copies them.')),
      row(t('League'), text('league', t('current league (auto)'))),
      keyField('copyKey', t('Copy item key'), 'Ctrl+Alt+C'),
      keyField('overlayKey', t('Show/hide key'), 'Shift+Space'),
      keyField('stashKey', t('Stash values key'), 'Ctrl+Alt+V'),
      row(t('Game window'), text('windowTitle', 'Path of Exile 2'))),
    sect(t('Crafting'),
      row(t('My attacks'), select('attackKind', [['any', t('Any (no trap levels)')], ['projectile', t('Projectile')], ['melee', t('Melee')], ['trap', t('Traps')]], c.attackKind ?? 'any'),
        t('Skill levels of another kind count for nothing in the grade and the best route.')),
      check('marketCheck', t('Value crafts on trade prices'), t('The best route prices what its outcomes sell for (a few trade searches per kind of item, at most 30 an hour, kept 3 hours): it says when to stop and sell, and when buying beats crafting. Off: crafts are valued on your budget.')),
      check('allowDesecration', t('Desecration (bones)')),
      check('allowFracture', t('Fracturing Orbs')),
      check('allowReforge', t('Reforging (Forgemarks, Bloodvials)'))),
    sect(t('AI coach'),
      check('aiEnabled', t('On (your local claude)')),
      row(t('Model'), select('aiModel', ['haiku', 'sonnet', 'opus'].map((m) => [m, m]), c.aiModel)),
      row(t('claude path'), text('claudePath', 'auto'))),
    sect(t('Runic Remnant'),
      check('remnantWatch', t('Price the combinations'), t('While the game has focus, a small capture of its left half a few times a second spots the panel; the rewards are read with the Windows OCR and priced.')),
      row(t('Reroll under'), h('span', { class: 'sunit' }, h('input', { type: 'number', min: 0, step: 1, value: String(c.remnantMinEx ?? 10), onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (v >= 0) void setConfig({ remnantMinEx: v }); } }), 'ex'),
        t('A Remnant of 5 runes or fewer without a good purple rune nor a reward worth this much says reroll.')),
      row(t('Pick by'), select('remnantPick', [['runes', t('Runes')], ['price', t('Price only')]], c.remnantPick === 'price' ? 'price' : 'runes'),
        t('Runes: a reward of 3 div or more first, else an Opulent row, else the best runes (Power, Death, Bond, then Time, Oath, Rebirth). Price only: the most valuable reward.')),
      check('remnantRunes', t("Show each recipe's runes"))),
    sect(t('Well of Souls'),
      check('wellWatch', t('Rate the offered modifiers'), t('Each option gets its tier and roll; the one that adds most to the item is framed. Copy the item before you reveal it to judge on that item.')),
      h('h4', {}, t('Prices')),
      h('div', { class: 'srow' }, h('span', { class: 'faint', title: p && p.count ? `Currency Exchange · ${p.league} · ${t('{n} items', { n: p.count })}` : '' },
        p && p.count ? `1 div = ${Math.round(p.divineInEx)} ex · ${new Date(p.updated).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })}` : t('Estimated prices (live ones not loaded yet).')),
        h('button', { class: 'btn sm', onclick: () => void api.refreshPrices().then(() => toast(t('Prices refreshed'))) }, t('Refresh'))),
      h('h4', {}, t('Updates')),
      updateBlock()),
    h('div', { class: 'sfoot faint', title: t('The tool only reads the item you copy, once per key press. It never clicks in the game and never reads its memory. It reads the screen only to spot and read the panels the game cannot copy: the Runic Remnant and the Well of Souls, and once per press of the stash key. With a custom copy key, it presses Ctrl+Alt+C once for you: one action of yours, one result.') },
      t('Fair play: reads, never clicks.')));
}

// Key fields: click, then press the key. Backspace restores the default.
const KEY_CODES: Record<string, string> = { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: String.fromCharCode(92), Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Space: 'Space', Tab: 'Tab', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
function accelerator(e: KeyboardEvent): string | undefined {
  const c = e.code;
  const k = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^F\d{1,2}$/.test(c) ? c : /^Numpad\d$/.test(c) ? `num${c.slice(6)}` : KEY_CODES[c];
  if (!k) return undefined; // a modifier alone: wait for the main key
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', k].filter(Boolean).join('+');
}
function isNativeCopy(k: string) { return /^ctrl\+(alt\+)?c$/i.test(k.replace(/\s+/g, '')); }
const KEYS = ['copyKey', 'overlayKey', 'stashKey'] as const;
function keyField(key: typeof KEYS[number], label: string, def: string) {
  const shown = () => S.cfg[key] || def;
  const tip = key === 'copyKey' && !isNativeCopy(shown()) ? t('Each press of {k} makes Omenry press Ctrl+Alt+C once in the game. Backspace on the field: back to Ctrl+Alt+C.', { k: shown() }) : [key === 'stashKey' ? t('With a stash tab open, writes on each stack what it is worth on the Currency Exchange.') : '', t('Click, then press the new key. Backspace: default.')].filter(Boolean).join(' ');
  return h('div', { class: 'srow', title: tip }, h('label', {}, label),
    h('input', {
      type: 'text', readonly: true, class: 'key-input', value: shown(),
      onfocus: (e: Event) => { (e.target as HTMLInputElement).value = t('Press a key…'); },
      onblur: (e: Event) => { (e.target as HTMLInputElement).value = shown(); },
      onkeydown: (e: KeyboardEvent) => {
        e.preventDefault();
        const el = e.target as HTMLInputElement;
        if (e.key === 'Backspace' || e.key === 'Delete') { void setConfig({ [key]: def }); el.blur(); return; }
        const acc = accelerator(e);
        if (!acc) return;
        if (key === 'copyKey' && !isNativeCopy(acc) && /Shift/.test(acc)) { toast(t('Use a copy key without Shift: F-keys, Ctrl+key or Alt+key.')); return; }
        if (KEYS.some((k) => k !== key && S.cfg[k] === acc)) { toast(t('{k} is already another key.', { k: acc })); return; }
        void setConfig({ [key]: acc }); el.blur();
      },
    }));
}

function updateBlock() {
  const u = S.update;
  if (!u) return h('div', { class: 'hint' }, t('Version unknown.'));
  const v = u.current;
  const line = {
    disabled: t('Version {v} · not installed with the setup, so updates are off.', { v }),
    idle: t('Version {v}.', { v }),
    checking: t('Version {v} · checking for updates…', { v }),
    latest: t('Version {v} · up to date.', { v }),
    downloading: `${t('Version {v} · downloading {n}', { v, n: u.next ?? t('update') })}${u.percent ? ` (${pctS(String(u.percent))})` : ''}…`,
    ready: t('Version {v} is ready. It installs when you quit.', { v: u.next ?? '' }),
    error: `${t('Version {v}', { v })} · ${u.error ? tr(u.error) : t('update check failed')}`,
  }[u.status];
  return h('div', { class: 'srow' },
    h('span', { class: 'faint', title: S.dataPatch ? t('Game data: patch {p}.', { p: S.dataPatch }) : '' }, line),
    u.status === 'ready' ? h('button', { class: 'btn sm primary', onclick: () => api.installUpdate() }, t('Restart and update'))
      : u.status !== 'disabled' ? h('button', { class: 'btn sm', disabled: u.status === 'checking' || u.status === 'downloading', onclick: () => void api.checkUpdate() }, t('Check now')) : null);
}

function renderFoot() {
  const p = S.prices;
  const u = S.update;
  const showKey = S.cfg.overlayKey || 'Shift+Space';
  fill($('foot'),
    h('span', {}, S.mode === 'overlay' ? (S.attached ? (S.interactive ? t('Move off the panel or Esc: back to game') : t('Rest the mouse here to click · {k}', { k: showKey })) : t('Waiting for the game window…')) : t('Standalone window')),
    u?.status === 'ready'
      ? h('button', { class: 'foot-update', title: t('Restart now to install {v}', { v: u.next ?? '' }), onclick: () => api.installUpdate() }, t('Update {v} ready · restart', { v: u.next ?? '' }))
      : h('span', {}, p?.count ? t('{l} prices', { l: p.league }) : t('est. prices'), S.a?.ms ? ` · ${S.a.ms} ms` : ''));
}

/** Everything, but the coach's chat is redrawn only for another item (its "Item:" line), keeping what is typed, the
 *  focus and the scroll: plan progress and price updates come every few seconds while the player writes. */
function renderKeepChat(itemChanged: boolean) {
  if (S.tab !== 'ai') { render(); return; }
  document.body.classList.toggle('standalone', S.mode === 'standalone');
  $('panel').classList.toggle('passive', S.mode === 'overlay' && !S.interactive);
  $('panel').classList.toggle('has-item', priceable());
  renderHead(); renderCards(); renderBody(); renderTabs(); renderPrice(); renderFoot();
  if (itemChanged && !S.ai.busy) { renderTabKeepFocus(); scrollChat(); }
  reportRect();
}

function renderTabKeepFocus() {
  const act = document.activeElement as HTMLInputElement | null;
  const ph = act?.placeholder, pos = act?.selectionStart;
  renderTab();
  if (ph) { const el = $('tab').querySelector<HTMLInputElement>(`[placeholder="${CSS.escape(ph)}"]`); if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); } }
}

/** A new plan for the same item, on the Target tab: redraw the tab so the plan and the ticks show. While one of its
 *  fields has focus (an open tier list, a price being typed), redrawing would close or reset it, so only the plan
 *  block is swapped. */
function refreshTargetPlan() {
  const tab = $('tab'), act = document.activeElement;
  if (!(act instanceof HTMLSelectElement || act instanceof HTMLInputElement) || !tab.contains(act)) { renderTab(); return; }
  const old = tab.querySelector('.tplan');
  if (old && S.cfg.target && S.a) old.replaceWith(planCard(S.a.plan, S.a.planPending, true));
}

// ---------- actions ----------
async function setConfig(p: Partial<Config>) {
  const hadTarget = !!S.cfg.target;
  try { S.cfg = keepUnsaved(await api.setConfig(p)); } catch (e) { toast(errText(e)); }
  if ('lang' in p) applyLang();
  if (hadTarget && !S.cfg.target) resetDraft(); // a goal chip replaced the target
  syncDraft();
  if ('target' in p && p.target && S.tab !== 'target') openTab('target'); else render();
}
const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': /, '').replace(/^\w*Error: /, '');
let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast'); el.textContent = tr(msg); el.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { el.hidden = true; }, 4000);
}

// ---------- marks over the game ----------
// What the screen scanners read in the game (main/screen-watch.ts), written next to it: one layer per scanner.
const layers = new Map<string, MarkLayer>();
function renderMarks(layer: MarkLayer) {
  if (layer.marks.length) layers.set(layer.id, layer); else layers.delete(layer.id);
  drawMarks();
}
function drawMarks() {
  const el = $('marks');
  const image = [...layers.values()].find((l) => l.image)?.image;
  el.hidden = !layers.size;
  el.classList.toggle('test', !!image);
  el.style.backgroundImage = image ? `url("${image}")` : '';
  fill(el, [...layers.values()].map((l) => l.marks.map(mark)));
}
const px = (n: number) => `${Math.round(n)}px`;
function mark(m: Mark): HTMLElement {
  switch (m.kind) {
    case 'frame':
      return h('div', { class: `mk-frame ${m.tone}`, style: `left:${px(m.box.x)};top:${px(m.box.y)};width:${px(m.box.w)};height:${px(m.box.h)}` });
    case 'tag':
      return h('div', { class: `mk-tag ${m.tone}`, style: `left:${px(m.x)};top:${px(m.y)}` },
        m.parts.map((p) => h(p.style === 'value' ? 'b' : 'span', { class: p.tier ? `mk-rune t-${p.tier.toLowerCase()}` : p.style ? `mk-${p.style}` : '' }, p.text)));
    case 'sign':
      return h('div', { class: `mk-sign ${m.tone}`, style: `left:${px(m.x)};top:${px(m.y)}` },
        h('div', { class: 'mk-sign-title' }, m.title), m.text ? h('div', { class: 'mk-sign-text' }, m.text) : null);
    case 'price':
      return h('div', { class: 'mk-price', style: `left:${px(m.x)};top:${px(m.y)}` }, m.text, icon(m.icon, 18));
  }
}

// ---------- panel position (overlay) ----------
const POS_KEY = 'omenry.panelPos';
function placePanel() {
  if (S.mode !== 'overlay') return;
  const p = $('panel');
  let pos: { x: number; y: number } | null = null;
  try { pos = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null'); } catch { pos = null; }
  const x = pos ? pos.x : Math.round(window.innerWidth * 0.36), y = pos ? pos.y : 70;
  p.style.left = `${Math.max(0, Math.min(x, window.innerWidth - 120))}px`;
  p.style.top = `${Math.max(0, Math.min(y, window.innerHeight - 80))}px`;
}
function reportRect() {
  if (S.mode !== 'overlay') return;
  const p = $('panel');
  if (p.hidden) { api.panelRect(null); return; }
  const r = p.getBoundingClientRect();
  api.panelRect({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
}
function enableDrag() {
  const head = $('drag');
  head.addEventListener('mousedown', (e) => {
    if (S.mode !== 'overlay' || (e.target as HTMLElement).closest('button')) return;
    const p = $('panel'), r = p.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    api.panelHold(true); // the rect main knows is stale until the drag ends
    const move = (ev: MouseEvent) => { p.style.left = `${Math.max(0, ev.clientX - dx)}px`; p.style.top = `${Math.max(0, ev.clientY - dy)}px`; };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: parseInt(p.style.left), y: parseInt(p.style.top) })); } catch { /* ignore */ }
      reportRect();
      api.panelHold(false);
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
}
function setVisible(v: boolean) {
  $('panel').hidden = !v;
  if (!v) api.focusGame();
  reportRect();
}

// A dropdown list can open outside the panel: keep the mouse until it closes. A click outside the panel gives the
// mouse back to the game, as when Shift+Space opened the panel with the cursor elsewhere.
function watchPointer() {
  if (S.mode !== 'overlay') return;
  const isSelect = (el: EventTarget | null) => el instanceof HTMLSelectElement;
  document.addEventListener('mousedown', (e) => {
    if (isSelect(e.target)) api.panelHold(true);
    else if (!(e.target as HTMLElement).closest('#panel, #toast')) api.focusGame();
  }, true);
  document.addEventListener('change', (e) => { if (isSelect(e.target)) api.panelHold(false); }, true);
  document.addEventListener('focusout', (e) => { if (isSelect(e.target)) api.panelHold(false); }, true);
}

// ---------- boot ----------
/** The panel language: the setting, or the system language with "auto". */
function applyLang() {
  setLang(pickLang(S.cfg.lang, navigator.languages));
  document.documentElement.lang = getLang();
}

async function boot() {
  const st = await api.getState();
  S.mode = st.mode; S.cfg = st.config; S.a = st.analysis; S.ai.msgs = st.chat ?? []; S.prices = st.prices; S.interactive = st.interactive; S.attached = !!st.attached; S.icons = st.icons ?? {}; S.update = st.update; S.dataPatch = st.dataPatch;
  applyLang();
  // Overlay: shown only when main says so (a copy, the overlay key, the tray), never by an analysis on its own: prices
  // refreshed or a setting changed analyse the item again in the background.
  $('panel').hidden = S.mode === 'overlay';
  placePanel(); enableDrag();
  $('btn-close').onclick = () => (S.mode === 'overlay' ? setVisible(false) : window.close());
  $('btn-cur').onclick = () => (S.picker.open ? closePicker() : void openPicker());
  $('modal').onclick = () => closePicker();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picker.open) closePicker(); });
  watchPointer();
  api.onAnalysis((a) => {
    // A currency stack shows over the item and leaves its state alone: copying the item again finds its target draft,
    // price check and coach answer. A new copy, or another league, checks the exchange again.
    if (a.ok && a.currency) {
      const same = !!S.a?.currency && currencyKey(S.a.currency) === currencyKey(a.currency);
      if (S.a?.item || S.a?.trade) S.itemA = S.a;
      S.a = a;
      if (!same) { S.exch = { result: undefined, busy: false, error: '' }; if (autoPrice()) queueMicrotask(() => void runExchange()); }
      renderKeepChat(false);
      return;
    }
    const fromCurrency = !!S.a?.currency;
    const prev = fromCurrency ? S.itemA : S.a;
    S.itemA = undefined;
    const newItem = !prev?.item || !a.item || prev.item.base !== a.item.base || prev.item.pool !== a.item.pool;
    const sameItem = sameItemAs(prev, a);
    // While a plan is recomputed (budget or target change), keep showing the last one for this item.
    if (a.planPending && !a.plan && sameItem && prev?.plan) a = { ...a, plan: prev.plan };
    S.a = a; if (newItem) { S.ladders = []; if (!S.cfg.target) resetDraft(); if (S.tab === 'target') void loadLadders(); }
    // Another item, even on the same base: its simulation and coach answer belong to the old one.
    if (!sameItem) S.spend = undefined;
    if (!sameItem) { S.price = { filters: undefined, result: undefined, busy: false, error: '', dirty: false, listings: S.price.listings, more: S.price.more }; if (a.ok && (a.item || a.trade) && autoPrice()) queueMicrotask(() => void runPrice()); }
    if (sameItem && S.tab === 'target' && !fromCurrency) { renderHead(); renderCards(); renderBody(); renderPrice(); refreshTargetPlan(); renderFoot(); reportRect(); } else renderKeepChat(!sameItem);
  });
  api.onConfig((c) => { const had = !!S.cfg.target; S.cfg = keepUnsaved(c); applyLang(); if (had && !c.target) resetDraft(); syncDraft(); render(); });
  api.onToast(toast);
  api.onPanel((p) => { setVisible(p.visible); render(); });
  api.onInteractive((v) => { S.interactive = v; render(); });
  api.onAttached((v) => { S.attached = v; renderFoot(); });
  // New prices: an open currency picker swaps its catalog in place, else it would close on the next tick.
  api.onPrices((p) => { S.prices = p; if (S.picker.open) void api.catalog().then((c) => { S.catalog = c; renderPicker(); }, () => undefined); else S.catalog = undefined; render(); });
  // Overlay: Esc, or a click away from the panel (main sees both, in the game or on the panel). Esc closes the currency
  // picker first; a click away leaves an open picker alone (its own backdrop closes it).
  api.onDismiss((why) => {
    if (S.picker.open) { if (why === 'escape') closePicker(); return; }
    if (S.mode === 'overlay' && !$('panel').hidden) setVisible(false);
  });
  api.onMarks(renderMarks);
  // Standalone test of the marks on a screenshot: a click closes it.
  $('marks').onclick = () => { layers.clear(); drawMarks(); };
  api.onAiDelta((d) => {
    S.ai.live += d;
    const el = document.getElementById('chat-live');
    if (el) { el.replaceChildren(...rich(S.ai.live)); scrollChat(); }
  });
  api.onAiChat((msgs) => { S.ai.msgs = msgs; if (S.tab === 'ai') { renderTabKeepFocus(); scrollChat(); } });
  api.onUpdate((u) => { S.update = u; renderFoot(); if (S.tab === 'settings') renderTab(); });
  api.onAiStatus((s) => { S.ai.status = s; const el = document.getElementById('chat-status'); if (el) el.replaceChildren(h('span', { class: 'spin' }), ` ${tr(s)}…`); });
  new ResizeObserver(() => reportRect()).observe($('panel'));
  window.addEventListener('resize', () => { placePanel(); reportRect(); });
  // Standalone: paste an item with Ctrl+V anywhere.
  window.addEventListener('paste', (e) => { const txt = e.clipboardData?.getData('text') ?? ''; if (/^(Item Class|Rarity):/m.test(txt)) void api.analyzeText(txt); });
  render();
  if (priceable() && autoPrice()) void runPrice();
  if (hasCurrency() && autoPrice()) void runExchange();
}
void boot();
