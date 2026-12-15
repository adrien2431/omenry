// The runes of a Verisium Remnant. Each Runeshape recipe inscribes a fixed list of runes (runeshapes.data.ts), so the
// reward a row of the panel offers says which runes it brings. They empower the monsters of the encounter, and their
// loot with them; how much each one is worth follows the Grand Expedition guide the user plays by:
//   SS Opulent (the one that makes the loot; rush it)
//   S  Power, Death, Bond
//   A  Time, Oath, Rebirth (the only blue one here)
//   B  the other purple runes
//   C  the other blue runes
// A rune counts once on a Remnant: the same rune twice does not stack.
import { RARE_RUNES, RUNESHAPES } from './runeshapes.data.ts';

export type RuneTier = 'SS' | 'S' | 'A' | 'B' | 'C';

const TIERS: Record<string, RuneTier> = { Opulent: 'SS', Power: 'S', Death: 'S', Bond: 'S', Time: 'A', Oath: 'A', Rebirth: 'A' };
const RARE = new Set(RARE_RUNES);

export const runeTier = (rune: string): RuneTier => TIERS[rune] ?? (RARE.has(rune) ? 'B' : 'C');
/** A purple rune of tier A or better: what makes a short Remnant worth running. */
export const goodPurple = (rune: string) => RARE.has(rune) && (runeTier(rune) === 'S' || runeTier(rune) === 'A');

/** Points of a rune, to weigh a Remnant's runes against each other and against a reward (2 points a divine). */
export const RUNE_POINTS: Record<RuneTier, number> = { SS: 10, S: 4, A: 2, B: 1, C: 0 };

/** The runes a recipe inscribes, keyed by its reward and count ("artificer'sorb 3"). */
export interface Recipe { reward: string; count: number; minLevel: number; maxLevel?: number; runes: readonly string[] }
export const recipeKey = (name: string, count: number) => `${name.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[^a-z0-9']+/g, '')} ${count}`;
export const RECIPES: ReadonlyMap<string, Recipe> = new Map(RUNESHAPES.map(([reward, count, minLevel, maxLevel, runes]) =>
  [recipeKey(reward, count), { reward, count, minLevel, ...(maxLevel ? { maxLevel } : {}), runes }]));

/** What a row's runes are worth: each distinct rune once, by tier. */
export function runePoints(runes: readonly string[]): number {
  let p = 0;
  for (const r of new Set(runes)) p += RUNE_POINTS[runeTier(r)];
  return p;
}
