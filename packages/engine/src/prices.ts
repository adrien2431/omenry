// Currency prices in Exalted Orbs, from poe.ninja's PoE2 exchange API (values there are in Divine Orbs).

export interface PriceTable {
  league: string;
  updated: string;
  /** Item name -> price in Exalted Orbs. */
  ex: Record<string, number>;
  divineInEx: number;
  chaosInEx: number;
}

export const NINJA_TYPES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Delirium', 'Runes', 'SoulCores', 'Breach', 'Expedition', 'Verisium', 'Fragments'];
const UA = 'poe2-crafter/0.1 (personal crafting assistant; non-commercial)';

/** Rough fallbacks (exalts) used when an item has no market line. Flagged as estimates in the UI. */
export const FALLBACK_EX: Record<string, number> = {
  'Orb of Transmutation': 0.05, 'Greater Orb of Transmutation': 0.5, 'Perfect Orb of Transmutation': 3,
  'Orb of Augmentation': 0.05, 'Greater Orb of Augmentation': 0.5, 'Perfect Orb of Augmentation': 3,
  'Regal Orb': 0.3, 'Greater Regal Orb': 2, 'Perfect Regal Orb': 8,
  'Exalted Orb': 1, 'Greater Exalted Orb': 5, 'Perfect Exalted Orb': 25,
  'Chaos Orb': 3, 'Greater Chaos Orb': 8, 'Perfect Chaos Orb': 30,
  'Orb of Alchemy': 0.5, 'Orb of Annulment': 20, 'Fracturing Orb': 150, 'Divine Orb': 500,
};
const FALLBACK_PATTERNS: [RegExp, number][] = [
  [/^Lesser Essence/, 0.1], [/^Greater Essence/, 2], [/^Perfect Essence/, 40], [/^Essence of (Hysteria|Delirium|Horror|Insanity|the Abyss)/, 60], [/^Essence/, 0.5],
  [/^Gnawed /, 0.5], [/^Preserved /, 3], [/^Ancient /, 20], [/^Altered /, 40],
  [/^Omen of/, 5],
];

export function emptyPrices(): PriceTable {
  return { league: '', updated: '', ex: {}, divineInEx: 500, chaosInEx: 3 };
}

/** Builds a table from poe.ninja exchange "overview" responses (one per type). */
export function parseNinja(league: string, responses: any[]): PriceTable {
  const t = emptyPrices();
  t.league = league;
  t.updated = new Date().toISOString();
  for (const r of responses) {
    if (!r?.lines || !r?.items) continue;
    const rate = r.core?.rates?.exalted;
    if (rate) t.divineInEx = rate;
    if (r.core?.rates?.chaos && rate) t.chaosInEx = rate / r.core.rates.chaos;
    const names = new Map<string, string>(r.items.map((i: any) => [i.id, i.name]));
    for (const l of r.lines) {
      const name = names.get(l.id);
      if (!name || typeof l.primaryValue !== 'number') continue;
      t.ex[name] = l.primaryValue * (rate ?? t.divineInEx);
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
