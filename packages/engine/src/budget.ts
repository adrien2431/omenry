// Budget answers for a craft target: success chance from a cost sample, and cheaper versions of a target
// to suggest when the budget is too low.
import type { Game } from './game.ts';
import { normalTiers, targetLadders, type TargetMod, type TargetSpec } from './target.ts';

export interface CostStats {
  runs: number;
  /** Mean cost of the runs that finished. */
  mean: number;
  /** Half the runs cost less than this. */
  p50: number;
  /** 9 runs in 10 cost less than this. */
  p90: number;
  pWithinBudget: number;
}

/** Stats of a sorted cost sample (Infinity = never finished) against a budget in exalts. */
export function costStats(sorted: readonly number[], budget: number): CostStats {
  const n = sorted.length;
  if (!n) return { runs: 0, mean: NaN, p50: NaN, p90: NaN, pWithinBudget: 0 };
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] <= budget) lo = m + 1; else hi = m; }
  let sum = 0, k = 0;
  for (const c of sorted) if (Number.isFinite(c)) { sum += c; k++; }
  return { runs: n, mean: k ? sum / k : NaN, p50: sorted[Math.floor(n * 0.5)], p90: sorted[Math.floor(n * 0.9)], pWithinBudget: lo / n };
}

export interface Relaxation {
  /** tier: accept lower tiers · drop: leave one modifier out · need: any N-1 of the modifiers. */
  kind: 'tier' | 'drop' | 'need';
  label: string;
  spec: TargetSpec;
}

/** "+#% to Fire Resistance" -> "Fire Resistance". */
export function shortModLabel(label: string): string {
  return label.split(' / ')[0].replace(/[#%+]/g, '').replace(/^\s*(to|of)\s+/i, '').replace(/\s+/g, ' ').trim() || label;
}

/**
 * Easier versions of a target, cheapest to plan first: one tier lower on every modifier, each modifier left out,
 * then "any N-1 of these". The specs keep everything else (base, item level, prices); `name` is left for the caller.
 */
export function relaxTarget(game: Game, spec: TargetSpec, poolKey: string): Relaxation[] {
  const out: Relaxation[] = [];
  const n = spec.mods.length;
  if (!n) return out;
  const need = Math.min(spec.need ?? n, n);
  const base: TargetSpec = { ...spec, name: undefined };
  const label = (m: TargetMod) => shortModLabel(targetLadders(game, poolKey, m)[0]?.label ?? m.match);
  const tiersOf = (m: TargetMod) => Math.max(0, ...targetLadders(game, poolKey, m).map((l) => normalTiers(game, poolKey, l)));

  // Lower tiers: every capped modifier one step down (two steps too when there is a single modifier).
  const lower = (step: number) => spec.mods.map((m) => {
    const of = tiersOf(m);
    return m.maxTier && m.maxTier < of ? { ...m, maxTier: Math.min(of, m.maxTier + step) } : m;
  });
  for (const step of n === 1 ? [1, 2] : [1]) {
    const mods = lower(step);
    if (mods.every((m, i) => m.maxTier === spec.mods[i].maxTier)) break;
    if (step === 2 && mods.every((m, i) => m.maxTier === lower(1)[i].maxTier)) break;
    const what = n === 1 ? `Accept ${mods[0].maxTier! > 1 ? `T1-T${mods[0].maxTier}` : 'T1'} ${label(mods[0])}` : 'One tier lower on each modifier';
    out.push({ kind: 'tier', label: what, spec: { ...base, mods } });
  }

  if (need === n && n >= 2) {
    spec.mods.forEach((m, i) => out.push({ kind: 'drop', label: `Skip ${label(m)}`, spec: { ...base, mods: spec.mods.filter((_, k) => k !== i), need: undefined } }));
    if (n >= 3) out.push({ kind: 'need', label: `Any ${n - 1} of the ${n}`, spec: { ...base, need: n - 1 } });
  } else if (need < n && need > 1) {
    out.push({ kind: 'need', label: `Any ${need - 1} of the ${n}`, spec: { ...base, need: need - 1 } });
  }
  return out;
}
