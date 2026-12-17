// Price check (official PoE2 trade site) types, shared by the main process (src/main/trade.ts) and the panel.
// No Node or Electron imports here: the renderer imports this file.

/** Trade site listing status. "available" is the site default ("Instant Buyout and In Person"). */
export type TradeStatus = 'available' | 'securable' | 'online' | 'onlineleague' | 'any';

/** Which trade stat group a filter uses (the prefix of its trade id). */
export type TradeStatKind = 'explicit' | 'implicit' | 'rune' | 'pseudo' | 'fractured' | 'desecrated' | 'enchant' | 'crafted' | 'skill' | 'sanctum';

/** One modifier filter, editable in the UI. */
export interface StatFilter {
  /** Stable id inside this filter list (not the trade id). */
  id: string;
  /** Human readable line, e.g. "+92 to maximum Life". */
  text: string;
  /** Trade stat id, e.g. "explicit.stat_3299347043". */
  statId: string;
  /** Other trade ids with the same text (sent as a "count >= 1" group with statId). */
  altStatIds?: string[];
  /** Option id for option stats ("Allocates #"). */
  option?: string | number;
  /** The rolled value as the trade site counts it (average for "Adds # to #", sum for pseudo totals). */
  value: number;
  min?: number;
  max?: number;
  enabled: boolean;
  kind: TradeStatKind;
  /** Mod tier (1 = best) when the item text showed it. */
  tier?: number;
  /** Where it comes from on the item (prefix, suffix, implicit, rune...). */
  source?: string;
  /** Why it is on or off by default, short ("covered by total resistance"). */
  note?: string;
}

/** Item property filters (weapon DPS, armour defences, spirit...). Values are the item's own. */
export type PropId = 'dps' | 'pdps' | 'edps' | 'aps' | 'crit' | 'ar' | 'ev' | 'es' | 'block' | 'spirit'
  // Gems
  | 'gem_level' | 'gem_sockets'
  // Waystones (the trade site's map filters)
  | 'map_tier' | 'map_revives' | 'map_packsize' | 'map_magic_monsters' | 'map_rare_monsters' | 'map_bonus' | 'map_iir' | 'map_gold' | 'map_experience'
  // Logbooks and other area items
  | 'area_level';
export interface PropFilter { id: PropId; text: string; value: number; min?: number; max?: number; enabled: boolean }

export interface Toggle<T> { value: T; enabled: boolean }
export interface RangeToggle { min?: number; max?: number; enabled: boolean }

export type TradeRarity = 'normal' | 'magic' | 'rare' | 'unique' | 'nonunique';

export interface ItemFilters {
  /** Unique name (uniques only). */
  name?: Toggle<string>;
  baseType: Toggle<string>;
  /** Trade category id ("armour.chest") and its label. */
  category?: Toggle<string> & { label: string };
  rarity: Toggle<TradeRarity>;
  ilvl: RangeToggle;
  quality: RangeToggle;
  /** Augment (rune) sockets. */
  sockets: RangeToggle;
  /** value = the item's state. Enabled: search only items with the same state. */
  corrupted: Toggle<boolean>;
  fractured?: Toggle<boolean>;
  props: PropFilter[];
}

export interface PriceCheckFilters {
  item: ItemFilters;
  stats: StatFilter[];
  /** What the defaults search for, one line ("Rare Gold Amulet: 5 mods, total res, life"). */
  summary?: string;
}

export interface DefaultFilterOptions {
  /** Percent under the rolled value for min (default 10, EE2 style). */
  rangePercent?: number;
  /** Max filters on by default, item properties and totals included (default 5). */
  maxEnabled?: number;
}

export interface PriceCheckRequest {
  league?: string;
  status?: TradeStatus;
  filters: PriceCheckFilters;
}

export interface Listing {
  amount: number;
  currency: string;          // trade currency id ("exalted", "divine"...)
  ex?: number;               // value in Exalted Orbs (undefined: unknown currency)
  indexed: string;           // ISO date
  account?: string;
  online?: boolean;
  instantBuyout?: boolean;
  mods?: string[];
  /** The explicit lines alone (fractured and desecrated ones included): what explicit stat filters search. */
  explicit?: string[];
  /** Dropped from the estimate (price fixing, stale...). */
  ignored?: string;
}

export interface PriceEstimate { low: number; median: number; high: number; confidence: 'high' | 'medium' | 'low' }

/** 'unpriced': similar items are listed, but none in a currency with a known price. */
export type VerdictKind = 'trash' | 'vendor' | 'sell' | 'valuable' | 'unpriced';
export interface Verdict {
  kind: VerdictKind;
  text: string;
  /** Suggested list price, when worth selling. */
  /** In the currency similar items are listed in (trade id: "exalted", "divine", "chaos", "chance"...). */
  listAt?: { amount: number; currency: string; ex: number };
  /** True when there were too few results to trust (fewer than 3). */
  loosen?: boolean;
}

export interface PriceCheckResult {
  source: 'trade' | 'ninja';
  league: string;
  queryId: string;
  url: string;
  total: number;
  listings: Listing[];
  estimate?: PriceEstimate;
  verdict: Verdict;
  divineInEx: number;
  /** Names of the currencies the listings use, by trade id ("chance" -> "Orb of Chance"). */
  currencies?: Record<string, string>;
  /** Something to tell the user (price table from another league...). */
  warning?: string;
  cached?: boolean;
  checkedAt: string;
}

/** What the UI can show while the limiter is busy. */
export interface RateLimitInfo { kind: string; waitMs: number; rules: string }

/** One seller on the bulk exchange (currency, essences, bones...): pays `pay` of `currency` for `get` of the item. */
export interface ExchangeOffer {
  pay: number;
  currency: string;          // trade currency id the seller asks for ("exalted", "divine")
  get: number;
  stock: number;
  /** Price of one unit in Exalted Orbs (undefined: the asked currency has no known price). */
  unitEx?: number;
  indexed: string;           // ISO date
  online?: boolean;
}

/** Bulk exchange check of a stackable item: the cheapest live offers, like Exiled Exchange 2's "Bulk" tab. */
export interface ExchangeResult {
  league: string;
  /** Trade id of the item ("preserved-jawbone"). */
  tag: string;
  queryId: string;
  url: string;
  total: number;
  /** Cheapest first (at most 10). */
  offers: ExchangeOffer[];
  /** Per unit, in exalts: the cheapest offer, and the median of the cheapest ten (one bait offer does not move it). */
  cheapestEx?: number;
  typicalEx?: number;
  divineInEx: number;
  warning?: string;
  cached?: boolean;
  checkedAt: string;
}
