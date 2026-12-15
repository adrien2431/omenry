// Runic Remnant: the game's "Runeshape Combinations" panel lists rewards as "1x Olroth's Saga", "3x Artificer's Orb".
// The panel cannot be copied, so the overlay watches the screen (screen.ts): findRemnantPanel spots it on a small
// capture, the Windows OCR reads it, and this file turns the OCR lines into priced rewards with the runes each one
// brings (runeshape.ts), and picks the one to take.
import { priceOf, type PriceTable } from './prices.ts';
import { goodPurple, RECIPES, recipeKey, runePoints, runeTier } from './runeshape.ts';
import { findCardStack, type OcrLine, type Pixels, type Rect } from './screen.ts';

/** Light warm parchment, the colour of the panel's reward cards (dark text and icons excluded). */
const parchment = (r: number, g: number, b: number) => r >= 120 && r >= g && g >= b && r - b >= 15 && r - b <= 90 && r - g <= 45;

/** The reward list of an open Runeshape Combinations panel on a small capture: a stack of parchment cards. */
export function findRemnantPanel(img: Pixels): (Rect & { cards: number }) | undefined {
  return findCardStack(img, parchment);
}

export interface RemnantReward {
  /** The OCR line the reward was read from (its box locates the row on screen). */
  line: OcrLine;
  count: number;
  /** Item name as priced (the OCR text when no known item matched). */
  name: string;
  known: boolean;
  /** Price of one, in exalts (undefined: unknown item). */
  each?: number;
  estimate?: boolean;
  /** count x each, in exalts. */
  value?: number;
  /** The runes this recipe inscribes, in slot order; undefined when the recipe is not known. */
  runes?: readonly string[];
}

/** Why a reward is the one to take. */
export type RemnantWhy =
  /** Worth KEEP_DIV divines or more: kept whatever its runes. */
  | 'value'
  /** Brings an Opulent rune, the one that makes the loot. */
  | 'opulent'
  /** The best runes, with the reward's value weighed in. */
  | 'runes'
  /** No rune is known: the most valuable reward. */
  | 'price';

export interface RemnantPick {
  rewards: RemnantReward[];
  /** The reward to take; undefined when one has no price (it may be worth more) or none is offered. */
  best?: RemnantReward;
  why?: RemnantWhy;
  /** Near the end of an expedition, the most runes make the most loot: the best row of 7 runes or more, when it is
   *  not `best` (then `best` is the pick early on). */
  late?: RemnantReward;
  /** An Opulent row of 8 runes or more: the expedition can end on it. */
  end: boolean;
  /** Not worth running as it is: reroll it (Liquid Verisium) or leave it. No row has more than 5 runes nor a good
   *  purple one, and the best reward is worth less than minEx; or, runes unknown, the best is worth less than minEx. */
  skip: boolean;
  /** The rewards without a price: while there is one, nothing is picked. */
  unpriced: RemnantReward[];
  minEx: number;
}

/** A reward worth this many divines is kept whatever its runes. */
export const KEEP_DIV = 3;
/** Rows of this many runes or more make the most loot near the end of an expedition. */
export const LATE_RUNES = 7;

