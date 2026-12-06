// The panel: shows what to click next for the copied item, with odds, a target planner, currency and the AI coach.
import type { Analysis, CatalogView, Config, OptionView, PlanView, SpendView, UpdateStatus } from '../shared/types.ts';
import type { PriceCheckFilters, PriceCheckResult, StatFilter, PropFilter, RangeToggle } from '../shared/trade-types.ts';

interface Api {
  getState(): Promise<{ config: Config; analysis?: Analysis; mode: 'overlay' | 'standalone'; goals: GoalInfo[]; prices: PriceInfo; interactive: boolean; icons: Record<string, string>; update?: UpdateStatus }>;
  catalog(): Promise<CatalogView>;
  setConfig(p: Partial<Config>): Promise<Config>;
  analyzeText(t: string): Promise<void>;
  spend(): Promise<SpendView | null>;
  refreshPrices(): Promise<void>;
  priceFilters(): Promise<PriceCheckFilters | null>;
  priceCheck(f: PriceCheckFilters, fresh?: boolean): Promise<PriceCheckResult>;
  ladders(): Promise<LadderInfo[]>;
  aiGoal(wish: string): Promise<{ note: string; kind: string; errors?: string[] }>;
  aiExplain(q: string): Promise<string>;
  aiCancel(): void;
  focusGame(): void;
  panelRect(r: { x: number; y: number; width: number; height: number } | null): void;
  openExternal(url: string): void;
  checkUpdate(): Promise<UpdateStatus | undefined>;
  installUpdate(): void;
  onAnalysis(cb: (a: Analysis & { planPending?: boolean }) => void): void;
  onConfig(cb: (c: Config) => void): void;
  onToast(cb: (t: string) => void): void;
  onPanel(cb: (p: { visible: boolean }) => void): void;
  onInteractive(cb: (v: boolean) => void): void;
  onAttached(cb: (v: boolean) => void): void;
  onPrices(cb: (p: PriceInfo) => void): void;
  onAiDelta(cb: (t: string) => void): void;
  onAiStatus(cb: (s: string) => void): void;
  onUpdate(cb: (s: UpdateStatus) => void): void;
}
interface GoalInfo { id: string; label: string; unit: string; description?: string }
interface PriceInfo { league: string; updated: string; divineInEx: number; count: number }
interface LadderInfo { key: string; side: string; label: string; tiers: number; desecrated: boolean; example: string }

const api = (window as unknown as { api: Api }).api;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Tab = 'options' | 'price' | 'odds' | 'target' | 'ai' | 'settings';
const S = {
  mode: 'overlay' as 'overlay' | 'standalone',
  cfg: undefined as unknown as Config,
  a: undefined as (Analysis & { planPending?: boolean }) | undefined,
  goals: [] as GoalInfo[],
  prices: undefined as PriceInfo | undefined,
  interactive: false,
  attached: false,
  tab: 'options' as Tab,
  ladders: [] as LadderInfo[],
  ladderFilter: '',
  draft: [] as { match: string; side: string; maxTier: number; tiers: number }[],
  spend: undefined as SpendView | undefined,
  spending: false,
  ai: { out: '', status: '', busy: false, note: '', wish: '', q: '' },
  oddsFilter: '',
  allMoves: false,
  price: { filters: undefined as PriceCheckFilters | undefined, result: undefined as PriceCheckResult | undefined, busy: false, error: '', dirty: false },
  icons: {} as Record<string, string>,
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
const pct = (p: number) => (p >= 0.995 ? '100%' : p >= 0.1 ? `${Math.round(p * 100)}%` : p >= 0.001 ? `${(p * 100).toFixed(1)}%` : p > 0 ? '<0.1%' : '0%');
const oneIn = (p: number) => (p > 0 && p < 0.5 ? `1 in ${p > 0.01 ? (1 / p).toFixed(0) : Math.round(1 / p).toLocaleString()}` : pct(p));
function ex(n: number, est = false) {
  if (!isFinite(n)) return '—';
  const div = S.prices?.divineInEx || 0;
  const s = div && n >= div ? `${(n / div).toFixed(n / div >= 10 ? 0 : 1)} div` : `${n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(0) : n.toFixed(1)} ex`;
  return est ? `~${s}` : s;
}
const num = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1));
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
const allowedSet = () => new Set(S.cfg.allowed ?? []);
const missingOf = (items: string[]) => (Array.isArray(S.cfg.allowed) ? new Set(items.filter((n) => !allowedSet().has(n))) : new Set<string>());

// ---------- render ----------
function render() {
  document.body.classList.toggle('standalone', S.mode === 'standalone');
  $('panel').classList.toggle('passive', S.mode === 'overlay' && !S.interactive);
  renderHead();
  renderGoals();
  renderBody();
  renderTabs();
  renderTab();
  renderFoot();
  reportRect();
}

function renderHead() {
  const it = S.a?.item;
  $('drag').className = `head ${it ? `r-${it.rarity}` : ''}`;
  $('item-name').textContent = it ? it.name || it.base : 'PoE2 Crafter';
  $('item-sub').textContent = it
    ? `${it.name && it.name !== it.base ? `${it.base} · ` : ''}item level ${it.ilvl}${it.quality ? ` · quality ${it.quality}%` : ''}${it.corrupted ? ' · corrupted' : ''}`
    : 'Hover an item in game and press Ctrl+Alt+C';
  const g = S.a?.grade, gEl = $('grade');
  gEl.hidden = !g;
  if (g) { gEl.className = `grade g-${g.tier}`; gEl.textContent = g.tier; gEl.title = `Grade ${g.tier}: ${g.verdict}`; }
  const n = S.cfg.allowed?.length;
  fill($('btn-cur'), icon('Exalted Orb', 16), h('span', {}, n == null ? 'Currency' : `${n} currencies`));
}

