// Runic Remnant: the game's "Runeshape Combinations" panel lists rewards as "1x Olroth's Saga", "3x Artificer's Orb".
// The panel cannot be copied, so the overlay watches the screen (screen.ts): findRemnantPanel spots it on a small
// capture, the Windows OCR reads it, and this file turns the OCR lines into priced rewards and picks the one to take.
import { priceOf, type PriceTable } from './prices.ts';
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
}

export interface RemnantPick {
  rewards: RemnantReward[];
  /** The most valuable reward (undefined when none has a price). */
  best?: RemnantReward;
  /** The best reward is worth less than the threshold: not worth taking. */
  skip: boolean;
  minEx: number;
}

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
  const k = key(text);
  if (k.length < 3) return undefined;
  let best: string | undefined, bestD = Math.max(1, Math.floor(k.length * 0.15)) + 1;
  // A letter may slip, never a number: "Level 5" is not "Level 4", whatever the rest.
  const digits = numbers(text);
  for (const n of names) {
    const nk = key(n);
    if (nk === k) return n;
    if (numbers(n) !== digits) continue;
    const d = distance(k, nk, bestD - 1);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best;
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
    const name = matchItemName(m[2], names);
    if (!name) { found.push({ line, count, name: m[2], known: false }); continue; }
    const p = priceOf(prices, name, overrides);
    found.push({ line, count, name, known: true, each: p.ex, estimate: p.estimate, value: p.ex * count });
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

/** The reward to take: the most valuable one, or skip when even that one is worth less than `minEx` exalts. */
export function pickRemnant(rewards: RemnantReward[], minEx: number): RemnantPick {
  let best: RemnantReward | undefined;
  for (const r of rewards) if (r.value !== undefined && (!best || r.value > best.value!)) best = r;
  return { rewards, best, skip: !best || best.value! < minEx, minEx };
}
