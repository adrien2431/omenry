// Price check on the official PoE2 trade site (pathofexile.com/trade2), like Exiled Exchange 2.
// Main process only (Node 22 / Electron). Takes a fetch-compatible function: electron `net.fetch` in the app,
// global fetch in tests. One price check = one search + one fetch (10 listings), behind a rate limiter that
// follows the X-Rate-Limit-* headers. Trade data (stats, items, static, leagues) is cached on disk for a day.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { priceOf, type ParsedItem, type ParsedMod, type PriceTable } from '@omenry/engine';
import type {
  DefaultFilterOptions, ExchangeOffer, ExchangeResult, ItemFilters, Listing, PriceCheckFilters, PriceCheckResult, PriceEstimate, PropFilter, PropId,
  StatFilter, TradeRarity, TradeStatKind, TradeStatus, Verdict,
} from '../shared/trade-types.ts';

export * from '../shared/trade-types.ts';

// ---------------------------------------------------------------- types

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<any>;
  text(): Promise<string>;
}
export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<FetchResponseLike>;

export interface TradeStatEntry { id: string; text: string; type: string }
export interface TradeLeague { id: string; realm?: string; text: string }
export interface TradeData {
  stats: { result: { id: string; label: string; entries: TradeStatEntry[] }[] };
  items: { result: { id: string; label: string; entries: { type: string; name?: string; text?: string; flags?: { unique?: boolean } }[] }[] };
  static: { result: { id: string; label: string | null; entries: { id: string; text: string }[] }[] };
  leagues: { result: TradeLeague[] };
}

export const TRADE_SITE = 'https://www.pathofexile.com';
export const DEFAULT_UA = 'omenry/0.1 (price check)';
const DATA_MAX_AGE = 24 * 3600_000;
/** Leagues are checked hourly. A new league (a launch) comes with new stats and items: those are refetched as soon as
 *  the league list changes, whatever the age of their cache. */
const LEAGUES_MAX_AGE = 3600_000;
const RESULT_TTL = 5 * 60_000;
/** Listings fetched per check: the fetch endpoint takes at most 10 ids. */
const FETCH_COUNT = 10;

export class RateLimitError extends Error {
  constructor(public retryInSec: number) {
    super(`Rate limited, retry in ${retryInSec}s`);
    this.name = 'RateLimitError';
  }
}

export class TradeApiError extends Error {
  constructor(message: string, public status?: number) { super(message); this.name = 'TradeApiError'; }
}

// ---------------------------------------------------------------- rate limiter

interface Rule { max: number; period: number; penalty: number; hits: number[] }

/**
 * One limiter per trade policy (search, fetch, data). Each server rule ("max:period:penalty") keeps its own list of
 * request times; after each answer the server state ("hits:period:active penalty") replaces our count for that rule,
 * so hits from another app on the same IP (EE2, the website) are counted too. Requests of one policy are queued.
 */
