// The panel: shows what to click next for the copied item, with odds, a target planner, currency and the AI coach.
import type { Analysis, CatalogView, Config, OptionView, PlanView, SpendView, UpdateStatus } from '../shared/types.ts';
import type { PriceCheckFilters, PriceCheckResult, StatFilter, PropFilter, RangeToggle } from '../shared/trade-types.ts';
import { getLang, LANGS, pickLang, setLang, t, tr } from '../shared/i18n.ts';

interface Api {
  getState(): Promise<{ config: Config; analysis?: Analysis; mode: 'overlay' | 'standalone'; goals: GoalInfo[]; prices: PriceInfo; interactive: boolean; attached?: boolean; icons: Record<string, string>; update?: UpdateStatus }>;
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
  panelHold(v: boolean): void;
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
interface LadderInfo { key: string; side: string; label: string; tiers: number; tierList: TierInfo[]; desecrated: boolean; example: string }
/** One tier of a modifier on this item class: required item level and the low end of its roll. */
interface TierInfo { tier: number; level: number; min: string }
/** A modifier of the target being edited. maxTier: accept T1 to this tier. */
interface DraftMod { key?: string; match: string; side: string; maxTier: number; tierList: TierInfo[] }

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
  draft: [] as DraftMod[],
  /** "Any N of these" (undefined: all of them). */
  draftNeed: undefined as number | undefined,
  /** Saved target the draft was last loaded from, and the draft as loaded (to tell unsaved edits). */
  draftOf: '',
  draftBase: '',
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
const loc = () => (getLang() === 'fr' ? 'fr-FR' : 'en-US');
const pctS = (s: string) => (getLang() === 'fr' ? `${s} %` : `${s}%`);
const pct = (p: number) => (p >= 0.995 ? pctS('100') : p >= 0.1 ? pctS(String(Math.round(p * 100))) : p >= 0.001 ? pctS((p * 100).toFixed(1)) : p > 0 ? `<${pctS('0.1')}` : pctS('0'));
const oneIn = (p: number) => (p > 0 && p < 0.5 ? t('1 in {n}', { n: p > 0.01 ? (1 / p).toFixed(0) : Math.round(1 / p).toLocaleString(loc()) }) : pct(p));
function ex(n: number, est = false) {
  if (!isFinite(n)) return '—';
  const div = S.prices?.divineInEx || 0;
  const s = div && n >= div ? `${(n / div).toFixed(n / div >= 10 ? 0 : 1)} div` : `${n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(0) : n.toFixed(1)} ex`;
  return est ? `~${s}` : s;
}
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
  $('item-name').textContent = it ? it.name || it.base : 'Omenry';
  $('item-sub').textContent = it
    ? `${it.name && it.name !== it.base ? `${it.base} · ` : ''}${t('item level {n}', { n: it.ilvl })}${it.quality ? ` · ${t('quality {n}%', { n: it.quality })}` : ''}${it.corrupted ? ` · ${t('corrupted')}` : ''}`
    : t('Hover an item in game and press {k}', { k: copyKey() });
  const g = S.a?.grade, gEl = $('grade');
  gEl.hidden = !g;
  if (g) { gEl.className = `grade g-${g.tier}`; gEl.textContent = g.tier; gEl.title = t('Grade {g}: {v}', { g: g.tier, v: tr(g.verdict) }); }
  const n = S.cfg.allowed?.length;
  fill($('btn-cur'), icon('Exalted Orb', 16), h('span', {}, n == null ? t('Currency') : t('{n} currencies', { n })));
  $('btn-cur').title = t('My crafting currency');
  $('btn-close').title = S.mode === 'overlay' ? t('Hide ({k} shows it again)', { k: S.cfg.overlayKey || 'Shift+Space' }) : t('Close');
}
const copyKey = () => S.cfg.copyKey || 'Ctrl+Alt+C';