/** The numbers of a name, as words ("Level 19"): a 0 the OCR reads for an O inside a word ("0rb") is not one. */
const numbers = (s: string) => s.match(/\b\d+\b/g)?.join(' ') ?? '';
const key = (s: string) => s.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[^a-z0-9']+/g, '');

/** Edit distance, stopped early once over `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      low = Math.min(low, cur[j]);
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** The known item an OCR'd name stands for: exact once punctuation and case are dropped, else the closest within a
 *  few letters (OCR misreads such as "Artificer' s" or "0rb"). */
export function matchItemName(text: string, names: Iterable<string>): string | undefined {
  return closestItem(text, names)?.name;
}

/** matchItemName, with how many letters differ. */
function closestItem(text: string, names: Iterable<string>): { name: string; d: number } | undefined {
  const k = key(text);
  if (k.length < 3) return undefined;
  let best: string | undefined, bestD = Math.max(1, Math.floor(k.length * 0.15)) + 1;
  // A letter may slip, never a number: "Level 5" is not "Level 4", whatever the rest.
  const digits = numbers(text);
  for (const n of names) {
    const nk = key(n);
    if (nk === k) return { name: n, d: 0 };
    if (numbers(n) !== digits) continue;
    const d = distance(k, nk, bestD - 1);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best === undefined ? undefined : { name: best, d: bestD };
}

/** The item a reward's name stands for, and how much of the OCR text it takes: the OCR may read a mark of the panel's
 *  frame after the name as a short word ("Perfect Orb Of Transmutation f;"). Such a word is dropped when the name
 *  matches better without it. */
function rewardItem(text: string, names: Iterable<string>): { name: string; kept: string } | undefined {
  const words = text.split(/\s+/);
  let found: { name: string; kept: string; d: number } | undefined;
  for (let drop = 0; drop <= 2 && drop < words.length; drop++) {
    if (drop && words[words.length - drop].replace(/[^\p{L}\p{N}]/gu, '').length > 2) break;
    const kept = words.slice(0, words.length - drop).join(' ');
    const m = closestItem(kept, names);
    if (m && (!found || m.d < found.d)) found = { ...m, kept };
  }
  return found && { name: found.name, kept: found.kept };
}

// "1x Name": the OCR reads the 1 as I, l or | ("IX Olroth's Saga"), and the x as X or ×.
const REWARD = /^\s*([0-9Il|!]{1,3})\s*[xX×]\s+(\S.*?)\s*$/;

/** The rewards of the Runeshape Combinations panel among OCR lines. Reward texts are right-aligned in the panel: lines
 *  of the same shape elsewhere (chat) are dropped by keeping the largest group sharing a right edge. */
export function readRemnantRewards(lines: OcrLine[], prices: PriceTable, overrides: Record<string, number> = {}): RemnantReward[] {
  const names = new Set([...Object.keys(prices.ex), ...Object.keys(overrides)]);
  const found: RemnantReward[] = [];
  for (const line of lines) {
    const m = REWARD.exec(line.text);
    if (!m) continue;
    const count = Number(m[1].replace(/[Il|!]/g, '1'));
    if (!(count > 0)) continue;
    const item = rewardItem(m[2], names);
    if (!item) {
      const recipe = recipeOf(m[2], count);
      found.push({ line, count, name: recipe?.reward ?? m[2], known: false, ...(recipe ? { runes: recipe.runes } : {}) });
      continue;
    }
    // The line without what was dropped after the name: its right edge lines up with the other rewards'. It ends where
    // the OCR's box of the last kept word ends, or, without word boxes, as far in as the letters kept.
    const dropped = m[2].split(/\s+/).length - item.kept.split(/\s+/).length;
    const words = line.text.trim().split(/\s+/).length;
    const w = !dropped ? line.w
      : line.ends?.length === words ? line.ends[words - 1 - dropped]
      : line.w * (line.text.length - (m[2].length - item.kept.length)) / line.text.length;
    const p = priceOf(prices, item.name, overrides);
    const runes = recipeOf(item.name, count)?.runes;
    found.push({ line: { ...line, w }, count, name: item.name, known: true, each: p.ex, estimate: p.estimate, value: p.ex * count, ...(runes ? { runes } : {}) });
  }
  if (found.length < 2) return found.filter((r) => r.known);
  const right = (r: RemnantReward) => r.line.x + r.line.w;
  let group: RemnantReward[] = [];
  for (const r of found) {
    const tol = Math.max(8, r.line.h * 0.6);
    const g = found.filter((o) => Math.abs(right(o) - right(r)) <= tol);
    if (g.length > group.length || (g.length === group.length && g.filter((o) => o.known).length > group.filter((o) => o.known).length)) group = g;
  }
  return group.sort((a, b) => a.line.y - b.line.y);
}

/** The recipe of a reward: its name as priced, else the closest recipe offering that many. */
function recipeOf(name: string, count: number) {
  const exact = RECIPES.get(recipeKey(name, count));
  if (exact) return exact;
  const names = [...RECIPES.values()].filter((r) => r.count === count).map((r) => r.reward);
  const m = closestItem(name, names);
  return m && RECIPES.get(recipeKey(m.name, count));
}

/** What a row is worth, runes and reward together: rune points (runeshape.ts) and 2 points a divine. */
const score = (r: RemnantReward, divineInEx: number) => runePoints(r.runes ?? []) + 2 * (r.value ?? 0) / divineInEx;
const most = <T>(xs: T[], ...keys: ((x: T) => number)[]) =>
  xs.reduce<T | undefined>((a, x) => {
    if (!a) return x;
    for (const k of keys) { const d = k(x) - k(a); if (d) return d > 0 ? x : a; }
    return a;
  }, undefined);

/** The reward to take, following the Grand Expedition guide: a reward of KEEP_DIV divines or more is kept; else an
 *  Opulent row, the longest one; else the best runes (each once, by tier) with the reward weighed in. A Remnant of 5
 *  runes or fewer without a good purple rune nor a reward worth minEx is skipped (rerolled). Near the end, the best
 *  row of 7 runes or more (`late`). Without known runes, or with `byRunes` off, the most valuable reward, skipped
 *  under minEx. */
export function pickRemnant(rewards: RemnantReward[], minEx: number, divineInEx = 80, byRunes = true): RemnantPick {
  const unpriced = rewards.filter((r) => r.value === undefined);
  const none: RemnantPick = { rewards, skip: false, end: false, unpriced, minEx };
  if (unpriced.length || !rewards.length) return none;
  const value = (r: RemnantReward) => r.value!;
  const n = (r: RemnantReward) => r.runes?.length ?? 0;
  const points = (r: RemnantReward) => score(r, divineInEx);
  const rich = rewards.filter((r) => r.value! >= KEEP_DIV * divineInEx);
  if (rich.length) return { ...none, best: most(rich, value), why: 'value' };
  if (!byRunes || rewards.some((r) => !r.runes)) {
    const best = most(rewards, value)!;
    return { ...none, best, why: 'price', skip: best.value! < minEx };
  }
  const opulent = rewards.filter((r) => r.runes!.some((x) => runeTier(x) === 'SS'));
  if (opulent.length) {
    const best = most(opulent, n, points)!;
    return { ...none, best, why: 'opulent', end: n(best) >= 8 };
  }
  const best = most(rewards, points, n, value)!;
  const skip = Math.max(...rewards.map(n)) <= 5 && !rewards.some((r) => r.runes!.some(goodPurple)) && best.value! < minEx;
  const late = n(best) < LATE_RUNES ? most(rewards.filter((r) => n(r) >= LATE_RUNES), points, n, value) : undefined;
  return { ...none, best, why: 'runes', skip, ...(late ? { late } : {}) };
}
