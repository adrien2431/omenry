// Currency prices in Exalted Orbs, from poe.ninja's PoE2 exchange API (values there are in Divine Orbs).

export interface PriceTable {
  league: string;
  updated: string;
  /** Item name -> price in Exalted Orbs. */
  ex: Record<string, number>;
  divineInEx: number;
  chaosInEx: number;
}

export const NINJA_TYPES = ['Currency', 'Essences', 'Ritual', 'Abyss', 'Delirium', 'Runes', 'SoulCores', 'Breach', 'Expedition', 'Verisium', 'Fragments', 'UncutGems', 'LineageSupportGems', 'Idols', 'Forgemarks'];
const UA = 'omenry/0.1 (personal crafting assistant; non-commercial)';

/** Rough fallbacks (exalts) used when an item has no market line. Flagged as estimates in the UI. From poe.ninja's
 *  PoE2 exchange in Conquerors of Wraeclast (1.0), 2026-12-16, league week 1: divine 193.5 ex, chaos 6.1 ex. The Exalted
 *  Orb lost ~75% against the divine in that week, so these drift fast: live prices always win. Omens and bones are
 *  priced one by one because they range from 1 to 1,500 exalts; a flat guess would make the planner misuse them. */
export const FALLBACK_EX: Record<string, number> = {
  'Orb of Transmutation': 0.05, 'Greater Orb of Transmutation': 0.9, 'Perfect Orb of Transmutation': 14,
  'Orb of Augmentation': 0.05, 'Greater Orb of Augmentation': 0.4, 'Perfect Orb of Augmentation': 34,
  'Regal Orb': 0.3, 'Greater Regal Orb': 2.2, 'Perfect Regal Orb': 22,
  'Exalted Orb': 1, 'Greater Exalted Orb': 12, 'Perfect Exalted Orb': 236,
  'Chaos Orb': 6.1, 'Greater Chaos Orb': 17, 'Perfect Chaos Orb': 195,
  'Orb of Alchemy': 0.4, 'Orb of Annulment': 39, 'Fracturing Orb': 331, 'Divine Orb': 193.5, 'Vaal Orb': 1.75,
  'Omen of Light': 1521, 'Omen of Abyssal Echoes': 507, 'Omen of Whittling': 445,
  'Omen of Sinistral Annulment': 495, 'Omen of Dextral Annulment': 466, 'Omen of Sinistral Erasure': 432, 'Omen of Dextral Erasure': 474,
  'Omen of Sinistral Crystallisation': 33, 'Omen of Dextral Crystallisation': 66,
  'Omen of Sinistral Necromancy': 66, 'Omen of Dextral Necromancy': 21,
  'Omen of Sinistral Exaltation': 7, 'Omen of Dextral Exaltation': 11, 'Omen of Greater Exaltation': 7, 'Omen of Catalysing Exaltation': 22,
  'Omen of the Sovereign': 1.4, 'Omen of the Liege': 2.5, 'Omen of the Blackblooded': 8,
  'Ancient Jawbone': 414, 'Ancient Rib': 244, 'Ancient Collarbone': 226,
  'Preserved Jawbone': 4, 'Preserved Rib': 11, 'Preserved Collarbone': 46,
  'Perfect Essence of Battle': 61, 'Essence of Hysteria': 164, 'Essence of the Breach': 39,
  // Reforging (poe.ninja "Forgemarks", 2026-12-17).
  'Crimson Iron': 1.5, 'Sanguine Iron': 202, 'Sovereign Iron': 810,
  'Scarlet Hide': 1.4, 'Incurable Hide': 79, 'Undying Hide': 810,
  'Vermilion Gold': 7, 'Auric Gold': 350, 'Eternal Gold': 794, 'Raw Bloodstone': 36,
  'Bloodvial of Komaki': 191, 'Bloodvial of Eldra': 61, 'Bloodvial of Rithva': 25, 'Bloodvial of Sevira': 114,
};
const FALLBACK_PATTERNS: [RegExp, number][] = [
  [/^Lesser Essence/, 0.5], [/^Greater Essence/, 2], [/^Perfect Essence/, 6], [/^Essence of (Delirium|Horror|Insanity|the Abyss)/, 40], [/^Essence/, 1],
  [/ Flux$/, 5], [/Alloy$/, 10],
  [/^Gnawed /, 0.5], [/^Preserved /, 10], [/^Ancient /, 250], [/^Altered /, 250],
  [/^Omen of/, 50],
];

export function emptyPrices(): PriceTable {
  return { league: '', updated: '', ex: {}, divineInEx: 193.5, chaosInEx: 6.1 };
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
