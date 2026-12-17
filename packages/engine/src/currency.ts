// The currencies a player may tick as "I use this for crafting", grouped for the picker.
import type { Game } from './game.ts';
import { BLOODVIALS, BONE_QUALITIES, CURRENCY_NAMES, FORGE_MATERIALS, LEGACY_OMENS, OMEN_NAMES, type OmenId } from './actions.ts';

export interface CurrencyGroup { id: string; label: string; items: string[] }

const SPECIAL_ORDER = ['Lesser', '', 'Greater', 'Perfect'];
const essenceKey = (n: string) => {
  const m = /^(Lesser |Greater |Perfect )?Essence of (?:the )?(.+)$/.exec(n);
  return m ? `${m[2]}|${SPECIAL_ORDER.indexOf((m[1] ?? '').trim())}` : `~${n}`;
};

export function currencyCatalog(game: Game, legacyOmens = false): CurrencyGroup[] {
  const ess = new Map<string, boolean>();
  for (const p of Object.values(game.data.pools)) for (const e of p.essences ?? []) ess.set(e.essence, ess.get(e.essence) || !!e.perfect);
  const byKey = (a: string, b: string) => essenceKey(a).localeCompare(essenceKey(b));
  const names = [...ess.keys()];
  const alloys = names.filter((n) => /Alloy$/.test(n)).sort();
  const essences = names.filter((n) => !/Alloy$/.test(n));
  // 1.0 (poe2db): Gnawed, Preserved and Ancient Jawbone / Rib / Collarbone, Altered Collarbone, and only a Preserved Cranium.
  const bones: string[] = [];
  for (const q of ['gnawed', 'preserved', 'ancient', 'altered'] as const)
    for (const [c, qs] of Object.entries(BONE_QUALITIES)) if (qs.includes(q)) bones.push(`${q[0].toUpperCase()}${q.slice(1)} ${c}`);
  return [
    { id: 'orbs', label: 'Orbs', items: [CURRENCY_NAMES.transmute[0], CURRENCY_NAMES.augment[0], CURRENCY_NAMES.regal[0], 'Orb of Alchemy', CURRENCY_NAMES.exalt[0], CURRENCY_NAMES.chaos[0], 'Orb of Annulment', 'Fracturing Orb'] },
    { id: 'greater', label: 'Greater orbs', items: Object.values(CURRENCY_NAMES).map((x) => x[1]) },
    { id: 'perfect', label: 'Perfect orbs', items: Object.values(CURRENCY_NAMES).map((x) => x[2]) },
    { id: 'essences', label: 'Essences', items: essences.filter((n) => !ess.get(n)).sort(byKey) },
    { id: 'perfect-essences', label: 'Perfect and special essences', items: essences.filter((n) => ess.get(n)).sort(byKey) },
    { id: 'omens', label: 'Omens', items: (Object.keys(OMEN_NAMES) as OmenId[]).filter((o) => legacyOmens || !LEGACY_OMENS.has(o)).map((o) => OMEN_NAMES[o]) },
    { id: 'bones', label: 'Abyssal bones', items: bones },
    // 1.0 Reforging: Forgemark materials (base, Greater, Perfect per class) and Bloodvials.
    { id: 'reforging', label: 'Reforging', items: [...Object.values(FORGE_MATERIALS).flatMap((m) => Object.values(m) as string[]), ...Object.keys(BLOODVIALS)] },
    ...(alloys.length ? [{ id: 'alloys', label: 'Alloys', items: alloys }] : []),
  ];
}

/** A sensible first selection: what a leveling player usually has. */
export const STARTER_CURRENCY = [
  'Orb of Transmutation', 'Orb of Augmentation', 'Regal Orb', 'Orb of Alchemy', 'Exalted Orb', 'Chaos Orb',
];