function renderGoals() {
  const cur = S.cfg.target ? 'target' : S.cfg.goalId;
  const short: Record<string, string> = { 'attack-dps': 'Attack', spell: 'Spell', minion: 'Minion', 'life-res': 'Life & res', defences: 'Defences' };
  const chips: [string, string][] = [['auto', 'Auto'], ...S.goals.map((g) => [g.id, short[g.id] ?? g.label] as [string, string])];
  if (S.cfg.customGoal) chips.push(['custom', S.cfg.customGoal.label]);
  if (S.cfg.target) chips.push(['target', `Target: ${S.cfg.target.name ?? 'my item'}`]);
  fill($('goals'), chips.map(([id, label]) => h('button', {
    class: `chip ${cur === id ? 'on' : ''}`,
    title: id === 'target' ? 'Planning toward your target item' : S.goals.find((g) => g.id === id)?.description ?? '',
    onclick: () => {
      if (id === 'target') { S.tab = 'target'; render(); return; }
      void setConfig({ goalId: id, target: undefined });
    },
  }, label)));
}

function renderBody() {
  const a = S.a, body = $('body');
  if (!a) {
    fill(body, h('div', { class: 'card' },
      h('div', { class: 'big' }, 'Ready'),
      h('div', { class: 'line' }, '1. In game, hover the item you want to craft and press Ctrl+Alt+C.'),
      h('div', { class: 'line' }, '2. Read the next move here, use it in game, then Ctrl+Alt+C again.'),
      h('div', { class: 'sub' }, S.mode === 'overlay' ? 'Shift+Space shows or hides this panel; rest the mouse on it to click.' : 'Or paste an item here with Ctrl+V.')),
      currencyBanner());
    return;
  }
  if (!a.ok) { fill(body, h('div', { class: 'notice' }, a.error ?? 'Cannot read this item.')); return; }
  const kids: HTMLElement[] = [];
  const banner = currencyBanner();
  if (banner) kids.push(banner);
  const v = verdictStrip(a);
  if (v) kids.push(v);
  if (S.cfg.target) kids.push(planCard(a.plan, a.planPending));
  else kids.push(adviceCard(a));
  kids.push(modsCard(a));
  if (a.warnings.length) kids.push(h('div', { class: 'hint' }, a.warnings.slice(0, 3).join(' · ')));
  fill(body, kids);
}

/** Keep or sell: the grade of the item, and the price check result when there is one. */
function verdictStrip(a: Analysis) {
  const g = a.grade;
  if (!g) return null;
  const tierText: Record<string, string> = { S: 'Top item', A: 'Strong item', B: 'Decent item', C: 'Weak item' };
  return h('div', { class: `verdict ${g.tier === 'C' ? 'trash' : g.tier === 'S' ? 'valuable' : ''}` },
    h('div', { class: 'v-main' },
      h('div', { class: 'v-title' }, `${tierText[g.tier]} · ${S.price.result?.verdict.text ?? g.verdict}`),
      h('div', { class: 'v-why' }, [g.goal.label, ...g.reasons].join(' · ')),
      priceLine()),
    h('div', { class: 'sub', style: 'text-align:right;white-space:nowrap', title: 'Compared with a perfect item of this base (item level 82)' },
      h('b', {}, `${Math.round(g.score * 100)}%`), ' of perfect', g.levelScore > g.score + 0.1 ? h('div', {}, `${Math.round(g.levelScore * 100)}% for its level`) : null));
}

function adviceCard(a: Analysis) {
  const adv = a.advice, unit = a.goal?.unit ?? 'pts';
  // Weapons show the tooltip DPS; the goal score adds skill levels and attack bonuses on top.
  const worth = a.dps && a.score != null && Math.abs(a.score - a.dps.total) > a.dps.total * 0.02;
  const score = h('div', { class: 'score' },
    h('span', { class: 'muted' }, a.dps ? 'DPS' : a.goal?.label ?? ''),
    h('b', {}, a.dps ? num(a.dps.total) : a.score != null ? num(a.score) : '—'), a.dps ? null : h('span', { class: 'muted' }, unit),
    a.dps ? h('span', { class: 'faint' }, `${num(a.dps.phys)} phys + ${num(a.dps.ele)} ele · ${a.dps.aps.toFixed(2)} APS`) : null,
    worth ? h('span', { class: 'faint', title: 'DPS plus skill levels and attack bonuses, in DPS equivalents. Gains below use this.' }, `· worth ${num(a.score!)}`) : null);
  if (!adv) return h('div', { class: 'card next' }, score);
  const d = adv.doNow, w = adv.waitFor;
  return h('div', { class: 'card next' },
    score,
    h('div', { class: 'card-k', style: 'margin-top:8px' }, 'Next move'),
    d ? [
      h('div', { class: 'move' }, icons(d.items, 36), h('div', { class: 'big' }, d.label)),
      h('div', { class: 'line' },
        h('span', { class: d.gain > 0 ? 'good' : 'bad' }, `${sign(d.gain)} ${unit}`), ' on average · ',
        h('span', { class: 'good' }, `${pct(d.pBetter)} better`), ' · ',
        h('span', { class: d.pWorse > 0 ? 'bad' : 'muted' }, `${pct(d.pWorse)} worse`)),
      h('div', { class: 'sub' }, `Costs ${ex(d.cost, d.costEstimate)} · best case: ${d.best}${d.pWorse > 0 ? ` · worst case: ${d.worst}` : ''}`),
    ] : h('div', { class: 'big' }, adv.verdict),
    w ? h('div', { class: 'wait' },
      h('div', { class: 'card-k' }, 'Worth waiting for'),
      h('div', { class: 'move' }, icons(w.missing, 32), h('div', { class: 'big' }, `Get ${w.missing.join(' + ')}`)),
      h('div', { class: 'sub' }, `Then ${w.label}: ${sign(w.gain)} ${unit} on average (${pct(w.pBetter)} better) for ${ex(w.cost, w.costEstimate)}.`)) : null,
    qualityLine(a));
}

/** Cheap, guaranteed gain: raise quality to 20%. */
function qualityLine(a: Analysis) {
  const q = a.qualityTip;
  if (!q) return null;
  return h('div', { class: 'wait' },
    h('div', { class: 'move' }, icons(Array(Math.min(q.uses, 1)).fill(q.currency), 28),
      h('div', {}, h('span', { class: 'big' }, `${q.uses} × ${q.currency}`), h('div', { class: 'sub' }, `Quality to ${q.to}%: `, h('span', { class: 'good' }, `${sign(q.gain)} ${a.goal?.unit ?? ''}`), ', guaranteed and cheap.'))));
}