function renderGoals() {
  const cur = S.cfg.target ? 'target' : S.cfg.goalId;
  const short: Record<string, string> = { 'attack-dps': 'Attack', spell: 'Spell', minion: 'Minion', 'life-res': 'Life & res', defences: 'Defences' };
  const chips: [string, string][] = [['auto', t('Auto')], ...S.goals.map((g) => [g.id, short[g.id] ? t(short[g.id]) : tr(g.label)] as [string, string])];
  if (S.cfg.customGoal) chips.push(['custom', S.cfg.customGoal.label]);
  if (S.cfg.target) chips.push(['target', t('Target: {n}', { n: S.cfg.target.name ? tr(S.cfg.target.name) : t('my item') })]);
  fill($('goals'), chips.map(([id, label]) => h('button', {
    class: `chip ${cur === id ? 'on' : ''}`,
    title: id === 'target' ? t('Planning toward your target item') : tr(S.goals.find((g) => g.id === id)?.description ?? ''),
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
      h('div', { class: 'big' }, t('Ready')),
      h('div', { class: 'line' }, t('1. In game, hover the item you want to craft and press {k}.', { k: copyKey() })),
      h('div', { class: 'line' }, t('2. Read the next move here, use it in game, then {k} again.', { k: copyKey() })),
      h('div', { class: 'sub' }, S.mode === 'overlay' ? t('{k} shows or hides this panel; rest the mouse on it to click.', { k: S.cfg.overlayKey || 'Shift+Space' }) : t('Or paste an item here with Ctrl+V.'))),
      currencyBanner());
    return;
  }
  if (!a.ok) { fill(body, h('div', { class: 'notice' }, tr(a.error) || t('Cannot read this item.'))); return; }
  const kids: HTMLElement[] = [];
  const banner = currencyBanner();
  if (banner) kids.push(banner);
  const v = verdictStrip(a);
  if (v) kids.push(v);
  if (S.cfg.target) kids.push(planCard(a.plan, a.planPending));
  else kids.push(adviceCard(a));
  kids.push(modsCard(a));
  if (a.warnings.length) kids.push(h('div', { class: 'hint' }, a.warnings.slice(0, 3).map(tr).join(' · ')));
  fill(body, kids);
}

/** Keep or sell: the grade of the item, and the price check result when there is one. */
function verdictStrip(a: Analysis) {
  const g = a.grade;
  if (!g) return null;
  const tierText: Record<string, string> = { S: 'Top item', A: 'Strong item', B: 'Decent item', C: 'Weak item' };
  return h('div', { class: `verdict ${g.tier === 'C' ? 'trash' : g.tier === 'S' ? 'valuable' : ''}` },
    h('div', { class: 'v-main' },
      h('div', { class: 'v-title' }, `${t(tierText[g.tier])} · ${tr(S.price.result?.verdict.text ?? g.verdict)}`),
      h('div', { class: 'v-why' }, [g.goal.label, ...g.reasons].map(tr).join(' · ')),
      priceLine()),
    h('div', { class: 'sub', style: 'text-align:right;white-space:nowrap', title: t('Compared with a perfect item of this base (item level 82)') },
      h('b', {}, pctS(String(Math.round(g.score * 100)))), t(' of perfect'), g.levelScore > g.score + 0.1 ? h('div', {}, t('{p} for its level', { p: pctS(String(Math.round(g.levelScore * 100))) })) : null));
}

function adviceCard(a: Analysis) {
  const adv = a.advice, unit = a.goal?.unit ?? 'pts';
  // Weapons show the tooltip DPS; the goal score adds skill levels and attack bonuses on top.
  const worth = a.dps && a.score != null && Math.abs(a.score - a.dps.total) > a.dps.total * 0.02;
  const score = h('div', { class: 'score' },
    h('span', { class: 'muted' }, a.dps ? 'DPS' : tr(a.goal?.label ?? '')),
    h('b', {}, a.dps ? num(a.dps.total) : a.score != null ? num(a.score) : '—'), a.dps ? null : h('span', { class: 'muted' }, unit),
    a.dps ? h('span', { class: 'faint' }, t('{p} phys + {e} ele · {a} APS', { p: num(a.dps.phys), e: num(a.dps.ele), a: a.dps.aps.toFixed(2) })) : null,
    worth ? h('span', { class: 'faint', title: t('DPS plus skill levels and attack bonuses, in DPS equivalents. Gains below use this.') }, t('· worth {n}', { n: num(a.score!) })) : null);
  if (!adv) return h('div', { class: 'card next' }, score);
  const d = adv.doNow, w = adv.waitFor;
  return h('div', { class: 'card next' },
    score,
    h('div', { class: 'card-k', style: 'margin-top:8px' }, t('Next move')),
    d ? [
      h('div', { class: 'move' }, icons(d.items, 36), h('div', { class: 'big' }, tr(d.label))),
      h('div', { class: 'line' },
        h('span', { class: d.gain > 0 ? 'good' : 'bad' }, `${sign(d.gain)} ${unit}`), t(' on average · '),
        h('span', { class: 'good' }, t('{p} better', { p: pct(d.pBetter) })), ' · ',
        h('span', { class: d.pWorse > 0 ? 'bad' : 'muted' }, t('{p} worse', { p: pct(d.pWorse) }))),
      h('div', { class: 'sub' }, `${t('Costs {c} · best case: {b}', { c: ex(d.cost, d.costEstimate), b: tr(d.best) })}${d.pWorse > 0 ? t(' · worst case: {w}', { w: tr(d.worst) }) : ''}`),
    ] : h('div', { class: 'big' }, tr(adv.verdict)),
    w ? h('div', { class: 'wait' },
      h('div', { class: 'card-k' }, t('Worth waiting for')),
      h('div', { class: 'move' }, icons(w.missing, 32), h('div', { class: 'big' }, t('Get {x}', { x: w.missing.join(' + ') }))),
      h('div', { class: 'sub' }, t('Then {l}: {g} {u} on average ({p} better) for {c}.', { l: tr(w.label), g: sign(w.gain), u: unit, p: pct(w.pBetter), c: ex(w.cost, w.costEstimate) }))) : null,
    qualityLine(a));
}

/** Cheap, guaranteed gain: raise quality to 20%. */
function qualityLine(a: Analysis) {
  const q = a.qualityTip;
  if (!q) return null;
  return h('div', { class: 'wait' },
    h('div', { class: 'move' }, icons(Array(Math.min(q.uses, 1)).fill(q.currency), 28),
      h('div', {}, h('span', { class: 'big' }, `${q.uses} × ${q.currency}`), h('div', { class: 'sub' }, t('Quality to {q}%: ', { q: q.to }), h('span', { class: 'good' }, `${sign(q.gain)} ${a.goal?.unit ?? ''}`), t(', guaranteed and cheap.')))));
}

function planCard(p: PlanView | undefined, pending?: boolean) {
  if (!p) return h('div', { class: 'card next' }, h('div', { class: 'card-k' }, t('Target plan')), h('div', { class: 'line' }, pending ? h('span', {}, h('span', { class: 'spin' }), t(' Planning the cheapest route…')) : t('No plan yet.')));
  const updating = pending ? h('div', { class: 'sub' }, h('span', { class: 'spin' }), t(' Updating…')) : null;
  if (p.errors.length && !isFinite(p.expected)) return h('div', { class: 'card next' }, h('div', { class: 'notice' }, p.errors.map(tr).join(' ')), altBlock(p), updating);
  if (p.done) return h('div', { class: 'card next' }, h('div', { class: 'big good' }, t('Done: this item meets "{n}".', { n: tr(p.name) })));
  const best = p.ranked[0];
  const n = p.status.length, need = p.need ?? n;
  return h('div', { class: 'card next' },
    h('div', { class: 'card-k' }, t('Target: {n}', { n: tr(p.name) })),
    h('div', { class: 'mods', style: 'margin:2px 0 6px' }, p.status.map((s) => {
      const ok = s.status === 'ok' || s.status === 'locked', blocked = s.status === 'blocked';
      return h('div', { class: 'mod', title: STATUS_TEXT[s.status] ? t(STATUS_TEXT[s.status]) : '' }, h('span', { class: ok ? 'good' : blocked ? 'bad' : 'faint' }, ok ? '✓' : blocked ? '✕' : '·'),
        h('span', { class: 'txt', style: ok ? '' : 'color:var(--muted)' }, s.label), h('span'));
    }), need < n ? h('div', { class: 'sub' }, t('Any {k} of these {n}.', { k: need, n })) : null),
    budgetBlock(p),
    best ? [
      h('div', { class: 'card-k', style: 'margin-top:8px' }, t('Next move')),
      h('div', { class: 'move' }, best.items.length ? icons(best.items, 36) : null, h('div', { class: 'big' }, p.restart ? t('Start over on a fresh {b}', { b: S.a?.item?.base ?? t('base') }) : tr(best.label))),
      p.restart ? null : h('div', { class: 'line' }, t('Finishes it now: {d} · gets closer: {g} · loses progress: ', { d: oneIn(best.pDone), g: pct(best.pGain) }), h('span', { class: best.pLoss > 0 ? 'bad' : 'muted' }, pct(best.pLoss))),
      p.path.length > 1 ? h('div', { class: 'sub' }, t('If it works, then: {s}', { s: `${p.path.slice(1, 4).map((s) => tr(s.action)).join(' → ')}${p.path.length > 4 ? ' …' : ''}` })) : null,
    ] : h('div', { class: 'line' }, t('No action helps from here.')),
    keepLine(p), buyLine(p), altBlock(p), updating);
}

const STATUS_TEXT: Record<string, string> = {
  ok: 'On the item', locked: 'On the item, fractured', missing: 'Not on the item yet', wrong: 'On the item, but a lower tier',
  blocked: 'Cannot roll here: item level too low, or a fractured modifier is in the way',
};

// ---------- budget ----------
const budgetUnit = () => S.cfg.budgetUnit ?? 'ex';
const divEx = () => S.prices?.divineInEx || 500;
const budgetEx = () => (budgetUnit() === 'div' ? S.cfg.budget * divEx() : S.cfg.budget);
/** Exalts as a budget in the chosen unit, rounded up to a round number (437 -> 440, 1.23 div -> 1.3). */
function budgetFor(exv: number, unit = budgetUnit()) {
  const v = unit === 'div' ? exv / divEx() : exv;
  const step = Math.max(unit === 'div' ? 0.1 : 1, 10 ** (Math.floor(Math.log10(Math.max(v, 1e-9))) - 1));
  return Math.round(Math.ceil(v / step - 1e-9) * step * 10) / 10;
}
const chanceCls = (p: number) => (p >= 0.8 ? 'good' : p >= 0.5 ? 'warn' : 'bad');
const chanceWord = (p: number) => t(p >= 0.9 ? 'Very likely within budget' : p >= 0.6 ? 'Likely within budget' : p >= 0.3 ? 'Risky with this budget' : 'Budget too low');

/** Can I make it with my budget: the chance, then average, typical and unlucky costs. */
function budgetBlock(p: PlanView) {
  const s = p.sim;
  if (!s) return null;
  const tile = (v: string, label: string, title: string, cls = '') => h('div', { class: 'tstat', title }, h('b', { class: cls }, v), h('span', {}, label));
  const short = s.p90 > s.budget && isFinite(s.p90);
  return h('div', { class: 'tbudget' },
    h('div', { class: `tverdict ${chanceCls(s.pWithinBudget)}` }, t('{w}: {p} chance to finish with {b}.', { w: chanceWord(s.pWithinBudget), p: pct(s.pWithinBudget), b: ex(s.budget) })),
    h('div', { class: 'tstats' },
      tile(ex(p.expected), t('average'), t('Expected cost to finish from this item, playing the plan.')),
      tile(ex(s.p50), t('typical'), t('Half the crafts cost less than this.')),
      tile(ex(s.p90), t('unlucky'), t(isFinite(s.p90) ? '9 crafts in 10 cost less than this.' : 'More than 1 craft in 10 never finished in the simulation.'))),
    short ? h('div', { class: 'sub' }, t('For a 90% chance, plan on {c}. ', { c: ex(s.p90) }),
      h('button', { class: 'linkish', onclick: () => void setConfig({ budget: budgetFor(s.p90) }) }, t('Use as budget'))) : null,
    s.pWithinBudget < 0.3 && S.cfg.allowed != null ? h('div', { class: 'sub' }, t('Ticking more currency can make it cheaper. '),
      h('button', { class: 'linkish', onclick: () => void openPicker() }, t('My currency'))) : null);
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

/** Budget too low: easier versions of the target that fit it better. */
function altBlock(p: PlanView) {
  const alts = p.alternatives ?? [];
  if (!alts.length && !p.altPending) return null;
  const now = p.sim?.pWithinBudget ?? 0;
  const sorted = alts.filter((a) => a.pWithinBudget > now + 0.02).sort((a, b) => b.pWithinBudget - a.pWithinBudget || a.expected - b.expected);
  const better = sorted.slice(0, 4);
  // Always offer the lower-tier version when it helps: it keeps every modifier.
  const tier = sorted.find((a) => a.kind === 'tier');
  if (tier && !better.includes(tier)) better[3] = tier;
  return h('div', { class: 'wait' },
    h('div', { class: 'card-k' }, t(p.sim ? 'Fits your budget better' : 'Easier targets')),
    better.map((a) => h('div', { class: 'talt', title: `${tr(a.label)}\n${t('Average {a} · typical {b} · unlucky {c}', { a: ex(a.expected), b: ex(a.p50), c: ex(a.p90) })}${a.truncated ? `\n${t('Rough estimate (large plan)')}` : ''}` },
      h('span', { class: 'talt-l' }, tr(a.label)),
      h('b', { class: chanceCls(a.pWithinBudget) }, pct(a.pWithinBudget)),
      h('span', { class: 'faint' }, t('avg {c}', { c: ex(a.expected) })),
      h('button', { class: 'btn sm', onclick: () => useTarget(a.spec) }, t('Use')))),
    !better.length && !p.altPending ? h('div', { class: 'sub' }, t('No easier version does much better. Raise the budget, or buy the item.')) : null,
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
  const sep = () => h('div', { class: 'sep' });
  return h('div', { class: 'mods' },
    other.length ? [...other.map((o) => h('div', { class: 'mod implicit' }, h('span', { class: 'side', title: tr(o.kind) }, o.kind === 'rune' ? 'R' : o.kind === 'enchant' ? 'E' : 'I'), h('span', { class: 'txt' }, o.label), h('span', { class: 'tags' }, h('span', { class: 'flag' }, tr(o.kind))))), sep()] : null,
    pre.map(row), open(it.open.prefix, 'P'), pre.length || suf.length ? sep() : null, suf.map(row), open(it.open.suffix, 'S'));
}

const TABS: [Tab, string][] = [['options', 'Moves'], ['price', 'Price'], ['odds', 'Odds'], ['target', 'Target'], ['ai', 'AI coach'], ['settings', 'Settings']];
function renderTabs() {
  fill($('tabs'), TABS.map(([id, label]) => h('button', { class: S.tab === id ? 'on' : '', onclick: () => { S.tab = id; if (id === 'target') void loadLadders(); if (id === 'price' && !S.price.result && !S.price.busy) void runPrice(); render(); } }, t(label))));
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
      h('tr', {}, h('th', {}, t('Move')), h('th', { class: 'num' }, t('Done now')), h('th', { class: 'num' }, t('Closer')), h('th', { class: 'num' }, t('Exp. cost'))),
      p.ranked.map((r) => h('tr', { title: `${tr(r.label)}\n${t('Costs {c} per use · {p} chance to lose progress', { c: ex(r.cost, r.costEstimate), p: pct(r.pLoss) })}` }, h('td', {}, h('div', { class: 'move sm' }, r.items.length ? icons(r.items, 20, missingOf(r.items)) : null, h('span', {}, tr(r.label)))), h('td', { class: 'num' }, oneIn(r.pDone)), h('td', { class: 'num' }, pct(r.pGain)), h('td', { class: 'num' }, ex(r.expected))))),
    p.approx.length ? h('div', { class: 'hint' }, p.approx.map(tr).join(' ')) : null,
    h('div', { class: 'hint' }, `${t('{n} states', { n: p.states.toLocaleString(loc()) })} · ${(p.ms / 1000).toFixed(1)} s${p.truncated ? t(' · search truncated') : ''}`)];
  }
  const all = S.a?.advice?.options ?? [];
  if (!all.length) return h('div', { class: 'hint' }, t(S.a ? 'No currency move changes this item.' : 'Copy an item first.'));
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
  hidden > 0 || S.allMoves ? h('button', { class: 'more', onclick: () => { S.allMoves = !S.allMoves; renderTab(); } }, S.allMoves ? t('Show fewer') : `${t('Show {n} more', { n: hidden })}${other.length ? t(' ({n} need currency you have not ticked)', { n: other.length }) : ''}`) : null,
  h('details', { open: !!S.spend },
    h('summary', {}, t('What can my currency do?')),
    spendBlock())];
}

