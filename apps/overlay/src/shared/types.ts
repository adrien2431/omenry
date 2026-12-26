// Messages shared by the main process, the engine worker and the panel.
import type { Pixels, TargetSpec, WellPanel } from '@omenry/engine';
import type { LangSetting } from './i18n.ts';

export interface Config {
  /** The player's own target item; without one, an endgame base follows the route worth the most on trade. */
  target?: TargetSpec;
  /** Not saved: white base prices learned from price checks this session (exalts, by baseKey), sent with each analysis. */
  basePrices?: Record<string, number>;
  /** Per-target budget for the success chance, in budgetUnit (exalts unless set). */
  budget: number;
  budgetUnit?: 'ex' | 'div';
  /** Currencies I use for crafting (ticked in the picker). null = not chosen yet: every move counts as available. */
  allowed: string[] | null;
  /** Budget (exalts) for "what can my currency do". */
  spendBudget: number;
  maxItemValue: number;
  league: string;
  overlayKey: string;
  /** Key that copies the hovered item. Ctrl+Alt+C is the game's own; any other key makes the app press Ctrl+Alt+C once per use. */
  copyKey: string;
  /** Key that reads the open stash tab once and writes on each stack what it is worth. */
  stashKey: string;
  /** Panel language: auto (system language), English or French. */
  lang: LangSetting;
  windowTitle: string;
  aiEnabled: boolean;
  aiModel: 'haiku' | 'sonnet' | 'opus';
  claudePath: string;
  priceOverrides: Record<string, number>;
  allowDesecration: boolean;
  allowFracture: boolean;
  /** Plans may mark and reforge (1.0 Forgemarks and Bloodvials at the Reforging Bench). */
  allowReforge: boolean;
  /** Price check on the trade site as soon as an item is copied (off: on demand). */
  autoPrice: boolean;
  /** Watch the screen for the Runeshape Combinations panel of a Runic Remnant (the game cannot copy it) and price it. */
  remnantWatch: boolean;
  /** A Remnant whose best reward is worth less than this (exalts) says skip. */
  remnantMinEx: number;
  /** How the Remnant pick is made: by the runes of each recipe (Grand Expedition guide), or by the reward's price only. */
  remnantPick: 'runes' | 'price';
  /** Show the runes each Remnant recipe brings beside its reward. */
  remnantRunes: boolean;
  /** Watch the screen for the Well of Souls and rate the modifiers it offers (tier, roll, the one to take). */
  wellWatch: boolean;
  /** The player's attack skills: skill levels of another kind count for nothing in the goals and the best route. */
  attackKind?: 'any' | 'projectile' | 'melee' | 'trap';
  /** Best route: price what the craft's outcomes sell for on trade (a few searches per item kind, cached 3 hours). */
  marketCheck?: boolean;
  /** Not saved: the market curves of the copied item's routes, sent with the full analysis. */
  markets?: MarketCurve[];
  /** Not saved: what a price check of the copied item says it sells for (exalts), sent with the full analysis. */
  itemPrice?: number;
}

export const DEFAULT_CONFIG: Config = {
  budget: 500, allowed: null, spendBudget: 30, maxItemValue: 20, league: '',
  overlayKey: 'Shift+Space', copyKey: 'Ctrl+Alt+C', stashKey: 'Ctrl+Alt+V', lang: 'auto', windowTitle: 'Path of Exile 2', aiEnabled: true, aiModel: 'sonnet', claudePath: '',
  priceOverrides: {}, allowDesecration: true, allowFracture: true, allowReforge: true, autoPrice: true, remnantWatch: true, remnantMinEx: 10, remnantPick: 'runes', remnantRunes: true, wellWatch: true,
  attackKind: 'any', marketCheck: true,
};