function planCard(p: PlanView | undefined, pending?: boolean) {
  if (!p) return h('div', { class: 'card next' }, h('div', { class: 'card-k' }, 'Target plan'), h('div', { class: 'line' }, pending ? h('span', {}, h('span', { class: 'spin' }), ' Planning the cheapest route…') : 'No plan yet.'));
  if (p.errors.length && !isFinite(p.expected)) return h('div', { class: 'card next' }, h('div', { class: 'notice' }, p.errors.join(' ')));
  if (p.done) return h('div', { class: 'card next' }, h('div', { class: 'big good' }, `Done: this item meets "${p.name}".`));
  const best = p.ranked[0];
  return h('div', { class: 'card next' },
    h('div', { class: 'card-k' }, `Target: ${p.name}`),
    h('div', { class: 'mods', style: 'margin:2px 0 6px' }, p.status.map((s) => {
      const ok = s.status === 'ok' || s.status === 'locked';
      return h('div', { class: 'mod', title: s.status }, h('span', { class: ok ? 'good' : 'faint' }, ok ? '✓' : '·'), h('span', { class: 'txt', style: ok ? '' : 'color:var(--muted)' }, s.label), h('span'));
    })),
    best ? [
      h('div', { class: 'card-k' }, 'Next move'),
      h('div', { class: 'move' }, best.items.length ? icons(best.items, 36) : null, h('div', { class: 'big' }, best.label)),
      h('div', { class: 'line' }, `Finishes it now: ${oneIn(best.pDone)} · gets closer: ${pct(best.pGain)} · loses progress: `, h('span', { class: best.pLoss > 0 ? 'bad' : 'muted' }, pct(best.pLoss))),
      h('div', { class: 'sub' }, `Expected cost to finish from here: ${ex(p.expected)} (from scratch: ${ex(p.fromScratch)}).`),
    ] : h('div', { class: 'line' }, 'No action helps from here.'),
    p.sim ? h('div', { class: 'sub' }, `Chance to finish within your ${ex(p.sim.budget)} budget: `, h('b', {}, pct(p.sim.pWithinBudget)), ` · median ${ex(p.sim.p50)} · bad luck (90%) ${ex(p.sim.p90)}`) : null,
    pending ? h('div', { class: 'sub' }, h('span', { class: 'spin' }), ' updating…') : null);
}

function modsCard(a: Analysis) {
  const it = a.item!;
  const row = (m: Analysis['item'] extends infer I ? I extends { mods: (infer M)[] } ? M : never : never) => h('div', {
    class: `mod ${m.req != null ? 'req' : ''} ${m.crafted ? 'crafted' : m.fractured ? 'fractured' : m.desecrated ? 'desecrated' : ''}`,
  },
    h('span', { class: 'side', title: m.side }, m.side === 'prefix' ? 'P' : m.side === 'suffix' ? 'S' : 'I'),
    h('span', { class: 'txt' }, m.label),
    h('span', { class: 'tags' },
      m.crafted ? h('span', { class: 'flag' }, 'crafted') : null,
      m.fractured ? h('span', { class: 'flag' }, 'fractured') : null,
      m.desecrated ? h('span', { class: 'flag' }, m.unrevealed ? 'veiled' : 'desecrated') : null,
      m.value ? h('span', { class: 'faint', title: `Worth for "${a.goal?.label ?? 'your goal'}"` }, `${num(m.value)}`) : null,
      m.tier ? h('span', { class: `tier t${m.tier}`, title: `Tier ${m.tier} of ${m.of}` }, `T${m.tier}`) : null));
  const pre = it.mods.filter((m) => m.side === 'prefix'), suf = it.mods.filter((m) => m.side === 'suffix');
  const open = (n: number, side: string) => (n > 0 && it.rarity !== 'normal' ? [h('div', { class: 'mod' }, h('span', { class: 'side' }, side), h('span', { class: 'empty-slot' }, `${n} open ${side === 'P' ? 'prefix' : 'suffix'}${n > 1 ? 'es' : ''}`), h('span'))] : []);
  const other = it.other ?? [];
  const sep = () => h('div', { class: 'sep' });
  return h('div', { class: 'mods' },
    other.length ? [...other.map((o) => h('div', { class: 'mod implicit' }, h('span', { class: 'side', title: o.kind }, o.kind === 'rune' ? 'R' : o.kind === 'enchant' ? 'E' : 'I'), h('span', { class: 'txt' }, o.label), h('span', { class: 'tags' }, h('span', { class: 'flag' }, o.kind)))), sep()] : null,
    pre.map(row), open(it.open.prefix, 'P'), pre.length || suf.length ? sep() : null, suf.map(row), open(it.open.suffix, 'S'));
}

const TABS: [Tab, string][] = [['options', 'Moves'], ['price', 'Price'], ['odds', 'Odds'], ['target', 'Target'], ['ai', 'AI coach'], ['settings', 'Settings']];
function renderTabs() {
  fill($('tabs'), TABS.map(([id, label]) => h('button', { class: S.tab === id ? 'on' : '', onclick: () => { S.tab = id; if (id === 'target') void loadLadders(); if (id === 'price' && !S.price.result && !S.price.busy) void runPrice(); render(); } }, label)));
}

function renderTab() {
  const el = $('tab');
  switch (S.tab) {
    case 'options': return fill(el, optionsTab());
    case 'price': return fill(el, priceTab());
    case 'odds': return fill(el, oddsTab());
    case 'target': return fill(el, targetTab());
    case 'ai': return fill(el, aiTab());
    case 'settings': return fill(el, settingsTab());
  }
}