function oddsTab() {
  const odds = S.a?.odds ?? [];
  if (!odds.length) return h('div', { class: 'hint' }, t(S.a ? 'Odds show for magic and rare items.' : 'Copy an item first.'));
  const f = S.oddsFilter.toLowerCase();
  const list = odds.filter((l) => !f || l.label.toLowerCase().includes(f)).sort((a, b) => b.p - a.p);
  return [
    h('div', { class: 'hint' }, t('Chance that one new random modifier (Exalted Orb, no omen) is this one, and of its best tier.')),
    h('input', { type: 'text', placeholder: t('Filter (life, fire, speed…)'), value: S.oddsFilter, style: 'width:100%', oninput: (e: Event) => { S.oddsFilter = (e.target as HTMLInputElement).value; renderTabKeepFocus(); } }),
    h('table', { style: 'margin-top:6px' },
      h('tr', {}, h('th', {}, t('Modifier')), h('th', { class: 'num' }, t('Any tier')), h('th', { class: 'num' }, t('Best tier here'))),
      list.slice(0, 80).map((l) => {
        const top = l.tiers[0];
        return h('tr', {},
          h('td', {}, h('span', { class: 'faint' }, l.side === 'prefix' ? 'P ' : 'S '), l.label, !l.known ? h('span', { class: 'warn', title: t('Weight unknown, estimated') }, ' ?') : null,
            h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(100, l.p * 400)}%` }))),
          h('td', { class: 'num' }, oneIn(l.p)),
          h('td', { class: 'num' }, top ? `T${top.tier}: ${oneIn(top.p)}` : '—'));
      })),
  ];
}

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
    const l = ladderOf(m), tierList = l?.tierList ?? [];
    const all = tierList.length || 1;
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
    mods: S.draft.map((d) => ({ match: d.match, key: d.key, side: (d.side || undefined) as 'prefix' | undefined, maxTier: d.tierList.length > 1 && d.maxTier < d.tierList.length ? d.maxTier : undefined })),
  };
}
const draftDirty = () => (S.cfg.target ? draftKey(draftSpec()) !== S.draftBase : S.draft.length > 0);

function clearTarget() {
  S.draft = []; S.draftNeed = undefined; S.draftOf = ''; S.draftBase = ''; draftPrice = {};
  if (S.cfg.target) void setConfig({ target: undefined }); else renderTab();
}

/** Prices that belong to the target: saved at once when a target exists, else kept for "Plan it". */
function setDraftPrice(k: 'base' | 'buy', v: number | undefined) {
  draftPrice = { ...draftPrice, [k]: v };
  const t = S.cfg.target;
  if (t) void setConfig({ target: { ...t, [k === 'base' ? 'basePrice' : 'buyPrice']: v } });
}

function draftRow(d: DraftMod, i: number, ilvl: number) {
  const L = d.tierList.length;
  const tier = (k: number) => d.tierList[k - 1];
  const opt = (k: number) => `${k === 1 ? 'T1' : k === L ? t('Any tier') : `T1-T${k}`}${tier(k).min ? ` · ${tier(k).min}+` : ''}${tier(k).level > ilvl ? ` · ${t('ilvl {n}', { n: tier(k).level })}` : ''}`;
  const low = L > 0 && tier(d.maxTier).level > ilvl;
  return h('div', { class: 'treq' },
    h('span', { class: 'faint', title: tr(d.side) }, d.side === 'prefix' ? 'P' : 'S'),
    h('span', { class: 'treq-l' }, d.match, low ? h('div', { class: 'sub bad' }, t('Needs item level {n}. This item is {i}.', { n: tier(d.maxTier).level, i: ilvl })) : null),
    L > 1
      ? h('select', { title: t('Worst tier you accept, and its lowest roll'), onchange: (e: Event) => { d.maxTier = Number((e.target as HTMLSelectElement).value); renderTab(); } },
        Array.from({ length: L }, (_, k) => h('option', { value: k + 1, selected: k + 1 === d.maxTier }, opt(k + 1))))
      : h('span', { class: 'faint' }, L ? 'T1' : t('any tier')),
    h('button', { class: 'icon-btn', title: t('Remove'), onclick: () => { S.draft.splice(i, 1); renderTab(); } }, '✕'));
}

function targetTab() {
  if (!S.a?.ok || !S.a.item) return h('div', { class: 'hint' }, t('Copy an item first: the target is built for that item class.'));
  const it = S.a.item, tgt = S.cfg.target;
  const f = S.ladderFilter.toLowerCase();
  const picked = new Set(S.draft.map((d) => d.key ?? d.match));
  const avail = S.ladders.filter((l) => !picked.has(l.key) && !picked.has(l.label) && (!f || l.label.toLowerCase().includes(f)));
  const cap = /jewel/i.test(it.pool) ? 2 : 3;
  const n = S.draft.length, nP = S.draft.filter((d) => d.side === 'prefix').length, nS = n - nP;
  const need = S.draftNeed && S.draftNeed < n ? S.draftNeed : n;
  const over = need === n && (nP > cap || nS > cap);
  const dirty = draftDirty();
  const unit = budgetUnit();
  const bex = budgetEx();
  const numIn = (value: number | undefined, ph: string, set: (v: number | undefined) => void, step = 1) => h('input', {
    type: 'number', min: 0, step, value: value ?? '', placeholder: ph,
    onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; set(v === '' || !(Number(v) > 0) ? undefined : Number(v)); },
  });
  const buyIn = draftPrice.buy == null ? undefined : unit === 'div' ? Math.round((draftPrice.buy / divEx()) * 10) / 10 : Math.round(draftPrice.buy);
  return [
    !n && !tgt ? h('div', { class: 'hint' }, t('Pick the modifiers your finished item needs and set a budget. Omenry finds the cheapest way and shows each click.')) : null,
    tgt?.pool && tgt.pool !== it.pool ? h('div', { class: 'notice' }, t('Your saved target is for another item type. Clear it, or copy an item of that type.')) : null,
    h('h4', {}, t('My target · {p}/{c} prefixes · {s}/{c} suffixes', { p: nP, s: nS, c: cap })),
    n ? h('div', { class: 'tmods' }, S.draft.map((d, i) => draftRow(d, i, it.ilvl))) : h('div', { class: 'hint' }, t('Nothing picked yet. Search below.')),
    n >= 2 ? h('div', { class: 'row' }, h('label', {}, t('Need')),
      h('select', { onchange: (e: Event) => { const v = Number((e.target as HTMLSelectElement).value); S.draftNeed = v >= n ? undefined : v; renderTab(); } },
        Array.from({ length: n }, (_, k) => n - k).map((k) => h('option', { value: k, selected: k === need }, k === n ? t('All {n}', { n }) : t('Any {k} of {n}', { k, n })))),
      h('span', { class: 'faint' }, need < n ? t('Done when any {k} are on the item.', { k: need }) : t('Done when all are on the item.'))) : null,
    over ? h('div', { class: 'sub bad' }, t('An item has {c} prefixes and {c} suffixes at most. Remove one, or set Need to any {k}.', { c: cap, k: n - 1 })) : null,
    h('div', { class: 'row' },
      h('button', { class: `btn ${dirty ? 'primary' : ''}`, disabled: !n || over || !dirty, onclick: () => void setConfig({ target: draftSpec() }) }, t(tgt ? (dirty ? 'Update plan' : 'Planned') : 'Plan it')),
      tgt || n ? h('button', { class: 'btn', onclick: clearTarget }, t(tgt ? 'Clear target' : 'Clear')) : null,
      dirty && tgt ? h('span', { class: 'sub warn' }, t('Changes not planned yet.')) : null),
    h('h4', {}, t('Budget')),
    h('div', { class: 'row' },
      numIn(S.cfg.budget, t('budget'), (v) => void setConfig({ budget: v ?? (unit === 'div' ? 1 : 500) }), unit === 'div' ? 0.1 : 10),
      h('select', { title: t('Budget unit'), onchange: (e: Event) => { const u = (e.target as HTMLSelectElement).value as 'ex' | 'div'; void setConfig({ budgetUnit: u, budget: u === 'div' ? Math.round((bex / divEx()) * 100) / 100 : Math.round(bex) }); } },
        h('option', { value: 'ex', selected: unit === 'ex' }, t('exalts')), h('option', { value: 'div', selected: unit === 'div' }, t('divines'))),
      h('span', { class: 'faint' }, unit === 'div' ? `≈ ${Math.round(bex)} ex` : bex >= divEx() ? `≈ ${(bex / divEx()).toFixed(1)} div` : '')),
    h('div', { class: 'row' },
      h('label', { title: t('What a fresh base of this type costs you. Used when the plan says to start over.') }, t('Fresh base')),
      numIn(draftPrice.base, '1', (v) => setDraftPrice('base', v)), h('span', { class: 'faint' }, 'ex'),
      h('label', { title: t('What the finished item costs on trade. Optional: compares crafting with buying.'), style: 'margin-left:8px' }, t('Buy price')),
      numIn(buyIn, t('optional'), (v) => setDraftPrice('buy', v == null ? undefined : unit === 'div' ? v * divEx() : v), unit === 'div' ? 0.1 : 10),
      h('span', { class: 'faint' }, unit)),
    h('div', { class: 'sub' }, S.cfg.allowed == null ? t('Plans may use any currency. ') : t('Plans use only your {n} ticked currencies. ', { n: S.cfg.allowed.length }),
      h('button', { class: 'linkish', onclick: () => void openPicker() }, t(S.cfg.allowed == null ? 'Choose mine' : 'Change'))),
    h('h4', {}, t('Add a modifier')),
    h('input', { type: 'text', placeholder: t('Search (spirit, minion, life…)'), value: S.ladderFilter, style: 'width:100%', oninput: (e: Event) => { S.ladderFilter = (e.target as HTMLInputElement).value; renderTabKeepFocus(); } }),
    h('div', { class: 'list', style: 'margin-top:6px' }, avail.slice(0, 60).map((l) => h('div', {
      class: 'pick', onclick: () => {
        if (S.draft.length >= 6) { toast(t('Six modifiers at most.')); return; }
        const tl = l.tierList ?? [];
        const first = tl.findIndex((x) => x.level <= it.ilvl) + 1; // best tier this item level can roll (0: none)
        S.draft.push({ key: l.key, match: l.label, side: l.side, maxTier: tl.length ? Math.min(tl.length, first ? first + 1 : tl.length) : 1, tierList: tl });
        renderTab();
      },
    }, h('span', {}, h('span', { class: 'faint' }, l.side === 'prefix' ? 'P ' : 'S '), l.label, l.desecrated ? h('span', { class: 'flag desecrated', style: 'margin-left:4px' }, t('desecrated')) : null),
    h('span', { class: 'faint' }, l.tierList?.length > 1 ? t('{n} tiers', { n: l.tierList.length }) : '')))),
    !S.ladders.length ? h('div', { class: 'hint' }, h('span', { class: 'spin' }), t(' Loading modifiers…')) : null,
  ];
}
const shortName = (label: string) => label.split(' / ')[0].replace(/[#%+]/g, '').replace(/^\s*(to|of)\s+/i, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ');
// The saved name stays in English (it is data); tr() shows the "Any N: " prefix in the panel language.
const targetName = (labels: string[], need?: number) => `${need && need < labels.length ? `Any ${need}: ` : ''}${labels.map(shortName).join(' + ')}`.slice(0, 60);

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
const age = (iso: string) => { const m = (Date.now() - Date.parse(iso)) / 60000; return m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} ${t('d')}`; };

/** Price line for the verdict strip. */
function priceLine() {
  const r = S.price.result;
  if (S.price.busy) return h('div', { class: 'v-price' }, h('span', { class: 'spin' }), t(' checking the trade site…'));
  if (S.price.error) return h('div', { class: 'v-price bad' }, tr(S.price.error));
  if (!r) return h('div', { class: 'v-price' }, h('button', { class: 'linkish', onclick: () => { S.tab = 'price'; render(); void runPrice(); } }, t('Price check on the trade site')));
  return null; // the price verdict replaces the grade verdict in the title
}

function priceTab() {
  const p = S.price, r = p.result, f = p.filters;
  if (!S.a?.ok) return h('div', { class: 'hint' }, t('Copy an item first.'));
  const changed = () => { p.dirty = true; renderTabKeepFocus(); };
  const numIn = (x: { min?: number }, step = 1) => h('input', {
    type: 'number', step, value: x.min ?? '', placeholder: 'min', style: 'width:64px',
    onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value; x.min = v === '' ? undefined : Number(v); changed(); },
  });
  const check = (x: { enabled: boolean }) => h('input', { type: 'checkbox', checked: x.enabled, onchange: (e: Event) => { x.enabled = (e.target as HTMLInputElement).checked; changed(); } });
  const row = (x: { enabled: boolean }, label: Kids, tail: Child, title = '') => h('label', { class: `pf ${x.enabled ? 'on' : ''}`, title }, check(x), h('span', { class: 'pf-txt' }, label), tail ?? h('span'));
  const statRow = (st: StatFilter) => row(st, [st.text, st.tier ? h('span', { class: `tier t${st.tier}` }, ` T${st.tier}`) : null, st.kind !== 'explicit' ? h('span', { class: 'flag' }, ` ${tr(st.kind)}`) : null], numIn(st), tr(st.note ?? ''));
  const propRow = (pr: PropFilter) => row(pr, pr.text, numIn(pr, 0.1));
  const rangeRow = (label: string, x: RangeToggle) => row(x, label, numIn(x));
  const conf: Record<string, string> = { high: 'high confidence', medium: 'medium confidence', low: 'low confidence' };
  return [
    r ? h('div', { class: `price-box p-${r.verdict.kind}` },
      h('div', { class: 'price-main' },
        h('div', {},
          h('div', { class: 'big' }, tr(r.verdict.text)),
          r.estimate
            ? h('div', { class: 'sub' }, t('Worth '), exMoney(r.estimate.low, 14), t(' to '), exMoney(r.estimate.high, 14), ` · ${conf[r.estimate.confidence] ? t(conf[r.estimate.confidence]) : r.estimate.confidence} · ${t('{n} listed', { n: r.total.toLocaleString(loc()) })}`)
            : h('div', { class: 'sub' }, t('{n} listed', { n: r.total.toLocaleString(loc()) }))),
        r.verdict.listAt ? h('div', { class: 'list-at' }, h('div', { class: 'sub' }, t('List at')), money(r.verdict.listAt.amount, r.verdict.listAt.currency, 22)) : null),
      r.verdict.loosen ? h('div', { class: 'hint' }, t('Few results: untick a filter or lower a minimum, then search again.')) : null,
      r.warning ? h('div', { class: 'hint' }, tr(r.warning)) : null) : null,
    p.error ? h('div', { class: 'notice' }, tr(p.error)) : null,
    h('div', { class: 'row' },
      h('button', { class: `btn ${p.dirty || !r ? 'primary' : ''}`, disabled: p.busy || !f, onclick: () => void runPrice(true) }, t(p.busy ? 'Searching…' : p.dirty ? 'Search with these filters' : 'Search again')),
      r?.url ? h('button', { class: 'btn', onclick: () => api.openExternal(r.url) }, t('Open on trade site')) : null,
      p.busy ? h('span', { class: 'spin' }) : null),
    f ? [
      f.stats.length ? [h('h4', {}, t('Modifiers')), h('div', { class: 'pfs' }, f.stats.map(statRow))] : null,
      h('h4', {}, t('Item')),
      f.summary ? h('div', { class: 'hint' }, tr(f.summary)) : null,
      h('div', { class: 'pfs' },
        f.item.name ? row(f.item.name, f.item.name.value, null) : null,
        row(f.item.baseType, t('Base: {b}', { b: f.item.baseType.value }), null),
        f.item.category ? row(f.item.category, t('Any {c}', { c: f.item.category.label }), null) : null,
        rangeRow(t('Item level'), f.item.ilvl), rangeRow(t('Quality'), f.item.quality), rangeRow(t('Rune sockets'), f.item.sockets),
        row(f.item.corrupted, t(f.item.corrupted.value ? 'Corrupted only' : 'Not corrupted'), null),
        f.item.props.map(propRow)),
    ] : p.busy ? null : h('div', { class: 'hint' }, t('Press Search to price this item.')),
    r?.listings.length ? [
      h('h4', {}, t('Cheapest listings ({n} of {m})', { n: r.listings.length, m: r.total.toLocaleString(loc()) })),
      h('table', {}, r.listings.map((l) => h('tr', { class: l.ignored ? 'missing' : '', title: l.ignored ? t('Not counted: {why}', { why: tr(l.ignored) }) : (l.mods ?? []).join('\n') },
        h('td', {}, money(l.amount, l.currency, 15)),
        h('td', { class: 'num faint' }, l.ex != null ? `${num(l.ex)} ex` : ''),
        h('td', { class: 'num faint' }, age(l.indexed)),
        h('td', { class: 'faint' }, l.ignored ? t('not counted') : l.instantBuyout ? t('instant buyout') : l.online ? t('online') : '')))),
    ] : null,
    h('div', { class: 'hint' }, t('Official trade site, read only: one search and one fetch per check, rate limits respected.')),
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
  return h('div', { class: 'card banner' },
    h('div', {}, h('b', {}, t('Which currency do you use?')), t(' Tick it once; advice then sticks to it.')),
    h('button', { class: 'btn primary', onclick: () => void openPicker() }, t('Choose')));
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
  if (!S.cfg.aiEnabled) return h('div', { class: 'hint' }, t('The AI coach is off (Settings).'));
  const wish = h('textarea', { placeholder: t('What do you want? e.g. "I am leveling, more DPS on my bow" or "T1 life, 2 res and movement speed boots"'), value: S.ai.wish, oninput: (e: Event) => { S.ai.wish = (e.target as HTMLTextAreaElement).value; } }) as HTMLTextAreaElement;
  const q = h('input', { type: 'text', placeholder: t('Ask the coach (or leave empty: "what next and why?")'), style: 'flex:1', value: S.ai.q, oninput: (e: Event) => { S.ai.q = (e.target as HTMLInputElement).value; } }) as HTMLInputElement;
  const busy = S.ai.busy;
  return [
    h('h4', {}, t('Say what you want')),
    wish,
    h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: busy || !S.a?.ok, onclick: () => void doAiGoal(wish.value) }, t('Set my goal')),
      h('span', { class: 'faint' }, t('Uses your own claude (no API key).'))),
    S.ai.note ? h('div', { class: 'sub good' }, S.ai.note) : null,
    h('h4', {}, t('Coach')),
    h('div', { class: 'row' }, q, h('button', { class: 'btn', disabled: busy || !S.a?.ok, onclick: () => void doAiExplain(q.value) }, t('Ask')),
      busy ? h('button', { class: 'btn', onclick: () => api.aiCancel() }, t('Stop')) : null),
    S.ai.status && busy ? h('div', { class: 'hint' }, h('span', { class: 'spin' }), ` ${tr(S.ai.status)}`) : null,
    S.ai.out ? h('div', { class: 'ai-out', id: 'ai-out' }, S.ai.out) : null,
  ];
}

async function doAiGoal(wish: string) {
  if (!wish.trim()) return;
  S.ai = { ...S.ai, busy: true, status: 'starting', note: '' }; renderTab();
  try { const r = await api.aiGoal(wish); S.ai.note = `${r.kind === 'target' ? t('Target set') : t('Goal set')}: ${r.note}${r.errors?.length ? ` (${r.errors.map(tr).join(' ')})` : ''}`; if (r.kind === 'target') { S.draft = []; void loadLadders(); } } catch (e) { S.ai.note = ''; toast(errText(e)); }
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
    h('div', { class: 'row' }, h('label', { style: 'width:120px' }, t('Language')), h('select', { onchange: (e: Event) => void setConfig({ lang: (e.target as HTMLSelectElement).value as Config['lang'] }) },
      LANGS.map((l) => h('option', { value: l.id, selected: (c.lang ?? 'auto') === l.id }, l.id === 'auto' ? t('Auto (system language)') : l.label))),
      h('span', { class: 'faint' }, t('Item and modifier names stay in English, as the game copies them.'))),
    text('league', t('League'), t('current league (auto)')),
    keyField('copyKey', t('Copy item key'), 'Ctrl+Alt+C'),
    h('div', { class: 'hint' }, isNativeCopy(c.copyKey) ? t("The game's own copy key: nothing is sent to the game.") : t('Each press of {k} makes Omenry press Ctrl+Alt+C once in the game. Backspace on the field: back to Ctrl+Alt+C.', { k: c.copyKey })),
    keyField('overlayKey', t('Show/hide key'), 'Shift+Space'),
    text('windowTitle', t('Game window'), 'Path of Exile 2'),
    check('allowDesecration', t('Plans may use desecration (bones)')),
    check('allowFracture', t('Plans may use Fracturing Orbs')),
    check('aiEnabled', t('AI coach (runs your local claude)')),
    h('div', { class: 'row' }, h('label', { style: 'width:120px' }, t('AI model')), h('select', { onchange: (e: Event) => void setConfig({ aiModel: (e.target as HTMLSelectElement).value as Config['aiModel'] }) },
      ['haiku', 'sonnet', 'opus'].map((m) => h('option', { value: m, selected: c.aiModel === m }, m)))),
    text('claudePath', t('claude path'), 'auto'),
    h('h4', {}, t('Prices')),
    h('div', { class: 'hint' }, p && p.count ? `poe.ninja · ${p.league} · ${t('{n} items', { n: p.count })} · 1 div = ${Math.round(p.divineInEx)} ex · ${new Date(p.updated).toLocaleTimeString(loc())}` : t('Estimated prices (poe.ninja not loaded yet).')),
    h('button', { class: 'btn', onclick: () => void api.refreshPrices().then(() => toast(t('Prices refreshed'))) }, t('Refresh prices')),
    h('h4', {}, t('Updates')),
    updateBlock(),
    h('h4', {}, t('Fair play')),
    h('div', { class: 'hint' }, t('The tool only reads the item you copy, once per key press. It never clicks in the game and never reads its memory or screen. With a custom copy key, it presses Ctrl+Alt+C once for you: one action of yours, one result.')),
  ];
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
function keyField(key: 'copyKey' | 'overlayKey', label: string, def: string) {
  const shown = () => S.cfg[key] || def;
  return h('div', { class: 'row' }, h('label', { style: 'width:120px' }, label),
    h('input', {
      type: 'text', readonly: true, class: 'key-input', value: shown(), title: t('Click, then press the new key. Backspace: default.'), style: 'flex:1',
      onfocus: (e: Event) => { (e.target as HTMLInputElement).value = t('Press a key…'); },
      onblur: (e: Event) => { (e.target as HTMLInputElement).value = shown(); },
      onkeydown: (e: KeyboardEvent) => {
        e.preventDefault();
        const el = e.target as HTMLInputElement;
        if (e.key === 'Backspace' || e.key === 'Delete') { void setConfig({ [key]: def }); el.blur(); return; }
        const acc = accelerator(e);
        if (!acc) return;
        if (key === 'copyKey' && !isNativeCopy(acc) && /Shift/.test(acc)) { toast(t('Use a copy key without Shift: F-keys, Ctrl+key or Alt+key.')); return; }
        if (key === 'copyKey' && acc === S.cfg.overlayKey || key === 'overlayKey' && acc === S.cfg.copyKey) { toast(t('{k} is already the other key.', { k: acc })); return; }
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
  return h('div', {},
    h('div', { class: 'hint' }, line),
    u.status === 'ready' ? h('button', { class: 'btn primary', onclick: () => api.installUpdate() }, t('Restart and update'))
      : u.status !== 'disabled' ? h('button', { class: 'btn', disabled: u.status === 'checking' || u.status === 'downloading', onclick: () => void api.checkUpdate() }, t('Check for updates')) : null);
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

function renderTabKeepFocus() {
  const act = document.activeElement as HTMLInputElement | null;
  const ph = act?.placeholder, pos = act?.selectionStart;
  renderTab();
  if (ph) { const el = $('tab').querySelector<HTMLInputElement>(`[placeholder="${CSS.escape(ph)}"]`); if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); } }
}

// ---------- actions ----------
async function setConfig(p: Partial<Config>) {
  try { S.cfg = await api.setConfig(p); } catch (e) { toast(errText(e)); }
  if ('lang' in p) applyLang();
  syncDraft();
  if ('target' in p) S.tab = p.target ? 'target' : S.tab;
  render();
}
const errText = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast'); el.textContent = tr(msg); el.hidden = false;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { el.hidden = true; }, 4000);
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
  S.mode = st.mode; S.cfg = st.config; S.a = st.analysis; S.goals = st.goals; S.prices = st.prices; S.interactive = st.interactive; S.attached = !!st.attached; S.icons = st.icons ?? {}; S.update = st.update;
  applyLang();
  $('panel').hidden = S.mode === 'overlay' && !S.a;
  placePanel(); enableDrag();
  $('btn-close').onclick = () => (S.mode === 'overlay' ? setVisible(false) : window.close());
  $('btn-cur').onclick = () => (S.picker.open ? closePicker() : void openPicker());
  $('modal').onclick = () => closePicker();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picker.open) closePicker(); });
  watchPointer();
  api.onAnalysis((a) => {
    const newItem = !S.a?.item || !a.item || S.a.item.base !== a.item.base || S.a.item.pool !== a.item.pool;
    const sameItem = !!S.a?.item && !!a.item && S.a.item.name === a.item.name && JSON.stringify(S.a.item.mods) === JSON.stringify(a.item.mods);
    // While a plan is recomputed (budget or target change), keep showing the last one for this item.
    if (a.planPending && !a.plan && sameItem && S.a?.plan) a = { ...a, plan: S.a.plan };
    S.a = a; if (newItem) { S.ladders = []; if (!S.cfg.target) S.draft = []; S.spend = undefined; if (S.tab === 'target') void loadLadders(); }
    if (!sameItem) { S.price = { filters: undefined, result: undefined, busy: false, error: '', dirty: false }; if (S.tab === 'price' && a.ok) void runPrice(); }
    if (a.ok && a.item && S.mode === 'overlay') $('panel').hidden = false;
    // Plan updates for the same item leave the target builder alone (an open tier list would close).
    if (sameItem && S.tab === 'target') { renderHead(); renderGoals(); renderBody(); renderFoot(); reportRect(); } else render();
  });
  api.onConfig((c) => { S.cfg = c; applyLang(); syncDraft(); render(); });
  api.onToast(toast);
  api.onPanel((p) => { setVisible(p.visible); render(); });
  api.onInteractive((v) => { S.interactive = v; render(); });
  api.onAttached((v) => { S.attached = v; renderFoot(); });
  api.onPrices((p) => { S.prices = p; S.catalog = undefined; render(); });
  api.onAiDelta((d) => { S.ai.out += d; const el = document.getElementById('ai-out'); if (el) el.textContent = S.ai.out; else if (S.tab === 'ai') renderTab(); });
  api.onUpdate((u) => { S.update = u; renderFoot(); if (S.tab === 'settings') renderTab(); });
  api.onAiStatus((s) => { S.ai.status = s; if (S.tab === 'ai' && S.ai.busy) renderTabKeepFocus(); });
  new ResizeObserver(() => reportRect()).observe($('panel'));
  window.addEventListener('resize', () => { placePanel(); reportRect(); });
  // Standalone: paste an item with Ctrl+V anywhere.
  window.addEventListener('paste', (e) => { const txt = e.clipboardData?.getData('text') ?? ''; if (/^(Item Class|Rarity):/m.test(txt)) void api.analyzeText(txt); });
  render();
}
void boot();