/** What the trade site is asked to price a best route: the requirements as item lines (lowest accepted roll). */
/** The trade searches pricing one best route (the route of one goal of the item's class). */
export interface MarketProbe {
  key: string; goal: string; itemClass: string; base: string; probes: string[][];
  /** Requirements the item already meets: counts below one less than this are not worth a search for it. */
  met?: number;
}
/** Worth in exalts of an item holding k of the route's requirements (k = 0..n), from the cheapest comparable listings. */
export interface MarketCurve {
  key: string; league: string; at: number;
  values: number[];
  /** Listings found for each count, and the search link. */
  totals: number[]; urls: string[];
  /** Counts nobody lists, thin ones, and counts never searched: guessed. */
  estimated: boolean[];
  /** Counts with only a few real listings: capped at a few times the count below. */
  thin?: boolean[];
  /** About how many listings really hold each count. */
  real?: number[];
}

// ---------- marks: what a screen scanner writes over the game ----------
/** good: the thing to do; bad: a warning; plain: information; muted: nothing known. */
export type Tone = 'good' | 'bad' | 'plain' | 'muted';
export interface Box { x: number; y: number; w: number; h: number }
/** A piece of a tag. lead: a word that says what to do; value: a number that matters; note: a detail; tier: a rune
 *  of that tier (coloured by it). */
export interface MarkText { text: string; style?: 'lead' | 'value' | 'note'; tier?: 'SS' | 'S' | 'A' | 'B' | 'C' }
/** Something drawn over the game, in window coordinates (DIP), next to what a scanner read there. */
export type Mark =
  /** An outline around a part of the game. */
  | { kind: 'frame'; box: Box; tone: Tone }
  /** A line of text pieces, its left edge at x, centred on y. */
  | { kind: 'tag'; x: number; y: number; tone: Tone; parts: MarkText[] }
  /** A big word with a line under it, its top left corner at x, y. */
  | { kind: 'sign'; x: number; y: number; tone: Tone; title: string; text?: string }
  /** An amount of a currency (its item name), its bottom right corner at x, y. */
  | { kind: 'price'; x: number; y: number; text: string; icon: string };
/** The marks of one scanner; a new layer replaces its previous one, no marks clears it. */
export interface MarkLayer {
  id: string;
  marks: Mark[];
  /** Standalone test: the screenshot the marks were read from, shown under them. */
  image?: string;
}

export interface ModView {
  side: string;
  label: string;
  affix?: string;
  tier?: number;
  of?: number;
  fractured?: boolean;
  desecrated?: boolean;
  crafted?: boolean;
  unrevealed?: boolean;
  /** Score contribution for the current goal. */
  value?: number;
  /** Target requirement this mod satisfies. */
  req?: number;
  /** Tier ladder of the mod (as the target picker lists it), to start a target from this item. */
  key?: string;
}

export interface OptionView {
  label: string;
  items: string[];
  have: boolean;
  missing: string[];
  valuable: boolean;
  cost: number;
  costEstimate: boolean;
  expected: number;
  gain: number;
  pBetter: number;
  pWorse: number;
  best: string;
  worst: string;
  sampled?: boolean;
}

export interface LadderView {
  key: string;
  side: string;
  label: string;
  p: number;
  known: boolean;
  tiers: { tier: number; p: number; level: number }[];
  /** All tiers of this ladder on the item class (for the target builder). */
  maxTier: number;
}