function optionsTab() {
  if (S.cfg.target && S.a?.plan?.ranked.length) {
    const p = S.a.plan;
    return [h('table', {},
      h('tr', {}, h('th', {}, 'Move'), h('th', { class: 'num' }, 'Done now'), h('th', { class: 'num' }, 'Closer'), h('th', { class: 'num' }, 'Exp. cost')),
      p.ranked.map((r) => h('tr', { title: `${r.label}\nCosts ${ex(r.cost, r.costEstimate)} per use · ${pct(r.pLoss)} chance to lose progress` }, h('td', {}, h('div', { class: 'move sm' }, r.items.length ? icons(r.items, 20, missingOf(r.items)) : null, h('span', {}, r.label))), h('td', { class: 'num' }, oneIn(r.pDone)), h('td', { class: 'num' }, pct(r.pGain)), h('td', { class: 'num' }, ex(r.expected))))),
    p.approx.length ? h('div', { class: 'hint' }, p.approx.join(' ')) : null,
    h('div', { class: 'hint' }, `${p.states.toLocaleString()} states · ${(p.ms / 1000).toFixed(1)} s${p.truncated ? ' · search truncated' : ''}`)];
  }
  const all = S.a?.advice?.options ?? [];
  if (!all.length) return h('div', { class: 'hint' }, S.a ? 'No currency move changes this item.' : 'Copy an item first.');
  const unit = S.a?.goal?.unit ?? '';
  // Usable moves first; the rest only on demand, so the list stays short.
  const usable = all.filter((o) => o.have), other = all.filter((o) => !o.have);
  const shown = S.allMoves ? [...usable, ...other] : usable.slice(0, 8);
  const hidden = all.length - shown.length;
  return [h('table', {},
    h('tr', {}, h('th', {}, 'Move'), h('th', { class: 'num' }, `Avg ${unit}`), h('th', { class: 'num' }, 'Better'), h('th', { class: 'num' }, 'Cost')),
    shown.map((o: OptionView) => h('tr', { class: o.have ? '' : 'missing', title: `${o.label}\n${pct(o.pWorse)} chance to make it worse${o.missing.length ? `\nNot ticked: ${o.missing.join(', ')}` : ''}` },
      h('td', {}, h('div', { class: 'move sm' }, icons(o.items, 20, new Set(o.missing)), h('span', {}, o.label, o.valuable ? h('span', { class: 'warn' }, ' (pricey)') : null))),
      h('td', { class: `num ${o.gain > 0 ? 'good' : o.gain < 0 ? 'bad' : ''}` }, sign(o.gain)),
      h('td', { class: 'num' }, pct(o.pBetter)), h('td', { class: 'num' }, ex(o.cost, o.costEstimate))))),
  hidden > 0 || S.allMoves ? h('button', { class: 'more', onclick: () => { S.allMoves = !S.allMoves; renderTab(); } }, S.allMoves ? 'Show fewer' : `Show ${hidden} more${other.length ? ` (${other.length} need currency you have not ticked)` : ''}`) : null,
  h('details', { open: !!S.spend },
    h('summary', {}, 'What can my currency do?'),
    spendBlock())];
}

