// Quality currency: which orb the item takes, how much one adds, and what topping up to its maximum is worth for a goal.
import { Game } from './game.ts';
import type { ItemState } from './state.ts';
import { type Goal, score } from './score.ts';

/** Quality currency (whetstones, scraps, etchers, catalysts) stops at 20%. */
export const MAX_QUALITY = 20;
/** 1.0: "The hard cap on item quality is now 50% (previously 40%)" (applies to the item's own quality). */
export const HARD_QUALITY_CAP = 50;

/** Highest quality currency can bring this item to: 20%, plus "+X% to Maximum Quality" (Essence of the Breach: +20%),
 *  never above the 1.0 hard cap of 50%. */
export function maxQuality(game: Game, s: ItemState): number {
  let extra = s.fixed?.['local_maximum_quality_+'] ?? 0;
  for (const m of s.mods) {
    if (!game.data.mods[m.id]) continue;
    const st = game.mod(m.id).stats.find((x) => x.id === 'local_maximum_quality_+');
    if (st) extra += m.values?.[0] ?? st.max;
  }
  return Math.min(HARD_QUALITY_CAP, MAX_QUALITY + extra);
}

/** The quality currency of the item, if it has one (jewellery takes catalysts, which change the mod tags: not a tip). */
export function qualityCurrency(game: Game, s: ItemState): string | undefined {
  const b = game.base(s.base);
  if (!b) return undefined;
  // poe2db / poe2wiki: Whetstone "a martial weapon", Etcher "a wand, staff or sceptre", Scrap "an armour" (foci, shields too).
  if (b.props?.physMax) return "Blacksmith's Whetstone";
  if (/^(Wand|Staff|Sceptre)$/.test(b.itemClass)) return "Arcanist's Etcher";
  if (b.props?.armour || b.props?.evasion || b.props?.es) return "Armourer's Scrap";
  return undefined;
}

/** Average quality one orb adds. In PoE2 it depends on item level, not rarity: "When applying Quality to an item using
 *  Currency, the Equipment's Item Level will determine how much Quality you get. The higher the Item Level, the less
 *  Quality each Currency Item will apply." (poe2wiki.net/wiki/Quality, read 2026-12-06). That page gives no numbers;
 *  this is the formula of the PoE1 wiki for the same rule (poewiki.net/wiki/Quality): max(1, min(30·e^(-ilvl/30) - 0.3, 20)),
 *  the game rounding it up or down at random. ~1.65% at ilvl 82, ~3.8% at 60, 20% below ilvl 12. */
export function qualityPerUse(ilvl: number): number {
  return Math.max(1, Math.min(30 * Math.exp(-ilvl / 30) - 0.3, MAX_QUALITY));
}

export interface QualityTip { currency: string; uses: number; gain: number; to: number }

/** Cheap guaranteed gain: raise quality to 20%. undefined when maxed, corrupted, or worth ~nothing for the goal
 *  (wands/staves/sceptres: quality only feeds their granted skill, which no goal scores). */
export function qualityTip(game: Game, s: ItemState, goal: Goal): QualityTip | undefined {
  const q = s.quality ?? 0;
  const top = maxQuality(game, s);
  if (q >= top || s.corrupted || s.sanctified) return undefined;
  const currency = qualityCurrency(game, s);
  if (!currency) return undefined;
  const now = score(game, s, goal);
  const gain = score(game, { ...s, quality: top }, goal) - now;
  if (!(gain > Math.max(0.01, Math.abs(now) * 0.002))) return undefined;
  return { currency, uses: Math.ceil((top - q) / qualityPerUse(s.ilvl) - 1e-9), gain, to: top };
}