export interface PlanView {
  name: string;
  /** Planned toward the item's best-in-slot core for the goal (no target of the player's own). */
  auto?: boolean;
  /** That core as a target spec, to keep it as the player's own target and edit it. */
  autoSpec?: TargetSpec;
  expected: number;
  fromScratch: number;
  done: boolean;
  status: { label: string; status: string }[];
  ranked: { label: string; kind?: string; items: string[]; expected: number; cost: number; costEstimate: boolean; pDone: number; pGain: number; pLoss: number; outcomes: { label: string; p: number; kind: string }[]; final?: number; spend?: number; net?: number }[];
  path: { action: string; items?: string[]; expected: number }[];
  states: number;
  truncated: boolean;
  approx: string[];
  priceEstimates: string[];
  sim?: { budget: number; pWithinBudget: number; p50: number; p90: number; mean: number };
  /** Requirements that must be met (all of them unless the target says "any N"). */
  need?: number;
  /** Exalts for a fresh base when the plan starts over. */
  basePrice?: number;
  /** The best move is to start over on a fresh base. */
  restart?: boolean;
  /** Exalts this item saves compared with starting on a fresh base. */
  keepSaves?: number;
  /** Craft or buy: chance that crafting costs less than buying at `price`. */
  buy?: { price: number; pCraftCheaper: number };
  /** Easier versions of the target, when the budget is too low (filled in after the plan). */
  alternatives?: AltView[];
  altPending?: boolean;
  errors: string[];
  ms: number;
  /** Best route (no target of the player's own): what the item is worth now and when the plan stops, what it spends.
   *  `unit` 'ex': worth is the trade price of comparable items (market); else goal points, valued at `rate` exalts each
   *  (the budget sets it). */
  route?: {
    /** The goal of the route followed, and the routes compared: worth when done minus spend, in exalts. */
    goal: string; choices?: { goal: string; net: number }[];
    unit: string; market: boolean; rate: number; now: number; final: number; spend: number; full: number; stop: boolean;
    /** From a white base: worth when done, spend, net of the base price; `stop`: no craft from it pays for itself. */
    fresh: { final: number; spend: number; net: number; stop: boolean };
    /** Market: listings and search links per count of requirements, the count now. `values` are what the plan uses:
     *  the trade prices times `scale` (below 1 when the item's own price check says less than its count's price). */
    totals?: number[]; urls?: string[]; estimated?: boolean[]; thin?: boolean[]; values?: number[]; met: number;
    /** The item's own price check (exalts): what it sells for now. `buy`: what a finished one costs on trade (the top
     *  count's price, not scaled to this item). */
    own?: number; scale?: number; buy?: number;
    budget: number;
  };
}

export interface AltView { kind: 'tier' | 'drop' | 'need'; label: string; spec: TargetSpec; expected: number; pWithinBudget: number; p50: number; p90: number; truncated: boolean }

export interface Analysis {
  ok: boolean;
  error?: string;
  warnings: string[];
  item?: {
    name: string; base: string; itemClass: string; pool: string; poolLabel: string; ilvl: number; rarity: string;
    quality?: number; corrupted?: boolean; mods: ModView[]; open: { prefix: number; suffix: number };
    /** Implicits, runes and enchants, as shown in game. */
    other?: { kind: string; label: string }[];
  };
  /** Keep / sell grade, also for uncrafted items. */
  grade?: { tier: 'S' | 'A' | 'B' | 'C'; verdict: string; goal: { id: string; label: string }; score: number; levelScore: number; potential: number; reasons: string[] };
  /** Raise quality to 20% with quality currency. */
  qualityTip?: { currency: string; uses: number; gain: number; to: number };
  goal?: { id: string; label: string; unit: string; description?: string };
  score?: number;
  dps?: { phys: number; ele: number; aps: number; total: number };
  advice?: { verdict: string; doNow?: OptionView; waitFor?: OptionView; options: OptionView[]; reserve?: string };
  odds?: LadderView[];
  plan?: PlanView;
  /** No target of the player's own, but the item is planned toward its best-in-slot core (in the full analysis). */
  autoPlan?: boolean;
  /** The trade searches that price the best routes' outcomes, one per goal weighed (main runs them before the full
   *  analysis, which follows the route worth the most). */
  marketProbes?: MarketProbe[];
  /** Main is running those searches (done of at most `of`). */
  marketPending?: { done: number; of: number };
  /** Advice limited to the ticked currencies. */
  tracking?: boolean;
  /** A copied stack of currency (no item): its market value. The panel asks for the live exchange offers. */
  currency?: CurrencyView;
  /** An item that is not crafted with currency (gem, waystone, tablet, relic, logbook...) or whose base the game data
   *  does not know: no advice, only its price on the trade site. */
  trade?: TradeItemView;
  ms: number;
}