function oddsTab() {
  const odds = S.a?.odds ?? [];
  if (!odds.length) return h('div', { class: 'hint' }, S.a ? 'Odds show for magic and rare items.' : 'Copy an item first.');
  const f = S.oddsFilter.toLowerCase();
  const list = odds.filter((l) => !f || l.label.toLowerCase().includes(f)).sort((a, b) => b.p - a.p);
  return [
    h('div', { class: 'hint' }, 'Chance that one new random modifier (Exalted Orb, no omen) is this one, and of its best tier.'),
    h('input', { type: 'text', placeholder: 'Filter (life, fire, speed…)', value: S.oddsFilter, style: 'width:100%', oninput: (e: Event) => { S.oddsFilter = (e.target as HTMLInputElement).value; renderTabKeepFocus(); } }),
    h('table', { style: 'margin-top:6px' },
      h('tr', {}, h('th', {}, 'Modifier'), h('th', { class: 'num' }, 'Any tier'), h('th', { class: 'num' }, 'Best tier here')),
      list.slice(0, 80).map((l) => {
        const top = l.tiers[0];
        return h('tr', {},
          h('td', {}, h('span', { class: 'faint' }, l.side === 'prefix' ? 'P ' : 'S '), l.label, !l.known ? h('span', { class: 'warn', title: 'Weight unknown, estimated' }, ' ?') : null,
            h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(100, l.p * 400)}%` }))),
          h('td', { class: 'num' }, oneIn(l.p)),
          h('td', { class: 'num' }, top ? `T${top.tier}: ${oneIn(top.p)}` : '—'));
      })),
  ];
}

async function loadLadders() {
  if (!S.a?.ok) return;
  try { S.ladders = await api.ladders(); } catch { S.ladders = []; }
  if (!S.draft.length && S.cfg.target) S.draft = S.cfg.target.mods.map((m) => ({ match: m.match, side: m.side ?? '', maxTier: m.maxTier ?? 2, tiers: S.ladders.find((l) => l.label === m.match)?.tiers ?? 8 }));
  if (S.tab === 'target') renderTab();
}

function targetTab() {
  if (!S.a?.ok) return h('div', { class: 'hint' }, 'Copy an item first: the target is built for that item class.');
  const p = S.a.plan;
  const f = S.ladderFilter.toLowerCase();
  const picked = new Set(S.draft.map((d) => d.match));
  const avail = S.ladders.filter((l) => !picked.has(l.label) && (!f || l.label.toLowerCase().includes(f)));
  const nP = S.draft.filter((d) => d.side === 'prefix').length, nS = S.draft.filter((d) => d.side === 'suffix').length;
  const cap = /jewel/i.test(S.a.item?.pool ?? '') ? 2 : 3;
  return [
    h('div', { class: 'hint' }, 'Pick the modifiers your finished item needs. The planner finds the cheapest sequence and tells you each next click.'),
    h('h4', {}, `My target (${nP}/${cap} prefixes, ${nS}/${cap} suffixes)`),
    S.draft.length ? h('div', { class: 'list' }, S.draft.map((d, i) => h('div', { class: 'pick', style: 'cursor:default' },
      h('span', {}, h('span', { class: 'faint' }, d.side === 'prefix' ? 'P ' : 'S '), d.match),
      h('span', {}, 'tier ≤ ', h('select', { onchange: (e: Event) => { d.maxTier = Number((e.target as HTMLSelectElement).value); } },
        Array.from({ length: d.tiers }, (_, k) => h('option', { value: k + 1, selected: k + 1 === d.maxTier }, `T${k + 1}`))),
        ' ', h('button', { class: 'icon-btn', onclick: () => { S.draft.splice(i, 1); renderTab(); } }, '✕'))))) : h('div', { class: 'hint' }, 'Nothing picked yet.'),
    h('div', { class: 'row' },
      h('label', {}, 'Budget'), h('input', { type: 'number', value: S.cfg.budget, min: 1, onchange: (e: Event) => void setConfig({ budget: Number((e.target as HTMLInputElement).value) || 500 }) }), h('span', { class: 'faint' }, 'ex'),
      h('button', { class: 'btn primary', disabled: !S.draft.length, onclick: () => void setConfig({ target: { name: S.draft.map((d) => shortName(d.match)).join(' + ').slice(0, 60), pool: S.a?.item?.pool, mods: S.draft.map((d) => ({ match: d.match, maxTier: d.maxTier, side: d.side as 'prefix' })) } }) }, S.cfg.target ? 'Update plan' : 'Plan it'),
      S.cfg.target ? h('button', { class: 'btn', onclick: () => { S.draft = []; void setConfig({ target: undefined }); } }, 'Clear target') : null),
    p?.errors.length ? h('div', { class: 'notice' }, p.errors.join(' ')) : null,
    h('h4', {}, 'Add a modifier'),
    h('input', { type: 'text', placeholder: 'Search (spirit, minion, life…)', value: S.ladderFilter, style: 'width:100%', oninput: (e: Event) => { S.ladderFilter = (e.target as HTMLInputElement).value; renderTabKeepFocus(); } }),
    h('div', { class: 'list', style: 'margin-top:6px' }, avail.slice(0, 60).map((l) => h('div', {
      class: 'pick', onclick: () => {
        const full = (l.side === 'prefix' ? nP : nS) >= cap;
        if (full) { toast(`The item has only ${cap} ${l.side}es.`); return; }
        S.draft.push({ match: l.label, side: l.side, maxTier: Math.min(2, l.tiers), tiers: l.tiers }); renderTab();
      },
    }, h('span', {}, h('span', { class: 'faint' }, l.side === 'prefix' ? 'P ' : 'S '), l.label, l.desecrated ? h('span', { class: 'flag desecrated', style: 'margin-left:4px' }, 'desecrated') : null), h('span', { class: 'faint' }, `${l.tiers} tiers`)))),
    !S.ladders.length ? h('div', { class: 'hint' }, h('span', { class: 'spin' }), ' loading modifiers…') : null,
  ];
}
const shortName = (label: string) => label.replace(/#%?/g, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');

// ---------- price check ----------
async function runPrice(fresh = false) {
  if (!S.a?.ok) return;
  S.price.busy = true; S.price.error = ''; rerenderPrice();
  try {
    if (!S.price.filters) S.price.filters = (await api.priceFilters()) ?? undefined;
    if (S.price.filters) { S.price.result = await api.priceCheck(S.price.filters, fresh); S.price.dirty = false; }
  } catch (e) { S.price.error = errText(e); }
  S.price.busy = false; rerenderPrice();
}
function rerenderPrice() { if (S.tab === 'price') renderTabKeepFocus(); renderBody(); }

const CUR_NAMES: Record<string, string> = {
  exalted: 'Exalted Orb', divine: 'Divine Orb', chaos: 'Chaos Orb', regal: 'Regal Orb', alch: 'Orb of Alchemy', annul: 'Orb of Annulment',
  vaal: 'Vaal Orb', aug: 'Orb of Augmentation', transmute: 'Orb of Transmutation',
};
function money(amount: number, currency: string, size = 16) {
  const n = CUR_NAMES[currency];
  return h('span', { class: 'money', title: n ?? currency }, h('b', {}, amount % 1 ? amount.toFixed(1) : String(amount)), n ? icon(n, size) : h('span', { class: 'faint' }, ` ${currency}`));
}
function exMoney(ex: number, size = 16) {
  const div = S.price.result?.divineInEx || S.prices?.divineInEx || 0;
  return div && ex >= div ? money(Math.round((ex / div) * 10) / 10, 'divine', size) : money(ex >= 10 ? Math.round(ex) : Math.round(ex * 10) / 10, 'exalted', size);
}
const age = (iso: string) => { const m = (Date.now() - Date.parse(iso)) / 60000; return m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`; };

/** Price line for the verdict strip. */
function priceLine() {
  const r = S.price.result;
  if (S.price.busy) return h('div', { class: 'v-price' }, h('span', { class: 'spin' }), ' checking the trade site…');
  if (S.price.error) return h('div', { class: 'v-price bad' }, S.price.error);
  if (!r) return h('div', { class: 'v-price' }, h('button', { class: 'linkish', onclick: () => { S.tab = 'price'; render(); void runPrice(); } }, 'Price check on the trade site'));
  return null; // the price verdict replaces the grade verdict in the title
}

function priceTab() {
  const p = S.price, r = p.result, f = p.filters;
  if (!S.a?.ok) return h('div', { class: 'hint' }, 'Copy an item first.');
  const changed = () => { p.dirty = true; renderTabKeepFocus(); };
  const numIn = (t: { min?: number }, step = 1) => h('input', {
    type: 'number', step, value: t.min ?? '', placeholder: 'min', style: 'width:64px',
    onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; t.min = v === '' ? undefined : Number(v); changed(); },
  });
  const check = (t: { enabled: boolean }) => h('input', { type: 'checkbox', checked: t.enabled, onchange: (e: Event) => { t.enabled = (e.target as HTMLInputElement).checked; changed(); } });
  const row = (t: { enabled: boolean }, label: Kids, tail: Child, title = '') => h('label', { class: `pf ${t.enabled ? 'on' : ''}`, title }, check(t), h('span', { class: 'pf-txt' }, label), tail ?? h('span'));
  const statRow = (st: StatFilter) => row(st, [st.text, st.tier ? h('span', { class: `tier t${st.tier}` }, ` T${st.tier}`) : null, st.kind !== 'explicit' ? h('span', { class: 'flag' }, ` ${st.kind}`) : null], numIn(st), st.note ?? '');
  const propRow = (pr: PropFilter) => row(pr, pr.text, numIn(pr, 0.1));
  const rangeRow = (label: string, t: RangeToggle) => row(t, label, numIn(t));
  return [
    r ? h('div', { class: `price-box p-${r.verdict.kind}` },
      h('div', { class: 'price-main' },
        h('div', {},
          h('div', { class: 'big' }, r.verdict.text),
          r.estimate
            ? h('div', { class: 'sub' }, 'Worth ', exMoney(r.estimate.low, 14), ' to ', exMoney(r.estimate.high, 14), ` · ${r.estimate.confidence} confidence · ${r.total.toLocaleString()} listed`)
            : h('div', { class: 'sub' }, `${r.total.toLocaleString()} listed`)),
        r.verdict.listAt ? h('div', { class: 'list-at' }, h('div', { class: 'sub' }, 'List at'), money(r.verdict.listAt.amount, r.verdict.listAt.currency, 22)) : null),
      r.verdict.loosen ? h('div', { class: 'hint' }, 'Few results: untick a filter or lower a minimum, then search again.') : null,
      r.warning ? h('div', { class: 'hint' }, r.warning) : null) : null,
    p.error ? h('div', { class: 'notice' }, p.error) : null,
    h('div', { class: 'row' },
      h('button', { class: `btn ${p.dirty || !r ? 'primary' : ''}`, disabled: p.busy || !f, onclick: () => void runPrice(true) }, p.busy ? 'Searching…' : p.dirty ? 'Search with these filters' : 'Search again'),
      r?.url ? h('button', { class: 'btn', onclick: () => api.openExternal(r.url) }, 'Open on trade site') : null,
      p.busy ? h('span', { class: 'spin' }) : null),
    f ? [
      f.stats.length ? [h('h4', {}, 'Modifiers'), h('div', { class: 'pfs' }, f.stats.map(statRow))] : null,
      h('h4', {}, 'Item'),
      f.summary ? h('div', { class: 'hint' }, f.summary) : null,
      h('div', { class: 'pfs' },
        f.item.name ? row(f.item.name, f.item.name.value, null) : null,
        row(f.item.baseType, `Base: ${f.item.baseType.value}`, null),
        f.item.category ? row(f.item.category, `Any ${f.item.category.label}`, null) : null,
        rangeRow('Item level', f.item.ilvl), rangeRow('Quality', f.item.quality), rangeRow('Rune sockets', f.item.sockets),
        row(f.item.corrupted, f.item.corrupted.value ? 'Corrupted only' : 'Not corrupted', null),
        f.item.props.map(propRow)),
    ] : p.busy ? null : h('div', { class: 'hint' }, 'Press Search to price this item.'),
    r?.listings.length ? [
      h('h4', {}, `Cheapest listings (${r.listings.length} of ${r.total.toLocaleString()})`),
      h('table', {}, r.listings.map((l) => h('tr', { class: l.ignored ? 'missing' : '', title: l.ignored ? `Not counted: ${l.ignored}` : (l.mods ?? []).join('\n') },
        h('td', {}, money(l.amount, l.currency, 15)),
        h('td', { class: 'num faint' }, l.ex != null ? `${num(l.ex)} ex` : ''),
        h('td', { class: 'num faint' }, age(l.indexed)),
        h('td', { class: 'faint' }, l.ignored ? 'not counted' : l.instantBuyout ? 'instant buyout' : l.online ? 'online' : '')))),
    ] : null,
    h('div', { class: 'hint' }, 'Official trade site, read only: one search and one fetch per check, rate limits respected.'),
  ];
}

function spendBlock() {
  const sp = S.spend;
  if (!S.a?.ok) return null;
  return h('div', {},
    h('div', { class: 'row' }, 'Spend up to', h('input', { type: 'number', value: S.cfg.spendBudget, min: 1, onchange: (e: Event) => void setConfig({ spendBudget: Number((e.target as HTMLInputElement).value) || 30 }) }), 'ex',
      h('button', { class: 'btn primary', disabled: S.spending, onclick: () => void doSpend() }, S.spending ? 'Simulating…' : 'Simulate')),
    sp ? [
      h('div', {}, `From ${num(sp.from)} ${sp.unit}: typical result `, h('b', { class: 'good' }, num(sp.p50)), ` (unlucky ${num(sp.p10)}, lucky ${num(sp.p90)})`),
      sp.firstSteps.length ? h('div', { class: 'sub' }, `Usually starts with: ${sp.firstSteps.join(' → ')}`) : null,
      h('div', { class: 'uses' }, h('span', { class: 'sub' }, 'Uses on average:'),
        Object.entries(sp.used).filter(([, v]) => v > 0.05).map(([k, v]) => h('span', { class: 'cur-wrap' }, icon(k, 22), h('b', { class: 'cur-n' }, v.toFixed(1))))),
    ] : h('div', { class: 'hint' }, 'Plays your ticked currencies greedily, many times, to show a typical result.'));
}

/** First run: ask which currencies to use. */
function currencyBanner() {
  if (Array.isArray(S.cfg.allowed)) return null;
  return h('div', { class: 'card banner' },
    h('div', {}, h('b', {}, 'Which currency do you use?'), ' Tick it once; advice then sticks to it.'),
    h('button', { class: 'btn primary', onclick: () => void openPicker() }, 'Choose'));
}

// ---------- currency picker (modal) ----------
async function openPicker() {
  S.picker = { open: true, filter: '' };
  if (!S.catalog) { try { S.catalog = await api.catalog(); } catch (e) { toast(errText(e)); S.picker.open = false; return; } }
  renderPicker();
}
function closePicker() { S.picker.open = false; renderPicker(); }
let saveTimer = 0;
function setAllowed(next: Set<string>) {
  S.cfg = { ...S.cfg, allowed: [...next] };
  renderPicker(); renderHead();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void setConfig({ allowed: S.cfg.allowed }), 350);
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
      h('div', {}, h('div', { class: 'big' }, 'My crafting currency'), h('div', { class: 'sub' }, `${sel.size} ticked · saved automatically · advice only uses these`)),
      h('button', { class: 'btn primary', onclick: closePicker }, 'Done')),
    h('div', { class: 'row' }, presets.map(([label, list]) => h('button', { class: 'chip', onclick: () => setAllowed(new Set(list)) }, label)),
      h('input', { type: 'text', placeholder: 'Search…', value: S.picker.filter, style: 'flex:1;min-width:90px', oninput: (e: Event) => { S.picker.filter = (e.target as HTMLInputElement).value; renderPickerKeepFocus(); } })),
    h('div', { class: 'modal-scroll' }, S.catalog.groups.map((g) => {
      const items = g.items.filter((i) => !f || i.name.toLowerCase().includes(f));
      if (!items.length) return null;
      const on = items.filter((i) => sel.has(i.name)).length;
      return h('div', { class: 'cur-group' },
        h('div', { class: 'cur-group-head' }, h('span', {}, g.label, h('span', { class: 'faint' }, ` ${on}/${items.length}`)),
          h('button', { class: 'linkish', onclick: () => { const n = new Set(sel); const allOn = on === items.length; items.forEach((i) => (allOn ? n.delete(i.name) : n.add(i.name))); setAllowed(n); } }, on === items.length ? 'untick all' : 'tick all')),
        h('div', { class: 'cur-grid' }, items.map((i) => h('button', {
          class: `cur-tile ${sel.has(i.name) ? 'on' : ''}`, title: `${i.name} · ${ex(i.ex, i.estimate)}`,
          onclick: () => { const n = new Set(sel); if (n.has(i.name)) n.delete(i.name); else n.add(i.name); setAllowed(n); },
        }, icon(i.name, 40), h('span', { class: 'cur-check' }, '✓'), h('span', { class: 'cur-name' }, shortCur(i.name)), h('span', { class: 'cur-price' }, ex(i.ex, i.estimate))))));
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

function aiTab() {
  if (!S.cfg.aiEnabled) return h('div', { class: 'hint' }, 'The AI coach is off (Settings).');
  const wish = h('textarea', { placeholder: 'What do you want? e.g. "I am leveling, more DPS on my bow" or "T1 life, 2 res and movement speed boots"', value: S.ai.wish, oninput: (e: Event) => { S.ai.wish = (e.target as HTMLTextAreaElement).value; } }) as HTMLTextAreaElement;
  const q = h('input', { type: 'text', placeholder: 'Ask the coach (or leave empty: "what next and why?")', style: 'flex:1', value: S.ai.q, oninput: (e: Event) => { S.ai.q = (e.target as HTMLInputElement).value; } }) as HTMLInputElement;
  const busy = S.ai.busy;
  return [
    h('h4', {}, 'Say what you want'),
    wish,
    h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: busy || !S.a?.ok, onclick: () => void doAiGoal(wish.value) }, 'Set my goal'),
      h('span', { class: 'faint' }, 'Uses your own claude (no API key).')),
    S.ai.note ? h('div', { class: 'sub good' }, S.ai.note) : null,
    h('h4', {}, 'Coach'),
    h('div', { class: 'row' }, q, h('button', { class: 'btn', disabled: busy || !S.a?.ok, onclick: () => void doAiExplain(q.value) }, 'Ask'),
      busy ? h('button', { class: 'btn', onclick: () => api.aiCancel() }, 'Stop') : null),
    S.ai.status && busy ? h('div', { class: 'hint' }, h('span', { class: 'spin' }), ` ${S.ai.status}`) : null,
    S.ai.out ? h('div', { class: 'ai-out', id: 'ai-out' }, S.ai.out) : null,
  ];
}

async function doAiGoal(wish: string) {
  if (!wish.trim()) return;
  S.ai = { ...S.ai, busy: true, status: 'starting', note: '' }; renderTab();
  try { const r = await api.aiGoal(wish); S.ai.note = `${r.kind === 'target' ? 'Target set' : 'Goal set'}: ${r.note}${r.errors?.length ? ` (${r.errors.join(' ')})` : ''}`; if (r.kind === 'target') { S.draft = []; void loadLadders(); } } catch (e) { S.ai.note = ''; toast(errText(e)); }
  S.ai.busy = false; renderTab();
}
async function doAiExplain(q: string) {
  S.ai = { ...S.ai, busy: true, status: 'starting', out: '' }; renderTab();
  try { S.ai.out = await api.aiExplain(q); } catch (e) { toast(errText(e)); }
  S.ai.busy = false; renderTab();
}

function settingsTab() {
  const c = S.cfg;
  const text = (key: keyof Config, label: string, ph = '') => h('div', { class: 'row' }, h('label', { style: 'width:120px' }, label),
    h('input', { type: 'text', value: String(c[key] ?? ''), placeholder: ph, style: 'flex:1', onchange: (e: Event) => void setConfig({ [key]: (e.target as HTMLInputElement).value.trim() } as Partial<Config>) }));
  const check = (key: keyof Config, label: string) => h('div', { class: 'row' }, h('label', {}, h('input', { type: 'checkbox', checked: !!c[key], onchange: (e: Event) => void setConfig({ [key]: (e.target as HTMLInputElement).checked } as Partial<Config>) }), ` ${label}`));
  const p = S.prices;
  return [
    text('league', 'League', 'current league (auto)'),
    text('overlayKey', 'Show/hide key', 'Shift+Space'),
    text('windowTitle', 'Game window', 'Path of Exile 2'),
    check('allowDesecration', 'Plans may use desecration (bones)'),
    check('allowFracture', 'Plans may use Fracturing Orbs'),
    check('aiEnabled', 'AI coach (runs your local claude)'),
    h('div', { class: 'row' }, h('label', { style: 'width:120px' }, 'AI model'), h('select', { onchange: (e: Event) => void setConfig({ aiModel: (e.target as HTMLSelectElement).value as Config['aiModel'] }) },
      ['haiku', 'sonnet', 'opus'].map((m) => h('option', { value: m, selected: c.aiModel === m }, m)))),
    text('claudePath', 'claude path', 'auto'),
    h('h4', {}, 'Prices'),
    h('div', { class: 'hint' }, p && p.count ? `poe.ninja · ${p.league} · ${p.count} items · 1 div = ${Math.round(p.divineInEx)} ex · ${new Date(p.updated).toLocaleTimeString()}` : 'Estimated prices (poe.ninja not loaded yet).'),
    h('button', { class: 'btn', onclick: () => void api.refreshPrices().then(() => toast('Prices refreshed')) }, 'Refresh prices'),
    h('h4', {}, 'Updates'),
    updateBlock(),
    h('h4', {}, 'Fair play'),
    h('div', { class: 'hint' }, 'The tool only reads what you copy with Ctrl+Alt+C. It never sends keys or clicks to the game and never reads its memory: one action of yours, one result.'),
  ];
}

function updateBlock() {
  const u = S.update;
  if (!u) return h('div', { class: 'hint' }, 'Version unknown.');
  const line = {
    disabled: `Version ${u.current} · not installed with the setup, so updates are off.`,
    idle: `Version ${u.current}.`,
    checking: `Version ${u.current} · checking for updates…`,
    latest: `Version ${u.current} · up to date.`,
    downloading: `Version ${u.current} · downloading ${u.next ?? 'update'}${u.percent ? ` (${u.percent}%)` : ''}…`,
    ready: `Version ${u.next} is ready. It installs when you quit.`,
    error: `Version ${u.current} · ${u.error ?? 'update check failed'}`,
  }[u.status];
  return h('div', {},
    h('div', { class: 'hint' }, line),
    u.status === 'ready' ? h('button', { class: 'btn primary', onclick: () => api.installUpdate() }, 'Restart and update')
      : u.status !== 'disabled' ? h('button', { class: 'btn', disabled: u.status === 'checking' || u.status === 'downloading', onclick: () => void api.checkUpdate() }, 'Check for updates') : null);
}

function renderFoot() {
  const p = S.prices;
  const u = S.update;
  fill($('foot'),
    h('span', {}, S.mode === 'overlay' ? (S.attached ? (S.interactive ? 'Esc: back to game' : 'Rest the mouse here to click · Shift+Space') : 'Waiting for the game window…') : 'Standalone window'),
    u?.status === 'ready'
      ? h('button', { class: 'foot-update', title: `Restart now to install ${u.next}`, onclick: () => api.installUpdate() }, `Update ${u.next} ready · restart`)
      : h('span', {}, p?.count ? `${p.league} prices` : 'est. prices', S.a?.ms ? ` · ${S.a.ms} ms` : ''));
}

function renderTabKeepFocus() {
  const act = document.activeElement as HTMLInputElement | null;
  const ph = act?.placeholder, pos = act?.selectionStart;
  renderTab();
  if (ph) { const el = $('tab').querySelector<HTMLInputElement>(`[placeholder="${CSS.escape(ph)}"]`); if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); } }
}

// ---------- actions ----------
async function setConfig(p: Partial<Config>) {
  try { S.cfg = await api.setConfig(p); } catch (e) { toast(errText(e)); }
  if ('target' in p) S.tab = p.target ? 'target' : S.tab;
  render();
}
const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let toastTimer = 0;
function toast(t: string) {
  const el = $('toast'); el.textContent = t; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { el.hidden = true; }, 4000);
}