export class RateLimiter {
  private rules: Rule[];
  private blockedUntil = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    public readonly name: string,
    rules: { max: number; period: number; penalty: number }[] = [{ max: 1, period: 5, penalty: 60 }],
    private now: () => number = Date.now,
  ) { this.rules = rules.map((r) => ({ ...r, hits: [] })); }

  /** Milliseconds before a request may go out (0 = now). */
  waitMs(t = this.now()): number {
    let wait = Math.max(0, this.blockedUntil - t);
    for (const r of this.rules) {
      const window = (r.period + 1) * 1000; // 1 s margin for clock and latency drift
      const inWindow = r.hits.filter((h) => h > t - window).sort((a, b) => a - b);
      if (inWindow.length >= r.max) wait = Math.max(wait, inWindow[inWindow.length - r.max] + window - t);
    }
    return wait;
  }

  /** Waits for a slot (queued), or throws RateLimitError when the wait would exceed maxWaitMs. */
  acquire(maxWaitMs: number, sleep: (ms: number) => Promise<void>): Promise<void> {
    const run = async () => {
      const wait = this.waitMs();
      if (wait > maxWaitMs) throw new RateLimitError(Math.ceil(wait / 1000));
      if (wait > 0) await sleep(wait);
      const t = this.now();
      for (const r of this.rules) {
        r.hits.push(t);
        r.hits = r.hits.filter((h) => h > t - (r.period + 1) * 1000);
      }
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** Reads X-Rate-Limit-Rules / X-Rate-Limit-<rule> / -State and Retry-After. */
  update(headers: { get(name: string): string | null }, status?: number) {
    const t = this.now();
    const ruleNames = headers.get('x-rate-limit-rules')?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
    const rules: Rule[] = [];
    for (const name of ruleNames) {
      const limits = parseTriples(headers.get(`x-rate-limit-${name}`));
      const states = parseTriples(headers.get(`x-rate-limit-${name}-state`));
      limits.forEach(([max, period, penalty], i) => {
        const old = this.rules.find((r) => r.max === max && r.period === period && !rules.includes(r));
        const window = (period + 1) * 1000;
        const rule: Rule = { max, period, penalty, hits: (old?.hits ?? []).filter((h) => h > t - window).sort((a, b) => a - b) };
        const st = states[i];
        if (st) {
          const [hits, , active] = st;
          // The server count wins: pad with "now" (hits we did not make: other clients on this IP), or drop our oldest.
          while (rule.hits.length < hits) rule.hits.push(t);
          if (rule.hits.length > hits) rule.hits = rule.hits.slice(rule.hits.length - hits);
          if (active > 0) this.blockedUntil = Math.max(this.blockedUntil, t + active * 1000);
        }
        rules.push(rule);
      });
    }
    if (rules.length) this.rules = rules;
    const ra = Number(headers.get('retry-after'));
    if (ra > 0) this.blockedUntil = Math.max(this.blockedUntil, t + ra * 1000);
    else if (status === 429) this.blockedUntil = Math.max(this.blockedUntil, t + 60_000);
  }

  describe(): string { return this.rules.map((r) => `${r.hits.length}/${r.max} per ${r.period}s`).join(', '); }
  /** The rules in force, as the site states them ("max:period:penalty"). */
  rulesText(): string { return this.rules.map((r) => `${r.max}:${r.period}:${r.penalty}`).join(','); }
}

function parseTriples(s: string | null): number[][] {
  if (!s) return [];
  return s.split(',').map((p) => p.split(':').map(Number)).filter((a) => a.length >= 3 && a.every(Number.isFinite));
}

// ---------------------------------------------------------------- stat matching

const STAT_TYPES = ['explicit', 'implicit', 'fractured', 'desecrated', 'crafted', 'enchant', 'rune', 'pseudo', 'skill', 'sanctum'] as const;

/** Lower case, "+#" -> "#", no markup, single spaces. Trade texts and item lines go through the same function. */
export function normalizeTemplate(s: string): string {
  return s
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\+#/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Numbers in a stat line, in order ("Adds 10 to 273 Lightning Damage" -> [10, 273]). */
export function lineNumbers(line: string): number[] {
  return [...line.replace(/\[[^\]|]+\|([^\]]+)\]/g, '$1').matchAll(/[+-]?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
}

export interface StatIndex {
  /** type -> normalized template -> entries (several when the site lists duplicates). */
  byType: Map<string, Map<string, TradeStatEntry[]>>;
  byId: Map<string, TradeStatEntry>;
  /** type -> plural-blind template (see looseTemplate) -> entries: last resort for "Has 2 Charm Slots" vs the site's
   *  "Has # Charm Slot". */
  loose?: Map<string, Map<string, TradeStatEntry[]>>;
}

/** A normalized template with plural "s" dropped from words of 4+ letters: the item says "Has 2 Charm Slots", the
 *  trade site lists "Has # Charm Slot". */
export function looseTemplate(tpl: string): string {
  return tpl.replace(/\b([a-z]{3,})s\b/g, '$1');
}

export function buildStatIndex(stats: TradeData['stats']): StatIndex {
  const byType = new Map<string, Map<string, TradeStatEntry[]>>();
  const loose = new Map<string, Map<string, TradeStatEntry[]>>();
  const byId = new Map<string, TradeStatEntry>();
  const put = (into: Map<string, Map<string, TradeStatEntry[]>>, type: string, k: string, e: TradeStatEntry) => {
    let m = into.get(type);
    if (!m) into.set(type, (m = new Map()));
    const list = m.get(k) ?? [];
    if (!list.some((x) => x.id === e.id)) list.push(e);
    m.set(k, list);
  };
  for (const group of stats.result) {
    for (const e of group.entries) {
      const type = e.id.split('.')[0];
      // Multi-line stats: index the full text and the first line.
      const keys = new Set([normalizeTemplate(e.text), normalizeTemplate(e.text.split('\n')[0])]);
      for (const k of keys) { put(byType, type, k, e); put(loose, type, looseTemplate(k), e); }
      byId.set(e.id, e);
    }
  }
  return { byType, byId, loose };
}

export interface StatMatch {
  ids: string[];
  type: TradeStatKind;
  text: string;
  /** Value as the trade site counts it. */
  value: number;
  /** The site's stat is the opposite wording ("reduced" line vs "increased" stat): values were negated. */
  negated: boolean;
  local: boolean;
}

// 1.0 added Traps (the Shadow's weapons: physical damage, attack speed and crit are local, like any weapon).
const WEAPON_CLASS = /(Mace|Sword|Axe|Bow|Crossbow|Wand|Sta(ff|ves)|Quarterstaff|Spear|Flail|Dagger|Claw|Sceptre|Talisman|Warstaff|Trap)/i;
// 1.0 split shields into Tower Shields, Crest Shields and Targes (all still Shields).
const ARMOUR_CLASS = /(Body Armour|Helmet|Glove|Boot|Shield|Targe|Buckler|Foc(us|i))/i;
export function isWeapon(itemClass: string) { return WEAPON_CLASS.test(itemClass) && !/Quiver/i.test(itemClass); }
export function isArmour(itemClass: string) { return ARMOUR_CLASS.test(itemClass); }
function hasLocalStats(itemClass: string) { return isWeapon(itemClass) || isArmour(itemClass); }
/** Armour pieces: only defences and block are local (attack speed on gloves is global). Weapons: everything. */
function preferLocal(itemClass: string, tpl: string) {
  if (isWeapon(itemClass)) return true;
  return isArmour(itemClass) && /(armour|evasion|energy shield|block)/.test(tpl);
}

/** Qualifier the site appends to a stat it lists per item kind: "#% increased Duration (Charm)", "(Flask)", "(Jewel)". */
function classQualifier(itemClass: string): string | undefined {
  if (/Charm/i.test(itemClass)) return 'charm';
  if (/Flask/i.test(itemClass)) return 'flask';
  if (/Jewel/i.test(itemClass)) return 'jewel';
  return undefined;
}

const NEGATE: [RegExp, string][] = [[/\breduced\b/, 'increased'], [/\bincreased\b/, 'reduced'], [/\bless\b/, 'more'], [/\bmore\b/, 'less']];

/**
 * Maps one item line to trade stat ids of the wanted type. Weapons and armour try the "(Local)" variant first.
 * Falls back to the opposite wording (reduced <-> increased, values negated) and, for fractured / desecrated /
 * crafted mods the site does not list in that group, to the explicit group.
 */
export function matchStat(index: StatIndex, line: string, type: TradeStatKind, itemClass: string): StatMatch | undefined {
  const tpl = normalizeTemplate(line);
  const nums = lineNumbers(line);
  const value = /^adds # to #/.test(tpl) && nums.length >= 2 ? (nums[0] + nums[1]) / 2 : nums[0] ?? 1;
  const local = preferLocal(itemClass, tpl);
  const quals = [classQualifier(itemClass), 'global'].filter(Boolean) as string[];
  const types: TradeStatKind[] = [type];
  if (type === 'fractured' || type === 'desecrated' || type === 'crafted') types.push('explicit');
  if (type === 'implicit') types.push('explicit');
  for (const t of types) {
    const m = index.byType.get(t);
    if (!m) continue;
    const tryTpl = (key: string): TradeStatEntry[] | undefined => {
      if (local) { const l = m.get(`${key} (local)`); if (l?.length) return l; }
      const g = m.get(key);
      if (g?.length) return g;
      if (!local) { const l = m.get(`${key} (local)`); if (l?.length) return l; }
      for (const q of quals) { const l = m.get(`${key} (${q})`); if (l?.length) return l; }
      return undefined;
    };
    let found = tryTpl(tpl);
    let negated = false;
    if (!found) {
      for (const [re, rep] of NEGATE) {
        if (!re.test(tpl)) continue;
        found = tryTpl(tpl.replace(re, rep));
        if (found) { negated = true; break; }
      }
    }
    if (!found) {
      // Plural-blind, and "an additional Arrow" read as "# additional Arrows" (value 1), "Loads 2 additional bolts" as
      // "Loads an additional bolt" (the site's stat value is still the count).
      const lm = index.loose?.get(t);
      const keys = [tpl, tpl.replace(/\ban additional\b/g, '# additional'), tpl.replace(/^(.*)# additional\b/, '$1an additional')];
      for (const key of new Set(keys.map(looseTemplate))) {
        found = (local ? lm?.get(`${key} (local)`) : undefined) ?? lm?.get(key) ?? (!local ? lm?.get(`${key} (local)`) : undefined);
        if (found?.length) break;
        found = undefined;
      }
    }
    if (found) {
      return { ids: found.map((e) => e.id), type: t, text: found[0].text, value: negated ? -value : value, negated, local: /\(local\)/i.test(found[0].text) };
    }
  }
  return undefined;
}

/** Trade group searched for a mod. Fractured, desecrated and crafted (essence) affixes are searched as explicit: the
 *  site's explicit filters match them too (recorded search: explicit.stat_3855016469 found it as a crafted mod on every
 *  listing), while their own groups would only find items where that very mod is fractured / desecrated / crafted. */
function kindOfMod(mod: ParsedMod): TradeStatKind {
  switch (mod.kind) {
    case 'implicit': case 'corruption': return 'implicit';
    case 'enchant': return 'enchant';
    case 'rune': return 'rune';
    default: return 'explicit';
  }
}

// ---------------------------------------------------------------- pseudo stats

const RES: { re: RegExp; ele: ('fire' | 'cold' | 'lightning')[]; chaos?: boolean }[] = [
  { re: /^#% to all resistances$/, ele: ['fire', 'cold', 'lightning'], chaos: true },
  { re: /^#% to all elemental resistances$/, ele: ['fire', 'cold', 'lightning'] },
  { re: /^#% to fire resistance$/, ele: ['fire'] },
  { re: /^#% to cold resistance$/, ele: ['cold'] },
  { re: /^#% to lightning resistance$/, ele: ['lightning'] },
  { re: /^#% to fire and cold resistances$/, ele: ['fire', 'cold'] },
  { re: /^#% to fire and lightning resistances$/, ele: ['fire', 'lightning'] },
  { re: /^#% to cold and lightning resistances$/, ele: ['cold', 'lightning'] },
  { re: /^#% to chaos resistance$/, ele: [], chaos: true },
  { re: /^#% to fire and chaos resistances$/, ele: ['fire'], chaos: true },
  { re: /^#% to cold and chaos resistances$/, ele: ['cold'], chaos: true },
  { re: /^#% to lightning and chaos resistances$/, ele: ['lightning'], chaos: true },
];
const ATTR: { re: RegExp; attrs: ('str' | 'dex' | 'int')[]; all?: boolean }[] = [
  { re: /^# to all attributes$/, attrs: ['str', 'dex', 'int'], all: true },
  { re: /^# to strength$/, attrs: ['str'] },
  { re: /^# to dexterity$/, attrs: ['dex'] },
  { re: /^# to intelligence$/, attrs: ['int'] },
  { re: /^# to strength and dexterity$/, attrs: ['str', 'dex'] },
  { re: /^# to strength and intelligence$/, attrs: ['str', 'int'] },
  { re: /^# to dexterity and intelligence$/, attrs: ['dex', 'int'] },
];

export interface PseudoTotals {
  fire: number; cold: number; lightning: number; chaos: number;
  /** Sum of elemental resistances, "all elemental" counted three times (the site's "total Elemental Resistance"). */
  ele: number;
  str: number; dex: number; int: number; allAttr: number;
  life: number; mana: number; es: number; move: number;
  /** Item lines covered by a pseudo total (normalized templates). */
  covered: Set<string>;
  resLines: number; attrLines: number; hasLife: boolean; hasMana: boolean;
}

/** Totals like the trade site's pseudo stats, over every mod on the item (implicits and runes included). */
export function pseudoTotals(parsed: ParsedItem): PseudoTotals {
  const t: PseudoTotals = { fire: 0, cold: 0, lightning: 0, chaos: 0, ele: 0, str: 0, dex: 0, int: 0, allAttr: 0, life: 0, mana: 0, es: 0, move: 0, covered: new Set(), resLines: 0, attrLines: 0, hasLife: false, hasMana: false };
  const local = hasLocalStats(parsed.itemClass);
  for (const mod of [...parsed.mods, ...(parsed.plainMods ?? []), ...parsed.otherMods]) {
    if (mod.unrevealed) continue;
    for (const line of mod.lines) {
      const tpl = normalizeTemplate(line);
      const v = lineNumbers(line)[0];
      if (v === undefined) continue;
      const res = RES.find((r) => r.re.test(tpl));
      if (res) {
        for (const e of res.ele) { t[e] += v; t.ele += v; }
        if (res.chaos) t.chaos += v;
        t.covered.add(tpl); t.resLines++;
        continue;
      }
      const at = ATTR.find((a) => a.re.test(tpl));
      if (at) {
        for (const a of at.attrs) t[a] += v;
        if (at.all) t.allAttr += v;
        t.covered.add(tpl); t.attrLines++;
        continue;
      }
      if (tpl === '# to maximum life') { t.life += v; t.hasLife = true; continue; }
      if (tpl === '# to maximum mana') { t.mana += v; t.hasMana = true; continue; }
      if (tpl === '# to maximum energy shield' && !local) { t.es += v; continue; }
      if (tpl === '#% increased movement speed') { t.move += v; continue; }
    }
  }
  // The site counts 2 life per Strength and 2 mana per Intelligence in its totals (checked on trade2).
  if (t.hasLife) t.life += 2 * t.str;
  if (t.hasMana) t.mana += 2 * t.int;
  return t;
}

// ---------------------------------------------------------------- default filters

/** Stats that usually drive the price (on rares). Resistances and attributes go through pseudo totals. */
const VALUE_RE = [
  /level of all/, /to spirit$/, /increased spirit/, /movement speed/, /attack speed/, /cast speed/, /critical (hit chance|damage bonus)/,
  /^adds # to # (physical|fire|cold|lightning|chaos) damage/, /increased physical damage/, /spell damage/, /elemental damage with attacks/,
  /increased (fire|cold|lightning|chaos|elemental) damage/, /damage as extra/, /maximum energy shield/, /maximum life/, /maximum mana$/,
  /increased (armour|evasion rating|energy shield|armour and evasion|armour and energy shield|evasion and energy shield|armour, evasion and energy shield)/,
  /to (armour|evasion rating)/, /rarity of items/, /projectile/, /minion/, /skill effect duration|cooldown recovery/, /leeche?s? #% of physical damage as life/,
  /additional (arrow|projectile)/, /to maximum (fire|cold|lightning|all elemental) resistance/, /block chance/,
];
/** Valuable, but a lesser driver of price: ticked only at a top tier and when there is room. */
const MINOR_VALUE_RE = [/maximum mana$/, /rarity of items/, /projectile/, /skill effect duration|cooldown recovery/];
/** Flat armour and evasion only matter on armour pieces (where the defence total already covers them). */
const DEFENCE_FLAT_RE = /^# to (armour|evasion rating)$/;
/** On at any tier: these alone make an item sell. */
const KEY_RE = [/^# to level of all .*skills$/, /^# to spirit$/, /^#% increased movement speed$/];
const LOW_VALUE_RE = [
  /light radius/, /stun threshold/, /mana regeneration/, /life regeneration/, /accuracy rating/, /reduced .*duration/, /thorns/, /item rarity/,
  /^gain # (life|mana) per enemy killed/, /flask|charm/, /attribute requirements/, /leech(?!.*physical damage as life)/,/^hits against you/, /critical damage bonus against you/,
  /on you$/, /knockback/, /^#% (increased|reduced) (freeze|ignite|shock|chill|stun|poison|bleed)/, /pierce/, /life recovery from flasks/,
];

const CATEGORY_BY_CLASS: [RegExp, string, string][] = [
  [/^Rings?$/i, 'accessory.ring', 'Ring'], [/^Amulets?$/i, 'accessory.amulet', 'Amulet'], [/^Belts?$/i, 'accessory.belt', 'Belt'],
  [/^Body Armours?$/i, 'armour.chest', 'Body Armour'], [/^Helmets?$/i, 'armour.helmet', 'Helmet'], [/^Gloves$/i, 'armour.gloves', 'Gloves'],
  [/^Boots$/i, 'armour.boots', 'Boots'], [/^(Shields?|Tower Shields?|Crest Shields?|Targes?)$/i, 'armour.shield', 'Shield'], [/^Bucklers?$/i, 'armour.buckler', 'Buckler'],
  [/^Foc(us|i)$/i, 'armour.focus', 'Focus'], [/^Quivers?$/i, 'armour.quiver', 'Quiver'],
  [/^One Hand Maces?$/i, 'weapon.onemace', 'One-Handed Mace'], [/^Two Hand Maces?$/i, 'weapon.twomace', 'Two-Handed Mace'],
  [/^One Hand Swords?$/i, 'weapon.onesword', 'One-Handed Sword'], [/^Two Hand Swords?$/i, 'weapon.twosword', 'Two-Handed Sword'],
  [/^One Hand Axes?$/i, 'weapon.oneaxe', 'One-Handed Axe'], [/^Two Hand Axes?$/i, 'weapon.twoaxe', 'Two-Handed Axe'],
  [/^(Quarterstaves|Quarterstaff|Warstaff|Warstaves)$/i, 'weapon.warstaff', 'Quarterstaff'], [/^Sta(ff|ves)$/i, 'weapon.staff', 'Staff'],
  [/^Bows?$/i, 'weapon.bow', 'Bow'], [/^Crossbows?$/i, 'weapon.crossbow', 'Crossbow'], [/^Wands?$/i, 'weapon.wand', 'Wand'],
  [/^Sceptres?$/i, 'weapon.sceptre', 'Sceptre'], [/^Spears?$/i, 'weapon.spear', 'Spear'], [/^Flails?$/i, 'weapon.flail', 'Flail'],
  [/^Daggers?$/i, 'weapon.dagger', 'Dagger'], [/^Claws?$/i, 'weapon.claw', 'Claw'], [/^Talismans?$/i, 'weapon.talisman', 'Talisman'],
  [/^(Traps?|Trap ?Tools?)$/i, 'weapon.trap', 'Trap'], [/^Fishing Rods?$/i, 'weapon.rod', 'Fishing Rod'],
  [/^Jewels?$/i, 'jewel', 'Jewel'], [/^Charms?$/i, 'flask.charm', 'Charm'], [/^Life Flasks?$/i, 'flask.life', 'Life Flask'],
  [/^Mana Flasks?$/i, 'flask.mana', 'Mana Flask'], [/^Waystones?$/i, 'map.waystone', 'Waystone'], [/^Tablets?$/i, 'map.tablet', 'Tablet'],
  [/^Skill Gems?$/i, 'gem.activegem', 'Skill Gem'], [/^Support Gems?$/i, 'gem.supportgem', 'Support Gem'], [/^Meta Gems?$/i, 'gem.metagem', 'Meta Gem'],
  [/^Map Fragments?$/i, 'map.fragment', 'Map Fragment'], [/^(Expedition )?Logbooks?$/i, 'map.logbook', 'Logbook'], [/^Breachstones?$/i, 'map.breachstone', 'Breachstone'],
  [/^Pinnacle Keys?$/i, 'map.bosskey', 'Pinnacle Key'], [/^Inscribed Ultimatum$/i, 'map.ultimatum', 'Ultimatum Key'], [/^(Small |Medium |Large )?Relics?$/i, 'sanctum.relic', 'Relic'],
];
export function tradeCategory(itemClass: string): { id: string; label: string } | undefined {
  const c = CATEGORY_BY_CLASS.find(([re]) => re.test(itemClass.trim()));
  return c ? { id: c[1], label: c[2] } : undefined;
}

/** EE2's rounding: value minus pct% of |value|, floored; decimals kept under 10. */
export function minFor(value: number, pct: number): number {
  if (Number.isInteger(value) && Math.abs(value) <= 5) return value; // +3 to skill levels stays +3
  const res = value - (Math.abs(value) * pct) / 100;
  const dp = Math.abs(value) >= 10 ? 0 : Math.abs(value) < 2.3 ? 2 : 1;
  const r = 10 ** dp;
  return Math.floor((res + Number.EPSILON) * r) / r;
}
function maxFor(value: number, pct: number): number {
  const res = value + (Math.abs(value) * pct) / 100;
  const dp = Math.abs(value) >= 10 ? 0 : Math.abs(value) < 2.3 ? 2 : 1;
  const r = 10 ** dp;
  return Math.ceil((res - Number.EPSILON) * r) / r;
}

/**
 * The trade site indexes armour, evasion, energy shield and physical DPS as if the item had 20% quality (recorded
 * listing: 0% quality, 2479 Armour shown, extended.ar 2975 = 2479 x 1.2). Quality is a separate multiplier on them,
 * so the item's own values scale by 1.2 / (1 + q). 1 at 20% and over, and for catalyst quality (jewellery mod tags).
 */
export function q20Factor(parsed: ParsedItem): number {
  if (parsed.qualityTags.length || parsed.quality >= 20) return 1;
  return 1.2 / (1 + Math.max(0, parsed.quality) / 100);
}
/** Properties scaled to 20% quality by itemProps (when q20Factor is not 1). */
export const Q20_PROPS: readonly PropId[] = ['pdps', 'dps', 'ar', 'ev', 'es'];

/** Item properties from the text: weapon damage and speed, armour defences, spirit. Physical DPS (also inside total
 *  DPS) and defences are given at 20% quality, as the trade site counts them (see q20Factor). */
export function itemProps(parsed: ParsedItem): Partial<Record<PropId, number>> {
  const out: Partial<Record<PropId, number>> = {};
  const qf = q20Factor(parsed);
  const lines = parsed.raw.split('\n').map((l) => l.trim());
  const get = (re: RegExp) => { for (const l of lines) { const m = re.exec(l); if (m) return m; } return undefined; };
  const aps = Number(get(/^Attacks per Second:\s*([\d.]+)/)?.[1] ?? 0);
  const avg = (s: string) => {
    let sum = 0;
    for (const m of s.matchAll(/(\d+)-(\d+)/g)) sum += (Number(m[1]) + Number(m[2])) / 2;
    return sum;
  };
  if (aps > 0) {
    const phys = avg(get(/^Physical Damage:\s*(.+)$/)?.[1] ?? '') * qf;
    let ele = 0;
    for (const l of lines) {
      const m = /^(Fire|Cold|Lightning|Elemental) Damage:\s*(.+)$/.exec(l);
      if (m) ele += avg(m[2]);
    }
    const chaos = avg(get(/^Chaos Damage:\s*(.+)$/)?.[1] ?? '');
    out.aps = aps;
    if (phys) out.pdps = round1(phys * aps);
    if (ele) out.edps = round1(ele * aps);
    if (phys + ele + chaos) out.dps = round1((phys + ele + chaos) * aps);
    const crit = get(/^Critical Hit Chance:\s*([\d.]+)%/);
    if (crit) out.crit = Number(crit[1]);
  }
  const ar = get(/^Armour:\s*(\d+)/); if (ar) out.ar = Math.round(Number(ar[1]) * qf);
  const ev = get(/^Evasion Rating:\s*(\d+)/); if (ev) out.ev = Math.round(Number(ev[1]) * qf);
  const es = get(/^Energy Shield:\s*(\d+)/); if (es) out.es = Math.round(Number(es[1]) * qf);
  const block = get(/^Block chance:\s*(\d+)%/i); if (block) out.block = Number(block[1]);
  const spirit = get(/^Spirit:\s*(\d+)/); if (spirit) out.spirit = Number(spirit[1]);
  if (parsed.rarity === 'Gem') {
    const level = get(/^Level:\s*(\d+)/); if (level) out.gem_level = Number(level[1]);
    if (parsed.sockets) out.gem_sockets = parsed.sockets;
  }
  // Waystone properties ("Pack Size: +34% (augmented)"), named as the trade site's map filters (EE2's mapping).
  for (const [re, id] of MAP_PROPS) { const m = get(re); if (m) out[id] = Number(m[1]); }
  const area = get(/^Area Level:\s*(\d+)/); if (area) out.area_level = Number(area[1]);
  const tier = get(/^Waystone Tier:\s*(\d+)/) ?? /\(Tier (\d+)\)/.exec(parsed.baseType);
  if (tier && /^Waystones?$/i.test(parsed.itemClass.trim())) out.map_tier = Number(tier[1]);
  return out;
}
const MAP_PROPS: [RegExp, PropId][] = [
  [/^Revives Available:\s*(\d+)/, 'map_revives'], [/^Pack Size:\s*\+?(\d+)%/, 'map_packsize'],
  [/^(?:Magic Monsters|Monster Effectiveness):\s*\+?(\d+)%/, 'map_magic_monsters'], [/^(?:Rare Monsters|Monster Rarity):\s*\+?(\d+)%/, 'map_rare_monsters'],
  [/^Waystone Drop Chance:\s*\+?(\d+)%/, 'map_bonus'], [/^Item Rarity:\s*\+?(\d+)%/, 'map_iir'],
  [/^Gold Found:\s*\+?(\d+)%/, 'map_gold'], [/^Experience Gain:\s*\+?(\d+)%/, 'map_experience'],
];
function round1(n: number) { return Math.round(n * 10) / 10; }

const PROP_TEXT: Record<PropId, string> = {
  dps: 'Total DPS', pdps: 'Physical DPS', edps: 'Elemental DPS', aps: 'Attacks per Second', crit: 'Critical Hit Chance',
  ar: 'Armour', ev: 'Evasion Rating', es: 'Energy Shield', block: 'Block chance', spirit: 'Spirit',
  gem_level: 'Gem level', gem_sockets: 'Gem sockets',
  map_revives: 'Revives Available', map_packsize: 'Pack Size %', map_magic_monsters: 'Magic Monsters %', map_rare_monsters: 'Rare Monsters %',
  map_bonus: 'Waystone Drop Chance %', map_iir: 'Item Rarity %', map_gold: 'Gold Found %', map_experience: 'Experience Gain %',
  area_level: 'Area Level', map_tier: 'Waystone Tier',
};
/** The query group of each property filter (the others are equipment_filters). */
const PROP_GROUP: Partial<Record<PropId, string>> = {
  gem_level: 'misc_filters', gem_sockets: 'misc_filters', area_level: 'misc_filters',
  map_revives: 'map_filters', map_packsize: 'map_filters', map_magic_monsters: 'map_filters', map_rare_monsters: 'map_filters',
  map_bonus: 'map_filters', map_iir: 'map_filters', map_gold: 'map_filters', map_experience: 'map_filters', map_tier: 'map_filters',
};

/** Resolves the base type of a magic item from its name with the trade items list (longest match). */
export function resolveBaseType(parsed: ParsedItem, data?: Pick<TradeData, 'items'>): string {
  if (parsed.baseType) return parsed.baseType;
  if (!data) return '';
  let best = '';
  for (const g of data.items.result) {
    for (const e of g.entries) {
      if (e.flags?.unique || e.name) continue;
      if (e.type.length > best.length && parsed.name.includes(e.type)) best = e.type;
    }
  }
  return best;
}

const typeSets = new WeakMap<object, Set<string>>();
/** True when the trade site lists this item type (always, without the items list). */
export function isTradeType(data: Pick<TradeData, 'items'> | undefined, type: string): boolean {
  if (!type) return false;
  if (!data) return true;
  let set = typeSets.get(data.items);
  if (!set) typeSets.set(data.items, (set = new Set(data.items.result.flatMap((g) => g.entries.map((e) => e.type)))));
  return set.has(type);
}

export interface DefaultFiltersOptions extends DefaultFilterOptions {
  data: Pick<TradeData, 'stats' | 'items'>;
  /** Pre-built index (built from data.stats when missing). */
  index?: StatIndex;
  /** Base drop level, when known (game data): bases under 50 are searched by category instead. */
  baseDropLevel?: number;
}

const indexCache = new WeakMap<object, StatIndex>();
export function statIndexOf(data: Pick<TradeData, 'stats'>): StatIndex {
  let i = indexCache.get(data.stats);
  if (!i) indexCache.set(data.stats, (i = buildStatIndex(data.stats)));
  return i;
}

/** Editable filters for the UI, with EE2-like smart defaults. */
export function defaultFilters(parsed: ParsedItem, opts: DefaultFiltersOptions): PriceCheckFilters {
  const pct = opts.rangePercent ?? 10;
  const maxEnabled = opts.maxEnabled ?? 5;
  const index = opts.index ?? statIndexOf(opts.data);
  const rarity = parsed.rarity;
  const unique = rarity === 'Unique';
  const weapon = isWeapon(parsed.itemClass);
  const armour = isArmour(parsed.itemClass);
  const cat = tradeCategory(parsed.itemClass);
  // Gems, waystones, tablets, relics, logbooks...: not crafting bases. A gem is priced by its level, quality and sockets,
  // a waystone by its tier (in its type) and properties.
  const gem = rarity === 'Gem';
  const waystone = cat?.id === 'map.waystone';
  const gear = !gem && (!cat || /^(weapon|armour|accessory|jewel|flask)\b/.test(cat.id));
  const base = gear && (rarity === 'Normal' || rarity === 'Magic');
  const resolved = gem ? parsed.baseType || parsed.name : resolveBaseType(parsed, opts.data);
  // A type the trade site does not list (a renamed base) would fail the search: the category instead, when there is one
  // (without, the search would find every item of the rarity).
  const baseType = isTradeType(opts.data, resolved) || !cat ? resolved : '';
  const goodBase = opts.baseDropLevel === undefined || opts.baseDropLevel >= 50;

  // ---- item filters
  const props = itemProps(parsed);
  const q20 = q20Factor(parsed) !== 1;
  const propFilters: PropFilter[] = [];
  // exact: the value itself as the minimum (a gem level: a level 18 gem is not a comparable copy of a level 20 one).
  const addProp = (id: PropId, enabled: boolean, exact = false) => {
    const v = props[id];
    if (v === undefined) return;
    const at20 = q20 && Q20_PROPS.includes(id) && (id !== 'dps' || !!props.pdps);
    propFilters.push({ id, text: `${PROP_TEXT[id]}: ${v}${at20 ? ' (20% quality)' : ''}`, value: v, min: exact ? v : minFor(v, pct), enabled });
  };
  const rare = rarity === 'Rare';
  if (weapon && props.dps) {
    const dps = props.dps, p = props.pdps ?? 0, e = props.edps ?? 0;
    // One DPS filter: the dominant damage type, or total DPS for a true hybrid.
    const main = p >= dps * 0.6 ? 'pdps' : e >= dps * 0.6 ? 'edps' : 'dps';
    addProp('pdps', rare && main === 'pdps');
    addProp('edps', rare && main === 'edps');
    addProp('dps', rare && main === 'dps');
    addProp('aps', false);
    addProp('crit', false);
  }
  if (armour || weapon) {
    const defs = (['ar', 'ev', 'es'] as const).filter((k) => props[k]);
    const main = defs.sort((a, b) => (props[b] ?? 0) - (props[a] ?? 0))[0];
    for (const k of ['ar', 'ev', 'es'] as const) addProp(k, rare && k === main);
    addProp('block', false);
  }
  addProp('spirit', rare && !!props.spirit);
  if (gem) { addProp('gem_level', true, true); addProp('gem_sockets', true, true); }
  // Waystones: the juice properties drive the price of a magic or rare one; the rest is there to tick.
  for (const id of ['map_iir', 'map_packsize', 'map_bonus', 'map_rare_monsters', 'map_magic_monsters', 'map_revives', 'map_gold', 'map_experience'] as const) {
    addProp(id, (id === 'map_iir' || id === 'map_packsize') && (rarity === 'Magic' || rare));
  }
  addProp('area_level', true, true);
  // The tier is in a waystone's type ("Waystone (Tier 15)"); on its own when the type is not searched.
  addProp('map_tier', waystone && !isTradeType(opts.data, resolved), true);

  // Rare gear: "nonunique" also finds magic items with the same stats. Others: their own rarity.
  const tradeRarity: TradeRarity = unique ? 'unique' : rarity === 'Normal' ? 'normal' : rarity === 'Magic' ? 'magic' : gear ? 'nonunique' : 'rare';
  const item: ItemFilters = {
    name: unique && parsed.name && !parsed.unidentified ? { value: parsed.name, enabled: true } : undefined,
    baseType: { value: baseType, enabled: !!baseType && (unique || base || !gear || ((weapon || armour) && goodBase)) },
    category: cat ? { value: cat.id, label: cat.label, enabled: false } : undefined,
    // Gems have no rarity on the trade site.
    rarity: { value: tradeRarity, enabled: !gem },
    ilvl: { min: base ? Math.min(parsed.ilvl, 82) : parsed.ilvl, enabled: base && parsed.ilvl > 0 },
    quality: { min: parsed.quality, enabled: (base && parsed.quality >= 20) || (gem && parsed.quality > 0) },
    // Gem sockets are a property (gem_sockets), not augment sockets.
    sockets: { min: parsed.sockets, enabled: base && !gem && parsed.sockets > 0 },
    corrupted: { value: parsed.corrupted, enabled: !parsed.corrupted },
    fractured: parsed.fractured ? { value: true, enabled: false } : undefined,
    props: propFilters,
  };
  // A rare weapon or armour priced by its DPS or defence: any base of the class with that much is a comparable item.
  if (rare && gear && item.category && propFilters.some((p) => p.enabled)) item.baseType.enabled = false;
  if (item.category && !item.baseType.enabled) item.category.enabled = true;

  // ---- stat filters
  const stats: StatFilter[] = [];
  const weight = new Map<StatFilter, number>();
  const totals = pseudoTotals(parsed);
  let n = 0;
  const allMods = [...parsed.mods, ...(parsed.plainMods ?? []), ...parsed.otherMods];
  for (const mod of allMods) {
    if (mod.unrevealed) continue;
    const kind = kindOfMod(mod);
    // Values per line (ranges from the advanced text, to rate the roll).
    let vi = 0;
    for (const [li, line] of mod.lines.entries()) {
      const nums = lineNumbers(line);
      const ranges = mod.lineRanges?.[li] ?? mod.ranges.slice(vi, vi + nums.length);
      vi += nums.length;
      const m = matchStat(index, line, kind, parsed.itemClass);
      if (!m) continue;
      const tpl = normalizeTemplate(line);
      const f: StatFilter = {
        id: `s${n++}`, text: line, statId: m.ids[0], altStatIds: m.ids.length > 1 ? m.ids.slice(1) : undefined,
        value: m.value, enabled: false, kind: m.type, tier: mod.tier, source: mod.fractured ? 'fractured' : mod.desecrated ? 'desecrated' : mod.kind,
      };
      if (/\|/.test(m.ids[0]) || nums.length === 0) {
        // Option stat or flag line ("Allocates Cooked", "Loads an additional bolt"): no number to compare.
      } else if (m.negated) {
        f.max = maxFor(m.value, pct);
      } else {
        f.min = minFor(m.value, pct);
      }
      const isExplicit = mod.kind === 'prefix' || mod.kind === 'suffix' || mod.kind === 'explicit';
      if (unique && kind !== 'rune' && kind !== 'enchant') {
        weight.set(f, decideUniqueRoll(f, tpl, nums, ranges, mod, m.negated, pct));
      } else if (unique) {
        f.note = kind === 'rune' ? 'rune: can be changed' : kind;
        delete f.min; delete f.max;
      } else if (mod.kind === 'corruption' && KEY_RE.some((re) => re.test(tpl))) {
        f.enabled = true; f.note = 'corrupted: key stat';
        weight.set(f, 3);
      } else if (isExplicit && base) {
        f.note = 'crafting base: searched by base and item level';
      } else if (isExplicit && waystone) {
        f.note = 'waystone: priced by tier and properties';
      } else if (isExplicit) {
        weight.set(f, decideEnabled(f, tpl, mod, totals, weapon, armour, item.props));
      } else if (kind === 'implicit' || kind === 'enchant' || kind === 'rune') {
        f.note = kind === 'rune' ? 'rune: can be changed' : kind;
      }
      stats.push(f);
    }
  }

  // ---- pseudo totals (resistances, attributes, life) instead of single lines
  if (!unique && !base) {
    const pseudo = (id: string, text: string, value: number, enabled: boolean, note: string) => {
      if (!value || !index.byId.has(id)) return;
      stats.push({ id: `p${n++}`, text: text.replace('#', String(value)), statId: id, value, min: minFor(value, pct), enabled, kind: 'pseudo', note });
    };
    if (totals.resLines) {
      pseudo('pseudo.pseudo_total_elemental_resistance', '+#% total Elemental Resistance', totals.ele, totals.ele > 0, 'sums every elemental res line');
      pseudo('pseudo.pseudo_total_chaos_resistance', '+#% total to Chaos Resistance', totals.chaos, totals.chaos >= 20, 'sums every chaos res line (on from 20%)');
      pseudo('pseudo.pseudo_total_resistance', '+#% total Resistance', totals.ele + totals.chaos, false, 'elemental + chaos');
    }
    if (totals.attrLines) {
      const attrTotal = totals.str + totals.dex + totals.int;
      pseudo('pseudo.pseudo_total_attributes', '+# total to Attributes', attrTotal, false, 'sum of attributes');
      pseudo('pseudo.pseudo_total_strength', '+# total to Strength', totals.str, false, '');
      pseudo('pseudo.pseudo_total_dexterity', '+# total to Dexterity', totals.dex, false, '');
      pseudo('pseudo.pseudo_total_intelligence', '+# total to Intelligence', totals.int, false, '');
    }
    if (totals.hasLife) pseudo('pseudo.pseudo_total_life', '+# total maximum Life', totals.life, true, 'life + 2 per Strength');
    if (totals.hasMana) pseudo('pseudo.pseudo_total_mana', '+# total maximum Mana', totals.mana, false, 'mana + 2 per Intelligence');
    if (totals.move && /Boots/i.test(parsed.itemClass)) pseudo('pseudo.pseudo_increased_movement_speed', '#% increased Movement Speed', totals.move, true, 'boots: movement speed');
  }

  // Life and movement speed covered by their pseudo: turn the single lines off.
  for (const f of stats) {
    if (f.kind === 'pseudo') continue;
    const tpl = normalizeTemplate(f.text);
    if (tpl === '# to maximum life' && stats.some((p) => p.statId === 'pseudo.pseudo_total_life')) { f.enabled = false; f.note = 'covered by total life'; }
    if (tpl === '#% increased movement speed' && stats.some((p) => p.statId === 'pseudo.pseudo_increased_movement_speed')) { f.enabled = false; f.note = 'covered by total movement speed'; }
  }

  // Cap: a few strong filters find comparable items; many filters find none. Props and totals count too, and the
  // most valuable stats win (key stats, then valuable stats by tier).
  const on = stats.filter((f) => f.enabled && f.kind !== 'pseudo');
  const fixedOn = stats.filter((f) => f.enabled && f.kind === 'pseudo').length + item.props.filter((p) => p.enabled).length;
  // Uniques: the name already narrows the search, a few good rolls are enough.
  const room = Math.max(1, (unique ? Math.min(maxEnabled, 3) : maxEnabled) - fixedOn);
  if (on.length > room) {
    on.sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0) || (a.tier ?? 3) - (b.tier ?? 3));
    for (const f of on.slice(room)) { f.enabled = false; f.note = `${f.note ? `${f.note}, ` : ''}off: fewer filters find more items`; }
  }

  return { item, stats, summary: summarize(parsed, item, stats) };
}

/**
 * A unique's roll: on when it is a good roll of its range (a low roll prices like any copy), min = the roll minus pct%
 * of the range width (EE2), the roll itself when perfect. Fixed values are not searched. Returns its weight for the cap.
 */
function decideUniqueRoll(f: StatFilter, tpl: string, nums: number[], ranges: [number, number][], mod: ParsedMod, negated: boolean, pct: number): number {
  const varying = ranges.filter(([a, b]) => b > a);
  const key = KEY_RE.some((re) => re.test(tpl));
  if (!varying.length || ranges.length !== nums.length) {
    delete f.min; delete f.max;
    // A corruption implicit like +1 to all skills: fixed, but it is what the copy sells for.
    if (mod.kind === 'corruption' && key) { f.enabled = true; f.note = 'corrupted: key stat'; return 3; }
    f.note = mod.kind === 'corruption' ? 'corrupted' : 'fixed value';
    return 0;
  }
  // How good the roll is: 0 = worst of the range, 1 = best (mean over the numbers of the line).
  const pos = ranges.map(([a, b], i) => (b > a ? Math.min(1, Math.max(0, (nums[i] - a) / (b - a))) : 1));
  const roll = pos.reduce((t, x) => t + x, 0) / pos.length;
  const width = ranges.reduce((t, [a, b]) => t + (b - a), 0) / ranges.length;
  const low = ranges.reduce((t, [a]) => t + a, 0) / ranges.length;
  const pctText = `${Math.round(roll * 100)}%`;
  if (negated) {
    // "reduced" on a unique can be a drawback or a perk: searched as it is, never ticked.
    f.note = `unique roll ${pctText}`;
    return 0;
  }
  if (typeof f.min === 'number') f.min = roll >= 1 ? f.value : Math.max(low, minByWidth(f.value, width, pct));
  f.note = `unique roll ${pctText}`;
  const valuable = key || VALUE_RE.some((re) => re.test(tpl));
  if (roll < 0.3 && !key) return 0;
  f.enabled = true;
  return (key ? 3 : valuable ? 2 : 1) + roll;
}

/** The roll minus pct% of the range width, floored like minFor. */
function minByWidth(value: number, width: number, pct: number): number {
  const res = value - (width * pct) / 100;
  const dp = Math.abs(value) >= 10 ? 0 : Math.abs(value) < 2.3 ? 2 : 1;
  const r = 10 ** dp;
  return Math.floor((res + Number.EPSILON) * r) / r;
}

/** Turns the filter on when the stat drives the price; returns how much it does (0 = not at all, 3 = key stat). */
function decideEnabled(f: StatFilter, tpl: string, mod: ParsedMod, totals: PseudoTotals, weapon: boolean, armour: boolean, props: PropFilter[]): number {
  if (totals.covered.has(tpl)) {
    f.note = RES.some((r) => r.re.test(tpl)) ? 'covered by total resistance' : 'covered by total attributes';
    return 0;
  }
  const propOn = (id: PropId) => props.some((p) => p.id === id && p.enabled);
  if (weapon && (/^adds # to # (physical|fire|cold|lightning|chaos) damage$/.test(tpl) || /^#% increased physical damage$/.test(tpl) || /^#% increased attack speed$/.test(tpl)) && (propOn('pdps') || propOn('edps') || propOn('dps'))) {
    f.note = 'covered by DPS';
    return 0;
  }
  if (armour && /^(#% increased|# to) (armour|evasion rating|energy shield|maximum energy shield|armour and evasion|armour and energy shield|evasion and energy shield|armour, evasion and energy shield)$/.test(tpl) && (propOn('ar') || propOn('ev') || propOn('es'))) {
    f.note = 'covered by defences';
    return 0;
  }
  const tier = mod.tier;
  if (KEY_RE.some((re) => re.test(tpl))) { f.enabled = true; f.note = tier ? `T${tier}: key stat` : 'key stat'; return 3; }
  if (LOW_VALUE_RE.some((re) => re.test(tpl)) || (!armour && DEFENCE_FLAT_RE.test(tpl))) { f.note = 'low value'; return 0; }
  const minor = MINOR_VALUE_RE.some((re) => re.test(tpl));
  if (!minor && VALUE_RE.some((re) => re.test(tpl))) {
    // Without tiers (plain Ctrl+C) a valuable stat counts as a good roll.
    const w = tier === undefined ? 2 : tier <= 2 ? 2.5 : tier === 3 ? 2 : tier === 4 ? 1.5 : 0;
    if (w) { f.enabled = true; f.note = tier ? `T${tier}` : 'valuable stat'; return w; }
    f.note = `T${tier}: low tier`;
    return 0;
  }
  if (minor && tier !== undefined && tier <= 2) { f.enabled = true; f.note = `T${tier}`; return 1; }
  // A top roll of a stat no list knows (new league mods...): on, but the first to go when there is no room.
  if (tier !== undefined && tier <= 2) { f.enabled = true; f.note = `T${tier}`; return 0.5; }
  f.note = tier ? `T${tier}: minor stat` : 'minor stat';
  return 0;
}

function summarize(parsed: ParsedItem, item: ItemFilters, stats: StatFilter[]): string {
  const what = item.name?.enabled ? item.name.value : item.baseType.enabled ? item.baseType.value : item.category?.label ?? parsed.itemClass;
  const on = stats.filter((s) => s.enabled).length + item.props.filter((p) => p.enabled).length;
  const bits = [`${parsed.rarity} ${what}`];
  if (item.ilvl.enabled) bits.push(`ilvl ${item.ilvl.min}+`);
  if (on) bits.push(`${on} filter${on > 1 ? 's' : ''}`);
  return bits.join(', ');
}

// ---------------------------------------------------------------- query

export function buildQuery(filters: PriceCheckFilters, status: TradeStatus = 'available'): Record<string, unknown> {
  const { item, stats } = filters;
  const query: any = { status: { option: status }, stats: [{ type: 'and', filters: [] as unknown[] }], filters: {} };
  const set = (group: string, key: string, value: unknown) => {
    query.filters[group] ??= { filters: {} };
    query.filters[group].filters[key] = value;
  };
  if (item.name?.enabled && item.name.value) query.name = item.name.value;
  if (item.baseType.enabled && item.baseType.value) query.type = item.baseType.value;
  if (item.category?.enabled) set('type_filters', 'category', { option: item.category.value });
  if (item.rarity.enabled) set('type_filters', 'rarity', { option: item.rarity.value });
  if (item.ilvl.enabled) set('type_filters', 'ilvl', range(item.ilvl.min, item.ilvl.max));
  if (item.quality.enabled) set('type_filters', 'quality', range(item.quality.min, item.quality.max));
  if (item.sockets.enabled) set('equipment_filters', 'rune_sockets', range(item.sockets.min, item.sockets.max));
  for (const p of item.props) if (p.enabled) set(PROP_GROUP[p.id] ?? 'equipment_filters', p.id, range(p.min, p.max));
  if (item.corrupted.enabled) set('misc_filters', 'corrupted', { option: String(item.corrupted.value) });
  if (item.fractured?.enabled) set('misc_filters', 'fractured_item', { option: String(item.fractured.value) });
  // Group listings by account so one seller with 10 copies does not fill the page.
  set('trade_filters', 'collapse', { option: 'true' });
  // Any currency ("Exalted Orb Equivalent"): the list price follows what similar items are priced in (chaos, chance...).
  // The site sorts the currencies it cannot convert (Orb of Chance...) out of order: priceCheck fetches a second page then.

  for (const s of stats) {
    if (!s.enabled) continue;
    const value = range(s.min, s.max);
    if (s.altStatIds?.length) {
      query.stats.push({ type: 'count', value: { min: 1 }, filters: [s.statId, ...s.altStatIds].map((id) => ({ id, value })) });
    } else {
      query.stats[0].filters.push({ id: s.statId, value });
    }
  }
  return { query, sort: { price: 'asc' } };
}
function range(min?: number, max?: number) {
  const r: { min?: number; max?: number } = {};
  if (typeof min === 'number' && Number.isFinite(min)) r.min = min;
  if (typeof max === 'number' && Number.isFinite(max)) r.max = max;
  return r;
}

export function tradeUrl(league: string, queryId: string): string {
  return `${TRADE_SITE}/trade2/search/poe2/${encodeURIComponent(league)}/${queryId}`;
}

// ---------------------------------------------------------------- listings, estimate, verdict

/** Trade currency id -> display name ("exalted" -> "Exalted Orb"), from /data/static. */
export function currencyNames(data?: Pick<TradeData, 'static'>): Map<string, string> {
  const m = new Map<string, string>([
    ['exalted', 'Exalted Orb'], ['divine', 'Divine Orb'], ['chaos', 'Chaos Orb'], ['regal', 'Regal Orb'], ['aug', 'Orb of Augmentation'],
    ['transmute', 'Orb of Transmutation'], ['alch', 'Orb of Alchemy'], ['annul', 'Orb of Annulment'], ['vaal', 'Vaal Orb'], ['mirror', 'Mirror of Kalandra'],
  ]);
  for (const g of data?.static.result ?? []) for (const e of g.entries) if (e.id && e.id !== 'sep' && e.text) m.set(e.id, e.text);
  return m;
}

/**
 * Listing price -> exalts. Exalted and Divine Orbs always convert (the divine rate is the one the verdict uses);
 * another currency only with a real market price. An unknown currency, or one only priced by a rough fallback, gives
 * undefined: the listing is left out of the estimate instead of counting as 1 ex (a "1 mirror" listing must not
 * become the cheapest one).
 */
export function currencyToEx(prices: PriceTable, names: Map<string, string>): (amount: number, currency: string) => number | undefined {
  return (amount, currency) => {
    if (currency === 'exalted') return amount;
    if (currency === 'divine') return prices.divineInEx > 0 ? amount * prices.divineInEx : undefined;
    const name = names.get(currency);
    if (!name) return undefined;
    const p = priceOf(prices, name);
    return p.estimate || !(p.ex > 0) ? undefined : amount * p.ex;
  };
}

export function listingFromFetch(r: any, toEx: (amount: number, currency: string) => number | undefined): Listing | undefined {
  if (!r?.listing) return undefined;
  const price = r.listing.price;
  const amount = Number(price?.amount ?? 0);
  const currency = String(price?.currency ?? '');
  const strip = (s: string) => s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
  const lines = (xs: unknown[]) => xs.map((m: any) => strip(typeof m === 'string' ? m : String(m?.description ?? ''))).filter(Boolean);
  const explicit = lines([...(r.item?.fracturedMods ?? []), ...(r.item?.explicitMods ?? []), ...(r.item?.desecratedMods ?? [])]);
  const mods = [...lines([...(r.item?.implicitMods ?? []), ...(r.item?.runeMods ?? [])]), ...explicit];
  return {
    amount, currency,
    ex: price && amount > 0 ? toEx(amount, currency) : undefined,
    indexed: String(r.listing.indexed ?? ''),
    account: r.listing.account?.name,
    online: r.listing.account?.online != null,
    instantBuyout: r.listing.fee != null,
    mods, explicit,
  };
}

/** True when a listing, in the site's order, is worth clearly less (by our rates) than one before it. */
export function outOfOrder(listings: Listing[]): boolean {
  let top = 0;
  for (const l of listings) {
    if (!(l.ex! > 0)) continue;
    if (l.ex! < top * 0.8) return true;
    top = Math.max(top, l.ex!);
  }
  return false;
}

export interface EstimateOptions {
  now?: number;
  /** Listings older than this are ignored when enough newer ones exist (days, default 14). */
  staleDays?: number;
}

const DAY = 86_400_000;
/** Recent listings count more, but mildly: one fresh listing must not outweigh several older ones. */
function ageWeight(ageDays: number): number {
  if (ageDays < 3) return 1;
  if (ageDays < 14) return 0.8;
  return 0.6;
}

/**
 * Marks price fixers and stale listings as ignored, then estimates from the cheapest real listings.
 * Price fixers: listings far under the next ones (under 40% of the median of the next five).
 * low = cheapest real listing, median = age-weighted median of the cheapest five, high = fifth cheapest.
 */
export function estimatePrice(listings: Listing[], total: number, opts: EstimateOptions = {}): PriceEstimate | undefined {
  const now = opts.now ?? Date.now();
  const staleDays = opts.staleDays ?? 14;
  const priced = listings.filter((l) => typeof l.ex === 'number' && l.ex! > 0).sort((a, b) => a.ex! - b.ex!);
  if (!priced.length) return undefined;

  // One listing per account (the cheapest).
  const seen = new Set<string>();
  for (const l of priced) {
    if (!l.account) continue;
    if (seen.has(l.account)) l.ignored = 'same seller';
    seen.add(l.account);
  }
  let live = priced.filter((l) => !l.ignored);

  // Stale listings: dropped when at least 3 newer ones remain.
  const age = (l: Listing) => { const t = Date.parse(l.indexed); return Number.isFinite(t) ? (now - t) / DAY : 0; };
  const fresh = live.filter((l) => age(l) <= staleDays);
  if (fresh.length >= 3 && fresh.length < live.length) {
    for (const l of live) if (age(l) > staleDays) l.ignored = 'old listing';
    live = fresh;
  }

  // Price fixing: cheap outliers at the bottom, under 40% of the median of the five after the cheapest, only while
  // 4+ listings remain without them. That median is taken once: taken again after each cut, it climbs into a dearer
  // tier and the cut eats a real cheap one (3, 6, 20, 20, 23 ex then 1 div ×4 gave "worth 1 div").
  const bar = live.length >= 5 ? median(live.slice(1, 6).map((l) => l.ex!)) * 0.4 : 0;
  while (live.length >= 5 && live[0].ex! < bar) { live[0].ignored = 'price fixing?'; live = live.slice(1); }
  if (!live.length) return undefined;

  const cheap = live.slice(0, 5);
  const low = cheap[0].ex!;
  const high = cheap[cheap.length - 1].ex!;
  const med = weightedMedian(cheap.map((l) => ({ v: l.ex!, w: ageWeight(age(l)) })));
  let confidence: PriceEstimate['confidence'] = 'low';
  if (cheap.length >= 5 && total >= 10 && high / low <= 2.5) confidence = 'high';
  else if (cheap.length >= 3 && high / low <= 4) confidence = 'medium';
  // Only old listings: the price may have moved (or they do not sell at that price).
  const typicalAge = median(cheap.map(age));
  if (typicalAge > 7 && confidence === 'high') confidence = 'medium';
  if (typicalAge > staleDays) confidence = 'low';
  return { low: round2(low), median: round2(med), high: round2(high), confidence };
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function weightedMedian(a: { v: number; w: number }[]): number {
  const s = [...a].sort((x, y) => x.v - y.v);
  const total = s.reduce((t, x) => t + x.w, 0);
  let acc = 0;
  for (const x of s) { acc += x.w; if (acc >= total / 2) return x.v; }
  return s[s.length - 1].v;
}
function round2(n: number) { return Math.round(n * 100) / 100; }

export interface VerdictOptions {
  divineInEx: number;
  /** Over this many divines: "valuable" (default 1). */
  valuableDiv?: number;
  /** Under this many exalts: vendor (default 1). */
  vendorEx?: number;
}

/** Short plain-English verdict and a list price slightly under the cheapest real listing. */
export function verdictFor(estimate: PriceEstimate | undefined, total: number, listings: Listing[], opts: VerdictOptions): Verdict {
  const loosen = total < 3;
  const tail = loosen ? ' Few results: loosen filters to check.' : '';
  if (!estimate) {
    // Listed, but in currencies without a known price (or the fetch returned none): say so, it is not "nothing".
    if (total > 0) {
      const unpriced = [...new Set(listings.filter((l) => l.ex === undefined && l.currency).map((l) => l.currency))];
      const which = unpriced.length ? ` (priced in ${unpriced.join(', ')})` : '';
      return { kind: 'unpriced', text: `${total} similar listed, none with a known price${which}: open the search to check.`, loosen: true };
    }
    return { kind: 'trash', text: `Nothing similar listed: probably vendor.${tail || ' Loosen filters to check.'}`, loosen: true };
  }
  const vendorEx = opts.vendorEx ?? 1;
  const d = opts.divineInEx;
  const valuable = (opts.valuableDiv ?? 1) * d;
  const kind = estimate.median >= valuable ? 'valuable' : 'sell';
  if (estimate.median < vendorEx && estimate.high < vendorEx * 2) return { kind: 'vendor', text: `Worth under ${vendorEx} ex: vendor it.${tail}`, loosen };
  if (loosen) {
    // One or two listings: show them, do not pretend to know the price.
    const what = estimate.low === estimate.high ? fmtEx(estimate.low, d) : `${fmtEx(estimate.low, d)} to ${fmtEx(estimate.high, d)}`;
    return { kind, text: `Only ${total} similar listed (${what}): too few to price. Loosen filters.`, loosen };
  }
  // List a bit under the cheapest real listing, in the currency similar items are priced in.
  const listAt = listPrice(estimate.low, d, marketCurrency(listings));
  const shown = fmtPrice(listAt.amount, listAt.currency);
  const spread = estimate.high / estimate.low > 2 ? ` (${fmtEx(estimate.low, d)} to ${fmtEx(estimate.high, d)})` : '';
  if (kind === 'valuable') return { kind, text: `Valuable: ~${fmtEx(estimate.median, d)}${spread}. List at ${shown}.`, listAt, loosen };
  return { kind, text: `Sell for ~${fmtEx(estimate.median, d)}${spread}: list at ${shown}.`, listAt, loosen };
}

/** The currency similar items are priced in: the most used among the five cheapest real listings (the cheapest one's
 *  on a tie), and what one of it is worth in exalts, as those listings were converted. */
export function marketCurrency(listings: Listing[]): { currency: string; rate: number } | undefined {
  const cheap = listings.filter((l) => !l.ignored && l.ex! > 0 && l.amount > 0).sort((a, b) => a.ex! - b.ex!).slice(0, 5);
  const uses = new Map<string, number>();
  for (const l of cheap) uses.set(l.currency, (uses.get(l.currency) ?? 0) + 1);
  const most = Math.max(0, ...uses.values());
  const pick = cheap.find((l) => uses.get(l.currency) === most);
  return pick && { currency: pick.currency, rate: pick.ex! / pick.amount };
}

/** A bit under the cheapest real competition, in the market's currency (without one: divines from one divine, else
 *  exalts), rounded to a price people type. */
export function listPrice(cheapestEx: number, divineInEx: number, market?: { currency: string; rate: number }): { amount: number; currency: string; ex: number } {
  const target = cheapestEx * 0.95;
  const currency = market?.currency ?? (divineInEx > 0 && target >= divineInEx ? 'divine' : 'exalted');
  const rate = currency === 'divine' ? divineInEx : currency === 'exalted' ? 1 : market!.rate;
  if (currency !== 'exalted' && rate > 0) {
    const n = target / rate;
    // Divines: tenths under 10. Others: whole numbers from 20, halves under that.
    const amount = currency === 'divine' ? (n >= 10 ? Math.floor(n) : Math.floor(n * 10) / 10) : whole(n);
    if (amount >= 1) return { amount, currency, ex: round2(amount * rate) };
  }
  // Exalts, never under 1; also when a single one of the market's currency is worth more than the price.
  const amount = Math.max(1, whole(target));
  return { amount, currency: 'exalted', ex: amount };
}
/** Whole numbers from 20, halves under that. */
function whole(n: number) { return n >= 20 ? Math.floor(n) : Math.floor(n * 2) / 2; }
const SHORT: Record<string, string> = { exalted: 'ex', divine: 'div' };
function fmtPrice(amount: number, currency: string) { return `${amount} ${SHORT[currency] ?? currency}`; }
function fmtEx(ex: number, divineInEx: number) {
  if (divineInEx > 0 && ex >= divineInEx) return `${round1(ex / divineInEx)} div`;
  return `${ex >= 10 ? Math.round(ex) : round1(ex)} ex`;
}

// ---------------------------------------------------------------- currency stacks

/** Currency items are not searched: poe.ninja value x stack size. */
export function currencyCheck(parsed: ParsedItem, prices: PriceTable, league?: string): PriceCheckResult {
  const name = parsed.baseType || parsed.name;
  const stack = Number(/^Stack Size:\s*([\d,. ]+)\s*\//m.exec(parsed.raw)?.[1]?.replace(/[^\d]/g, '') || 1);
  const p = priceOf(prices, name);
  const each = p.ex;
  const total = round2(each * stack);
  const est: PriceEstimate = { low: total, median: total, high: total, confidence: p.estimate ? 'low' : 'high' };
  const divineInEx = prices.divineInEx;
  const text = total < 1
    ? `${stack} x ${name}: under 1 ex${p.estimate ? ' (estimate)' : ''}.`
    : `${stack} x ${name}: ~${fmtEx(total, divineInEx)} (${fmtEx(each, divineInEx)} each${p.estimate ? ', estimate' : ''}).`;
  const kind = total < 1 ? 'vendor' : total >= divineInEx ? 'valuable' : 'sell';
  const lg = league || prices.league || '';
  return {
    source: 'ninja', league: lg, queryId: '', url: `${TRADE_SITE}/trade2/exchange/poe2/${encodeURIComponent(lg)}`,
    total: stack, listings: [], estimate: est, verdict: { kind, text }, divineInEx, checkedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- bulk exchange (currency stacks)

/** Trade id of a stackable item ("Preserved Jawbone" -> "preserved-jawbone"), from the site's static data. */
export function exchangeTag(data: Pick<TradeData, 'static'>, name: string): string | undefined {
  for (const g of data.static.result ?? []) for (const e of g.entries) if (e.id && e.id !== 'sep' && e.text === name) return e.id;
  return undefined;
}

export function exchangeUrl(league: string, queryId: string): string {
  return `${TRADE_SITE}/trade2/exchange/poe2/${encodeURIComponent(league)}${queryId ? `/${queryId}` : ''}`;
}

/** What to offer for the item. The site sorts offers by their raw ratio whatever the currency, and returns 100 at most:
 *  under a divine a unit (poe.ninja) only exalts, so "1 divine" offers (never the cheapest) do not crowd out the exalt
 *  ones; from a divine, divines and exalts, as the cheap exalt offers ("50 ex") sort after the divine ones. */
export function exchangeHave(tag: string, unitEx: number | undefined, divineInEx: number): string[] {
  if (tag === 'exalted') return ['divine'];
  if (tag === 'divine') return ['exalted'];
  return unitEx != null && divineInEx > 0 && unitEx >= divineInEx ? ['divine', 'exalted'] : ['exalted'];
}

export function exchangeQuery(tag: string, have: string[]) {
  return { engine: 'new', query: { status: { option: 'online' }, have, want: [tag] }, sort: { have: 'asc' } };
}

/** Offers of a bulk exchange answer, cheapest unit price first. Listings with several offers (a seller trading many
 *  things in one listing) are left out, as in Exiled Exchange 2. */
export function exchangeOffers(answer: any, tag: string, toEx: (amount: number, currency: string) => number | undefined): ExchangeOffer[] {
  const out: ExchangeOffer[] = [];
  for (const r of Object.values(answer?.result ?? {}) as any[]) {
    const offers = r?.listing?.offers;
    if (!Array.isArray(offers) || offers.length !== 1) continue;
    const o = offers[0];
    const pay = Number(o?.exchange?.amount), get = Number(o?.item?.amount);
    if (!(pay > 0) || !(get > 0) || (o.item.currency && o.item.currency !== tag)) continue;
    const payEx = toEx(pay, String(o.exchange.currency));
    out.push({
      pay, currency: String(o.exchange.currency), get, stock: Number(o.item.stock) || get,
      unitEx: payEx != null ? round4(payEx / get) : undefined, indexed: String(r.listing.indexed ?? ''), online: !!r.listing.account?.online,
    });
  }
  return out.sort((a, b) => (a.unitEx ?? Infinity) - (b.unitEx ?? Infinity));
}
function round4(n: number) { return Math.round(n * 10000) / 10000; }

/** Cheapest unit price, and the median of the ten cheapest sellers. */
export function exchangeEstimate(offers: ExchangeOffer[]): { cheapestEx?: number; typicalEx?: number } {
  const units = offers.map((o) => o.unitEx).filter((u): u is number => u != null);
  if (!units.length) return {};
  return { cheapestEx: units[0], typicalEx: median(units.slice(0, 10)) };
}

// ---------------------------------------------------------------- client

export interface TradeClientOptions {
  fetch: FetchLike;
  /** Directory for the trade data cache (stats, items, static, leagues). */
  cacheDir: string;
  userAgent?: string;
  log?: (...parts: unknown[]) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Longest wait queued before giving up with RateLimitError (default 5 s). */
  maxWaitMs?: number;
  /** Search results cache TTL (default 5 min). */
  resultTtlMs?: number;
}

export interface PriceCheckOptions {
  prices: PriceTable;
  league?: string;
  status?: TradeStatus;
  valuableDiv?: number;
  /** Skip the result cache. */
  fresh?: boolean;
  /** Called when a search is about to go out (not when the result cache answers): may wait, or throw to stop it. */
  beforeSearch?: () => void | Promise<void>;
  /** Longest wait for a slot before giving up with RateLimitError (default: the client's maxWaitMs). */
  maxWaitMs?: number;
}

export class TradeClient {
  /** Start conservative; the first answer's headers set the real rules. */
  readonly limiters: { search: RateLimiter; fetch: RateLimiter; data: RateLimiter; exchange: RateLimiter };
  private data?: TradeData;
  private dataAt = 0;
  private dataLoading?: Promise<TradeData>;
  private results = new Map<string, { at: number; value: PriceCheckResult }>();
  private exchanges = new Map<string, { at: number; value: ExchangeResult }>();
  private ua: string;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;

  constructor(private opts: TradeClientOptions) {
    this.ua = opts.userAgent ?? DEFAULT_UA;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.limiters = {
      search: new RateLimiter('search', [{ max: 1, period: 5, penalty: 60 }], this.now),
      fetch: new RateLimiter('fetch', [{ max: 1, period: 4, penalty: 10 }], this.now),
      // Its own policy (trade-exchange-request-limit, 5:15:60 on 2026-12-12).
      exchange: new RateLimiter('exchange', [{ max: 1, period: 5, penalty: 60 }], this.now),
      // Data endpoints are CDN-cached and send no rate headers: a loose rule, only to avoid hammering.
      data: new RateLimiter('data', [{ max: 6, period: 10, penalty: 60 }], this.now),
    };
  }

  /** Trade data, from the disk cache when under a day old (leagues: an hour), else from the site (stale cache if the
   *  site fails). Kept in memory for an hour, then the league list is checked again. */
  loadData(force = false): Promise<TradeData> {
    if (this.data && !force && this.now() - this.dataAt < LEAGUES_MAX_AGE) return Promise.resolve(this.data);
    this.dataLoading ??= (async () => {
      try {
        const lg = await this.cachedData('leagues', force, LEAGUES_MAX_AGE);
        const renew = force || (lg.previous !== undefined && leagueIds(lg.previous) !== leagueIds(lg.data));
        if (renew && !force) this.opts.log?.('trade data', 'league list changed: refreshing stats and items');
        const [stats, items, stat] = await Promise.all(
          (['stats', 'items', 'static'] as const).map((n) => this.cachedData(n, renew).then((r) => r.data)),
        );
        this.data = { stats, items, static: stat, leagues: lg.data };
        this.dataAt = this.now();
        return this.data;
      } finally { this.dataLoading = undefined; }
    })();
    return this.dataLoading;
  }

  /** `previous`: the cached copy a refetch replaced, to tell what changed. */
  private async cachedData(name: 'stats' | 'items' | 'static' | 'leagues', force: boolean, maxAge = DATA_MAX_AGE): Promise<{ data: any; previous?: any }> {
    const file = join(this.opts.cacheDir, `trade-${name}.json`);
    let cached: { fetchedAt: number; data: any } | undefined;
    try { cached = JSON.parse(await readFile(file, 'utf8')); } catch { /* no cache */ }
    if (cached && !force && this.now() - cached.fetchedAt < maxAge) return { data: cached.data };
    try {
      await this.limiters.data.acquire(30_000, this.sleep);
      const res = await this.opts.fetch(`${TRADE_SITE}/api/trade2/data/${name}`, { headers: this.headers() });
      this.limiters.data.update(res.headers, res.status);
      if (!res.ok) throw new TradeApiError(`trade data ${name}: HTTP ${res.status}`, res.status);
      const data = await res.json();
      if (!Array.isArray(data?.result)) throw new TradeApiError(`trade data ${name}: unexpected answer`);
      await mkdir(this.opts.cacheDir, { recursive: true });
      await writeFile(file, JSON.stringify({ fetchedAt: this.now(), data }));
      return { data, previous: cached?.data };
    } catch (e) {
      if (cached) { this.opts.log?.('trade data', name, 'refresh failed, using cache:', (e as Error).message); return { data: cached.data }; }
      throw e;
    }
  }

  /** The given league while the trade site lists it, else `preferred` when listed, else the first softcore
   *  non-Standard league. A league set by hand that ended (the Early Access leagues at 1.0) falls back to the current one. */
  async league(wanted?: string, preferred?: string): Promise<string> {
    const data = wanted ? await this.loadData().catch(() => undefined) : await this.loadData();
    const listed = data?.leagues.result ?? [];
    if (wanted && (!listed.length || listed.some((l) => l.id === wanted))) return wanted;
    if (wanted) this.opts.log?.('trade', `league "${wanted}" is not on the trade site any more, using the current one`);
    return pickLeague(listed, preferred);
  }

  async defaultFilters(parsed: ParsedItem, opts: Omit<DefaultFiltersOptions, 'data'> = {}): Promise<PriceCheckFilters> {
    const data = await this.loadData();
    return defaultFilters(parsed, { ...opts, data });
  }

  /** How long a price check would wait now (ms), for the UI. */
  waitMs(): number { return Math.max(this.limiters.search.waitMs(), this.limiters.fetch.waitMs()); }

  async priceCheck(parsed: ParsedItem, filters: PriceCheckFilters, opts: PriceCheckOptions): Promise<PriceCheckResult> {
    if (parsed.rarity === 'Currency') return currencyCheck(parsed, opts.prices, opts.league);
    // Without a name, a type or a category, the search would find every item of the rarity.
    const it = filters.item;
    if (!it.name?.enabled && !it.baseType.enabled && !it.category?.enabled) throw new TradeApiError('Tick the name, the base or the category to search for.');
    return this.searchPrice(buildQuery(filters, opts.status ?? 'available'), opts);
  }

  /** Prices a ready-made search body (one search, then one or two fetches): the core of priceCheck, also used to price
   *  the outcomes of a craft (market.ts). Results are cached like price checks. */
  async searchPrice(body: Record<string, unknown>, opts: PriceCheckOptions): Promise<PriceCheckResult> {
    const data = await this.loadData();
    const league = await this.league(opts.league);
    const key = createHash('sha1').update(JSON.stringify([league, body])).digest('hex');
    const hit = this.results.get(key);
    const ttl = this.opts.resultTtlMs ?? RESULT_TTL;
    if (hit && !opts.fresh && this.now() - hit.at < ttl) return { ...hit.value, cached: true };
    await opts.beforeSearch?.();

    // Do not start a search whose fetch would have to wait long: fail early instead.
    const maxWait = opts.maxWaitMs ?? this.opts.maxWaitMs ?? 5000;
    const w = this.waitMs();
    if (w > maxWait) throw new RateLimitError(Math.ceil(w / 1000));

    await this.limiters.search.acquire(maxWait, this.sleep);
    const sres = await this.opts.fetch(`${TRADE_SITE}/api/trade2/search/poe2/${encodeURIComponent(league)}`, {
      method: 'POST', headers: { ...this.headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const was = this.limiters.search.rulesText();
    this.limiters.search.update(sres.headers, sres.status);
    if (this.limiters.search.rulesText() !== was) this.opts.log?.('trade', 'search rules', this.limiters.search.rulesText(), 'now', this.limiters.search.describe());
    const search = await this.readJson(sres, 'search');
    const ids: string[] = Array.isArray(search.result) ? search.result : [];
    const total = Number(search.total ?? ids.length);

    const names = currencyNames(data);
    const toEx = currencyToEx(opts.prices, names);
    const page = async (from: number) => {
      await this.limiters.fetch.acquire(maxWait, this.sleep);
      const fres = await this.opts.fetch(`${TRADE_SITE}/api/trade2/fetch/${ids.slice(from, from + FETCH_COUNT).join(',')}?query=${encodeURIComponent(search.id)}`, { headers: this.headers() });
      this.limiters.fetch.update(fres.headers, fres.status);
      const fetched = await this.readJson(fres, 'fetch');
      return (fetched.result ?? []).map((r: any) => listingFromFetch(r, toEx)).filter(Boolean) as Listing[];
    };
    let listings: Listing[] = ids.length ? await page(0) : [];
    // The site sorts by its own currency rates: when they disagree with ours (a currency it cannot convert sorted as if
    // cheap), listings cheaper in fact may be on the next page.
    if (ids.length > FETCH_COUNT && outOfOrder(listings)) {
      try { listings = [...listings, ...await page(FETCH_COUNT)]; } catch (e) {
        if (!(e instanceof RateLimitError)) throw e;
        this.opts.log?.('trade', 'second page skipped:', e.message);
      }
    }
    listings.sort((a, b) => (a.ex ?? Infinity) - (b.ex ?? Infinity));

    const estimate = estimatePrice(listings, total, { now: this.now() });
    const verdict = verdictFor(estimate, total, listings, { divineInEx: opts.prices.divineInEx, valuableDiv: opts.valuableDiv });
    const result: PriceCheckResult = {
      source: 'trade', league, queryId: String(search.id ?? ''), url: tradeUrl(league, String(search.id ?? '')), total, listings,
      estimate, verdict, divineInEx: opts.prices.divineInEx, checkedAt: new Date(this.now()).toISOString(),
      currencies: Object.fromEntries([...new Set(listings.map((l) => l.currency))].flatMap((c) => (names.has(c) ? [[c, names.get(c)!]] : []))),
    };
    if (opts.prices.league && opts.prices.league !== league) {
      result.warning = `Currency values are from ${opts.prices.league}, listings from ${league}.`;
    }
    this.results.set(key, { at: this.now(), value: result });
    for (const [k, v] of this.results) if (this.now() - v.at > ttl) this.results.delete(k);
    return result;
  }

  /** Bulk exchange check of a stackable item (currency, essences, bones, omens...): the cheapest live offers. */
  async exchangeCheck(name: string, opts: PriceCheckOptions): Promise<ExchangeResult> {
    const data = await this.loadData();
    const league = await this.league(opts.league);
    const tag = exchangeTag(data, name);
    if (!tag) throw new TradeApiError(`${name} is not on the currency exchange.`);
    const p = priceOf(opts.prices, name);
    const have = exchangeHave(tag, p.estimate ? undefined : p.ex, opts.prices.divineInEx);
    const body = exchangeQuery(tag, have);
    const key = createHash('sha1').update(JSON.stringify(['exchange', league, body])).digest('hex');
    const hit = this.exchanges.get(key);
    const ttl = this.opts.resultTtlMs ?? RESULT_TTL;
    if (hit && !opts.fresh && this.now() - hit.at < ttl) return { ...hit.value, cached: true };

    const maxWait = this.opts.maxWaitMs ?? 5000;
    await this.limiters.exchange.acquire(maxWait, this.sleep);
    const res = await this.opts.fetch(`${TRADE_SITE}/api/trade2/exchange/poe2/${encodeURIComponent(league)}`, {
      method: 'POST', headers: { ...this.headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    this.limiters.exchange.update(res.headers, res.status);
    const answer = await this.readJson(res, 'exchange');
    const offers = exchangeOffers(answer, tag, currencyToEx(opts.prices, currencyNames(data)));
    const queryId = String(answer.id ?? '');
    const result: ExchangeResult = {
      league, tag, queryId, url: exchangeUrl(league, queryId), total: Number(answer.total ?? offers.length), offers: offers.slice(0, 10),
      ...exchangeEstimate(offers), divineInEx: opts.prices.divineInEx, checkedAt: new Date(this.now()).toISOString(),
    };
    if (opts.prices.league && opts.prices.league !== league) result.warning = `Currency values are from ${opts.prices.league}, listings from ${league}.`;
    this.exchanges.set(key, { at: this.now(), value: result });
    for (const [k, v] of this.exchanges) if (this.now() - v.at > ttl) this.exchanges.delete(k);
    return result;
  }

  private headers(): Record<string, string> {
    return { 'User-Agent': this.ua, Accept: 'application/json' };
  }

  private async readJson(res: FetchResponseLike, what: string): Promise<any> {
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after')) || 60;
      throw new RateLimitError(ra);
    }
    // The site itself down (maintenance, overload): said so, not as a broken answer.
    if (res.status >= 500) throw new TradeApiError(`The trade site is not answering (HTTP ${res.status}). Try again in a moment.`, res.status);
    let body: any;
    try { body = await res.json(); } catch { throw new TradeApiError(`trade ${what}: HTTP ${res.status}, not JSON`, res.status); }
    if (body?.error) throw new TradeApiError(`trade ${what}: ${body.error.message ?? 'error'} (code ${body.error.code ?? res.status})`, res.status);
    if (!res.ok) throw new TradeApiError(`trade ${what}: HTTP ${res.status}`, res.status);
    return body;
  }
}

const leagueIds = (d: TradeData['leagues'] | undefined) => (d?.result ?? []).map((l) => l.id).sort().join('|');

/** `preferred` when listed and softcore, else the first softcore non-Standard league (the site lists the newest first). */
export function pickLeague(leagues: TradeLeague[], preferred?: string): string {
  const sc = leagues.filter((l) => !/^(Standard|Hardcore)$/i.test(l.id) && !/^HC\b|Hardcore|Ruthless|SSF|\(PL\d+\)$/i.test(l.id) && (!l.realm || l.realm === 'poe2'));
  if (preferred && sc.some((l) => l.id === preferred)) return preferred;
  return sc[0]?.id ?? 'Standard';
}

/** Convenience wrappers with the signatures the UI side expects. */
export function createTradeClient(opts: TradeClientOptions): TradeClient { return new TradeClient(opts); }
export function priceCheck(client: TradeClient, parsed: ParsedItem, filters: PriceCheckFilters, opts: PriceCheckOptions) {
  return client.priceCheck(parsed, filters, opts);
}