export interface TradeItemView {
  name: string;
  /** Base type ('' for a gem: its name is its type). */
  base: string;
  itemClass: string;
  rarity: string;
  ilvl?: number;
  quality?: number;
  corrupted?: boolean;
  /** Property lines as the game shows them ("Waystone Tier: 15", "Level: 20 (Max)"). */
  props: string[];
  /** Modifier lines, with their kind (implicit, prefix, suffix, unique, enchant, rune...). */
  mods: { kind: string; label: string }[];
}

/** A stack of currency, essences, bones, omens...: exchange value per unit (undefined: no market line). `league`:
 *  the price table's; `tradeLeague`: the one set in Settings (empty: the current one). `copy` counts the player's copies,
 *  so copying the same stack again checks the exchange again (a re-analysis after a setting change does not). */
export interface CurrencyView { name: string; itemClass: string; stack: number; each?: number; league: string; tradeLeague: string; copy: number }

export interface SpendView { runs: number; mean: number; p10: number; p50: number; p90: number; used: Record<string, number>; firstSteps: string[]; from: number; unit: string }

export type WorkerRequest =
  | { id: number; type: 'init'; dataPath: string }
  | { id: number; type: 'prices'; table: unknown }
  /** `whatIf`: a plan for the coach (another target), not the panel's: it changes nothing the panel follows. */
  | { id: number; type: 'analyze'; text: string; config: Config; withPlan: boolean; whatIf?: boolean }
  | { id: number; type: 'spend'; text: string; config: Config }
  | { id: number; type: 'ladders'; text: string }
  | { id: number; type: 'alternative'; text: string; config: Config; index: number }
  | { id: number; type: 'resolveTarget'; spec: TargetSpec }
  | { id: number; type: 'catalog' }
  /** `goalId`: the goal the panel follows for the copied item (the plan engine picks it; the Well rates on it too). */
  | { id: number; type: 'well'; panel: WellPanel; text: string; config: Config; goalId?: string }
  /** A capture of the stash; `iconsPath`: stash-icons.json. */
  | { id: number; type: 'stash'; image: Pixels; iconsPath: string };

export interface CatalogView { groups: { id: string; label: string; items: { name: string; ex: number; estimate: boolean }[] }[]; starter: string[] }

/** A message of the coach chat; `item`: the name of the item attached to it. */
export interface ChatMsg { role: 'user' | 'assistant'; text: string; item?: string; error?: boolean }

export interface AiContext {
  item?: Analysis['item'];
  grade?: { tier: string; verdict: string; reasons: string[] };
  dps?: Analysis['dps'];
  budgetEx?: number;
  /** Exalts per divine: the coach writes big amounts in divines, as the panel does. */
  divineInEx?: number;
  advice?: Analysis['advice'];
  plan?: PlanView;
  /** The planner's answer, given instead of the advice and the plan when there is a plan: what the panel shows. */
  decision?: {
    next: string; nextCost?: number; ifItWorks: string[]; requirements: { label: string; status: string }[]; stop: boolean;
    worth?: { market: boolean; unit: string; now: number; whenDone: number; spendUntilDone: number; aboveBudget?: boolean; freshBaseNet?: number; freshBaseNotWorthCrafting?: boolean; buyFinished?: number; buyFinishedIsGuess?: boolean };
    alternatives: { move: string; cost: number; worthWhenDone?: number; spendUntilDone?: number; netVsStopping?: number; expectedCost?: number; pBetter: number; pWorse: number }[];
    notes: string[];
  };
  currencies?: string[] | null;
}

/** Auto-update state shown in the panel and the tray. */
export interface UpdateStatus {
  /** The running version. */
  current: string;
  /** disabled: not an installed build (dev or portable run). */
  status: 'disabled' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error';
  /** The version being downloaded or ready to install. */
  next?: string;
  percent?: number;
  error?: string;
  checkedAt?: number;
}