// ---------- panel position (overlay) ----------
const POS_KEY = 'poe2c.panelPos';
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
    const move = (ev: MouseEvent) => { p.style.left = `${Math.max(0, ev.clientX - dx)}px`; p.style.top = `${Math.max(0, ev.clientY - dy)}px`; };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      try { localStorage.setItem(POS_KEY, JSON.stringify({ x: parseInt(p.style.left), y: parseInt(p.style.top) })); } catch { /* ignore */ }
      reportRect();
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  });
}
function setVisible(v: boolean) {
  $('panel').hidden = !v;
  if (!v) api.focusGame();
  reportRect();
}

// ---------- boot ----------
async function boot() {
  const st = await api.getState();
  S.mode = st.mode; S.cfg = st.config; S.a = st.analysis; S.goals = st.goals; S.prices = st.prices; S.interactive = st.interactive; S.icons = st.icons ?? {}; S.update = st.update;
  $('panel').hidden = S.mode === 'overlay' && !S.a;
  placePanel(); enableDrag();
  $('btn-close').onclick = () => (S.mode === 'overlay' ? setVisible(false) : window.close());
  $('btn-cur').onclick = () => (S.picker.open ? closePicker() : void openPicker());
  $('modal').onclick = () => closePicker();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picker.open) closePicker(); });
  api.onAnalysis((a) => {
    const newItem = !S.a?.item || !a.item || S.a.item.base !== a.item.base || S.a.item.pool !== a.item.pool;
    const sameItem = !!S.a?.item && !!a.item && S.a.item.name === a.item.name && JSON.stringify(S.a.item.mods) === JSON.stringify(a.item.mods);
    S.a = a; if (newItem) { S.ladders = []; if (!S.cfg.target) S.draft = []; S.spend = undefined; if (S.tab === 'target') void loadLadders(); }
    if (!sameItem) { S.price = { filters: undefined, result: undefined, busy: false, error: '', dirty: false }; if (S.tab === 'price' && a.ok) void runPrice(); }
    if (a.ok && a.item && S.mode === 'overlay') $('panel').hidden = false;
    render();
  });
  api.onConfig((c) => { S.cfg = c; render(); });
  api.onToast(toast);
  api.onPanel((p) => { setVisible(p.visible); render(); });
  api.onInteractive((v) => { S.interactive = v; render(); });
  api.onAttached((v) => { S.attached = v; renderFoot(); });
  api.onPrices((p) => { S.prices = p; S.catalog = undefined; render(); });
  api.onAiDelta((t) => { S.ai.out += t; const el = document.getElementById('ai-out'); if (el) el.textContent = S.ai.out; else if (S.tab === 'ai') renderTab(); });
  api.onUpdate((u) => { S.update = u; renderFoot(); if (S.tab === 'settings') renderTab(); });
  api.onAiStatus((s) => { S.ai.status = s; if (S.tab === 'ai' && S.ai.busy) renderTabKeepFocus(); });
  new ResizeObserver(() => reportRect()).observe($('panel'));
  window.addEventListener('resize', () => { placePanel(); reportRect(); });
  // Standalone: paste an item with Ctrl+V anywhere.
  window.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text') ?? ''; if (/^(Item Class|Rarity):/m.test(t)) void api.analyzeText(t); });
  render();
}
void boot();
