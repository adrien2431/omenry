// Auto target: the best-in-slot core an expert would craft this item toward, so "improve" mode can be planned with the
// same exact planner as a hand-made target (omens, annulment, Omen of Light, Abyssal Echoes, fracturing, essences,
// desecration, starting over on a fresh base), instead of the greedy one-click advice.
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { type ItemState, isFlaskPool, caps } from './state.ts';
import { score, type Goal } from './score.ts';
import { idealItem } from './grade.ts';
import { ladders, requirementFromLadder, evaluate, type LadderInfo, type Requirement, type Target } from './target.ts';
import { ENDGAME_ILVL } from './improve.ts';

export interface AutoTargetOptions {
  /** Requirements to craft toward on top of the ones the item already meets (default 3 on a fresh base, 2 after). */
  fresh?: number;
  /** Cap on all requirements: each one multiplies the planner's states (default 4). */
  max?: number;
  /** Tiers accepted below the best one the item level can roll (default 1: T1-T2 on an item level 82 base). */
  slack?: number;
}

export interface AutoTarget extends Target {
  /** Requirements the item already meets, in the target's order. */
  kept: number;
}

/** What a mod is, with its element left out: fire, cold and lightning resistance (or added damage) read the same. */
const kind = (m: ModDef) => `${m.side}|${m.stats.map((x) => x.id.replace(/fire|cold|lightning/g, 'X')).sort().join(',')}`;

/** Ladders that only differ from `ref` by their element and whose best reachable tier is worth at least `share` of it. */
function peers(game: Game, s: ItemState, goal: Goal, all: LadderInfo[], ref: ModDef, share: number): { l: LadderInfo; top: ModDef }[] {
  const rare: ItemState = { ...s, rarity: 'rare', mods: [] };
  const base = score(game, rare, goal);
  const val = (m: ModDef) => score(game, { ...rare, mods: [{ id: m.id, side: m.side as Side }] }, goal) - base;
  const want = val(ref) * share;
  const out: { l: LadderInfo; top: ModDef }[] = [];
  for (const l of all) {
    if (l.side !== ref.side) continue;
    const top = game.ladder(s.pool, l.key).find((m) => m.level <= s.ilvl);
    if (top && kind(top) === kind(ref) && val(top) >= want - 1e-9) out.push({ l, top });
  }
  return out;
}

/**
 * The target: requirements already met by the item's good mods (never thrown away by the plan), then the next best
 * mods of the ideal item for the goal, at T1-T2 of what the item level rolls. Interchangeable mods (fire, cold or
 * lightning resistance) are one requirement that any of them meets, as buyers and BiS lists treat them.
 * Undefined when the item is not an endgame crafting base or nothing is left to add.
 */
export function autoTarget(game: Game, s: ItemState, goal: Goal, o: AutoTargetOptions = {}): AutoTarget | undefined {
  if (s.unique || s.corrupted || s.sanctified || s.ilvl < ENDGAME_ILVL || isFlaskPool(s.pool)) return undefined;
  const slack = o.slack ?? 1, max = o.max ?? 4;
  const ideal = idealItem(game, s, goal, s.ilvl).mods;
  if (!ideal.length) return undefined;
  const rare: ItemState = { ...s, rarity: 'rare' };
  const full = score(game, { ...rare, mods: ideal }, goal);
  const ranked = ideal.map((m) => ({ m, v: full - score(game, { ...rare, mods: ideal.filter((x) => x !== m) }, goal) })).sort((a, b) => b.v - a.v);
  const all = ladders(game, s.pool);
  const cap = caps({ ...s, rarity: 'rare' });

  const reqs: { req: Requirement; side: Side; v: number }[] = [];
  const groups = new Map<string, Requirement>();
  for (const { m, v } of ranked) {
    const md = game.mod(m.id);
    // Interchangeable ladders (fire / cold / lightning resistance) share one accepted set: with two of them in the ideal,
    // two requirements accept any of the three, so any two resistances meet them.
    const group = peers(game, s, goal, all, md, 0.9);
    const key = group.map((p) => p.l.key).sort().join('&');
    let req = groups.get(key);
    if (!req) {
      const parts = group.map((p) => requirementFromLadder(game, s.pool, p.l, (game.tier(s.pool, p.top.id)?.tier ?? 1) + slack));
      // "+#% to Fire Resistance (T1-T2)" x3 -> "+#% to Fire/Cold/Lightning Resistance (T1-T2)".
      const els = parts.map((r) => r.label.match(/Fire|Cold|Lightning/)?.[0]);
      const label = parts.length > 1 && els.every(Boolean) ? parts[0].label.replace(els[0]!, els.join('/')) : parts.map((r) => r.label).join(' or ');
      groups.set(key, req = { label, mods: [...new Set(parts.flatMap((r) => r.mods))] });
    }
    reqs.push({ req, side: md.side as Side, v });
  }
  if (!reqs.length) return undefined;

  // Met requirements first (the plan must keep them), then the most valuable missing ones.
  const st = evaluate(game, s, { pool: s.pool, requirements: reqs.map((r) => r.req) }).status;
  const met = reqs.filter((_, i) => st[i] === 'ok' || st[i] === 'locked');
  const missing = reqs.filter((_, i) => st[i] === 'missing' || st[i] === 'wrong');
  const fresh = o.fresh ?? (met.length ? 2 : 3);
  const chosen = [...met];
  const sides = { prefix: met.filter((r) => r.side === 'prefix').length, suffix: met.filter((r) => r.side === 'suffix').length };
  for (const r of missing) {
    if (chosen.length >= Math.max(max, met.length + 1) || chosen.length - met.length >= fresh) break;
    if (sides[r.side] >= cap[r.side]) continue;
    sides[r.side]++;
    chosen.push(r);
  }
  if (chosen.length === met.length) return undefined;
  return { pool: s.pool, base: s.base, ilvl: s.ilvl, requirements: chosen.map((r) => r.req), name: 'Best in slot', kept: met.length };
}
