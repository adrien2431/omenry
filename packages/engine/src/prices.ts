// Currency prices in Exalted Orbs, from poe.ninja's PoE2 exchange API (values there are in Divine Orbs).

export interface PriceTable {
  league: string;
  updated: string;
  /** Item name -> price in Exalted Orbs. */
  ex: Record<string, number>;
  divineInEx: number;
  chaosInEx: number;
}

export const NINJA_TYPES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Delirium', 'Runes', 'SoulCores', 'Breach', 'Expedition', 'Verisium', 'Fragments', 'UncutGems', 'LineageSupportGems', 'Idols'];
const UA = 'omenry/0.1 (personal crafting assistant; non-commercial)';

/** Rough fallbacks (exalts) used when an item has no market line. Flagged as estimates in the UI. Rescaled for the 1.0
 *  league economy (poe.ninja on 2026-12-12, day 2: divine 43 ex, chaos 2.3, annulment 4, fracturing 86), rounded up a
 *  little for the weeks after launch. */
export const FALLBACK_EX: Record<string, number> = {
  'Orb of Transmutation': 0.05, 'Greater Orb of Transmutation': 0.5, 'Perfect Orb of Transmutation': 3,
  'Orb of Augmentation': 0.05, 'Greater Orb of Augmentation': 0.5, 'Perfect Orb of Augmentation': 3,
  'Regal Orb': 0.3, 'Greater Regal Orb': 2, 'Perfect Regal Orb': 8,
  'Exalted Orb': 1, 'Greater Exalted Orb': 5, 'Perfect Exalted Orb': 25,
  'Chaos Orb': 2.5, 'Greater Chaos Orb': 6, 'Perfect Chaos Orb': 40,
  'Orb of Alchemy': 0.4, 'Orb of Annulment': 6, 'Fracturing Orb': 100, 'Divine Orb': 80,
};
const FALLBACK_PATTERNS: [RegExp, number][] = [
  [/^Lesser Essence/, 0.5], [/^Greater Essence/, 2], [/^Perfect Essence/, 20], [/^Essence of (Hysteria|Delirium|Horror|Insanity|the Abyss|the Breach)/, 10], [/^Essence/, 1],
  [/ Flux$/, 5], [/Alloy$/, 10],
  [/^Gnawed /, 0.5], [/^Preserved /, 3], [/^Ancient /, 20], [/^Altered /, 40],
  [/^Omen of/, 5],
];

export function emptyPrices(): PriceTable {
  return { league: '', updated: '', ex: {}, divineInEx: 80, chaosInEx: 2.5 };
}

/** Builds a table from poe.ninja exchange "overview" responses (one per type). Values are in `core.primary`, and
 *  `core.rates` give one primary unit in the other currencies. The primary was the Divine Orb (rates.exalted = exalts per
 *  divine); in the 1.0 league it is the Exalted Orb (rates.divine = 0.0232: 43 exalts per divine), read 2026-12-12. */
export function parseNinja(league: string, responses: any[]): PriceTable {
  const t = emptyPrices();
  t.league = league;
  t.updated = new Date().toISOString();
  for (const r of responses) {
    if (!r?.lines || !r?.items) continue;
    const rates = r.core?.rates ?? {};
    const primary: string = r.core?.primary ?? (rates.exalted ? 'divine' : 'exalted');
    // Exalts per primary unit.
    const k = primary === 'exalted' ? 1 : rates.exalted;
    if (!(k > 0)) continue;
    if (primary === 'divine') t.divineInEx = k;
    else if (rates.divine > 0) t.divineInEx = k / rates.divine;
    if (rates.chaos > 0) t.chaosInEx = k / rates.chaos;
    const names = new Map<string, string>(r.items.map((i: any) => [i.id, i.name]));
    for (const l of r.lines) {
      const name = names.get(l.id);
      if (!name || typeof l.primaryValue !== 'number') continue;
      t.ex[name] = l.primaryValue * k;
    }
  }
  t.ex['Exalted Orb'] = 1;
  t.ex['Divine Orb'] = t.divineInEx;
  return t;
}

export async function fetchNinjaLeagues(): Promise<{ name: string; indexed: boolean; hardcore: boolean }[]> {
  const idx = await fetch('https://poe.ninja/poe2/api/data/index-state', { headers: { 'User-Agent': UA } }).then((r) => r.json()) as any;
  return (idx.economyLeagues ?? []).map((l: any) => ({ name: l.name, indexed: !!l.indexed, hardcore: !!l.hardcore }));
}

/** Live prices. `league` defaults to the indexed softcore league. */
export async function fetchNinjaPrices(league?: string): Promise<PriceTable> {
  if (!league) {
    const ls = await fetchNinjaLeagues();
    league = ls.find((l) => l.indexed && !l.hardcore)?.name ?? 'Standard';
  }
  const res = await Promise.all(NINJA_TYPES.map(async (type) => {
    const url = `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league!)}&type=${type}`;
    try { return await fetch(url, { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.json() : null)); } catch { return null; }
  }));
  return parseNinja(league, res);
}

export interface PriceLookup { ex: number; estimate: boolean }

export function priceOf(t: PriceTable, name: string, overrides: Record<string, number> = {}): PriceLookup {
  if (name in overrides) return { ex: overrides[name], estimate: false };
  if (name in t.ex) return { ex: t.ex[name], estimate: false };
  if (name in FALLBACK_EX) return { ex: FALLBACK_EX[name], estimate: true };
  for (const [re, v] of FALLBACK_PATTERNS) if (re.test(name)) return { ex: v, estimate: true };
  return { ex: 1, estimate: true };
}
