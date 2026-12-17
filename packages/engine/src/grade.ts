// Item grade: keep, craft, use or sell? Compares the item with the best rare its base can roll, for each goal that
// fits the item class, and rates what crafting could still add (open slots, item level, base, corruption).
import type { ModDef, Side } from './data-types.ts';
import { Game } from './game.ts';
import { type ItemState, type ItemMod, caps, count, VEILED, isFlaskPool, isArmourClass, isJewelPool } from './state.ts';
import { GOALS, type Goal, score, defaultGoal, specialBase } from './score.ts';
import { spawnable } from './pool.ts';
import { maxQuality, qualityCurrency } from './quality.ts';

export interface Grade {
  tier: 'S' | 'A' | 'B' | 'C';
  verdict: string;
  /** The goal the item is best at. */
  goal: { id: string; label: string };
  /** 0..1: score vs an ideal rare of this base at item level 82. */
  score: number;
  /** 0..1: same, vs the ideal at the item's own item level (good for its level?). */
  levelScore: number;
  /** 0..1: crafting potential (open slots, item level able to roll top tiers, base, good mods kept, not corrupted). */
  potential: number;
  reasons: string[];
}

export const MAX_ILVL = 82;
/** Tier cut-offs on `score` (fraction of a perfect item of the base). Calibrated in test/grade.test.ts. */
export const GRADE_CUTS = { S: 0.65, A: 0.45, B: 0.3 };
/** A mod "good for its level": worth this share of an average mod of the ideal item at the item's level. */
const LEVEL_MOD = 0.6;

interface Ideal { score: number; mods: ItemMod[] }
interface Cache { ideals: Map<string, Ideal>; tops: Map<string, ModDef[]>; bestBase: Map<string, number> }
const caches = new WeakMap<Game, Cache>();
const cacheOf = (game: Game) => {
  let c = caches.get(game);
  if (!c) caches.set(game, c = { ideals: new Map(), tops: new Map(), bestBase: new Map() });
  return c;
};

/** Does a custom goal fit this item? One made for a pool fits only that pool. An older one, saved without its pool,
 *  fits where at least half of its weighted stats can roll. */
export function customGoalFits(game: Game, s: ItemState, g: Goal): boolean {
  if (g.pool) return g.pool === s.pool;
  const keys = Object.keys(g.weights);
  if (!keys.length) return false;
  const stats = new Set(game.pool(s.pool).normal.flatMap((e) => game.mod(e.mod).stats.map((x) => x.id)));
  return keys.filter((k) => stats.has(k)).length * 2 >= keys.length;
}

/** Goals that make sense for the item class (custom goals passed in are kept where they fit, see customGoalFits). */
export function gradeGoals(game: Game, s: ItemState, goals: Goal[] = GOALS): Goal[] {
  const b = game.base(s.base), cls = b?.itemClass ?? '';
  const want = new Set<string>();
  if (b?.props?.physMax) want.add('attack-dps');
  else if (isFlaskPool(s.pool)) want.add(s.pool === 'Charms' ? 'charm' : 'flask');
  else if (/Wand|Staff|Focus/.test(cls)) {
    want.add('spell');
    // A focus is also an energy shield piece with resistances (1.0 foci roll ES, ES%, all four resistances).
    if (/Focus/.test(cls)) want.add('defences');
  } else if (/Sceptre/.test(cls)) want.add('minion');
  else {
    const stats = new Set(game.pool(s.pool).normal.flatMap((e) => game.mod(e.mod).stats.map((x) => x.id)));
    const jewel = isJewelPool(s.pool);
    // Attack goal where the pool rolls real attack damage (added damage, attack speed, attack skill levels: 1.0 amulets
    // roll +3 melee, projectile or trap skills; jewels "% increased Attack / Melee / Projectile Damage"): quivers,
    // jewellery, gloves, jewels. Not for accuracy alone, which would make a T1 accuracy helmet a perfect "attack" helmet.
    const attack = [...stats].some((k) => /^attack_(minimum|maximum)_added_|^attack_speed_\+%$|^(melee|projectile|trap)_skill_gem_level_\+$/.test(k)
      || (jewel && /^(attack|melee|projectile)_damage_\+%$/.test(k)));
    if (isArmourClass(cls)) {
      want.add('defences'); want.add('life-res');
      if (attack && /Gloves/.test(cls)) want.add('attack');
    } else {
      want.add('life-res');
      if (attack) want.add('attack');
      // Jewellery and jewels: the spell goal when the pool rolls mods it values (+spell levels on amulets...).
      const g = goals.find((x) => x.id === 'spell');
      if (g && Object.keys(g.weights).some((k) => stats.has(k))) want.add('spell');
      // Minions: amulets (+3 minion skills, Spirit) and jewels (minion damage, speed). Helmets roll +2 minion skills too,
      // but nothing else for minions: a lone mod would make any such helmet "perfect".
      if (stats.has('minion_skill_gem_level_+') || stats.has('minion_damage_+%')) want.add('minion');
      // Jewels: global % Armour / Evasion / Energy Shield.
      if (jewel && [...stats].some((k) => /^(physical_damage_reduction_rating|evasion_rating|maximum_energy_shield)_\+%$/.test(k))) want.add('defences');
    }
  }
  const std = new Set(GOALS.map((g) => g.id));
  // A side goal whose best item is a single mod is no goal for this class: a belt is no spell belt because it rolls
  // mana, nor a Sapphire a life jewel because it rolls 3% recoup (either would grade S on that one mod).
  const def = defaultGoal(game, s).id, multi = !isFlaskPool(s.pool);
  const out = goals.filter((g) => (want.has(g.id) && (g.id === def || !multi || idealItem(game, s, g).mods.length >= 2))
    || (!std.has(g.id) && customGoalFits(game, s, g)));
  return out.length ? out : goals.slice(0, 1);
}

/** Best tier of each ladder the base can roll at this item level. */
function tops(game: Game, s: ItemState, ilvl: number): ModDef[] {
  const c = cacheOf(game).tops, key = `${s.base}|${ilvl}`;
  let r = c.get(key);
  if (r) return r;
  const tags = new Set(game.base(s.base)?.tags ?? []);
  const best = new Map<string, ModDef>();
  for (const e of game.pool(s.pool).normal) {
    const m = game.mod(e.mod);
    if (m.side === 'corrupted' || m.level > ilvl || !spawnable(m.spawn, tags)) continue;
    const k = Game.ladderKey(m), cur = best.get(k);
    if (!cur || m.level > cur.level) best.set(k, m);
  }
  c.set(key, r = [...best.values()]);
  return r;
}

/** Ideal rare of this item's base for a goal at an item level (default 82), quality as in gradeItem. */
export function idealItem(game: Game, s: ItemState, goal: Goal, ilvl = Math.max(MAX_ILVL, s.ilvl)): { score: number; mods: ItemMod[] } {
  const q = qualityCurrency(game, s) ? Math.max(maxQuality(game, s), s.quality ?? 0) : undefined;
  return ideal(game, s, goal, ilvl, q);
}

/** A goal's id and weighted stats: a build profile (profileGoal) changes the stats under the same id. */
const goalKeys = new WeakMap<Goal, string>();
function goalKey(goal: Goal): string {
  let k = goalKeys.get(goal);
  if (k === undefined) goalKeys.set(goal, k = `${goal.id}:${Object.keys(goal.weights).sort().join(',')}`);
  return k;
}

/** Ideal rare of the base for a goal: greedy best marginal mod per open slot, one per family, mid-roll of each tier.
 *  Re-scored after each pick because weapon DPS is multiplicative (flat x % x speed). */
function ideal(game: Game, s: ItemState, goal: Goal, ilvl: number, quality: number | undefined): Ideal {
  const cache = cacheOf(game).ideals;
  const key = `${s.base}|${ilvl}|${goalKey(goal)}|${quality ?? 0}|${JSON.stringify(s.fixed ?? {})}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size > 5000) cache.clear();
  const st: ItemState = { base: s.base, pool: s.pool, ilvl, rarity: 'rare', mods: [], fixed: s.fixed, quality };
  const cap = caps(st);
  let cur = score(game, st, goal);
  const asMod = (m: ModDef): ItemMod => ({ id: m.id, side: m.side as Side });
  // A mod worth nothing alone is worth nothing with others for these goals (weights add up, DPS needs a damage stat).
  let cands = tops(game, s, ilvl).filter((m) => score(game, { ...st, mods: [asMod(m)] }, goal) > cur + 1e-9);
  const families = new Set<string>();
  for (;;) {
    // Filler that adds under 2% (a 5% crit maul's crit suffix, "Light Radius / Mana Regeneration" on a spell ring) is
    // not what makes the item ideal, and would lower the "average mod" the grade measures rolls against.
    let best: ModDef | undefined, bestGain = Math.max(1e-9, Math.abs(cur) * 0.02);
    for (const m of cands) {
      if (count(st, m.side as Side) >= cap[m.side as Side] || m.families.some((f) => families.has(f))) continue;
      const g = score(game, { ...st, mods: [...st.mods, asMod(m)] }, goal) - cur;
      if (g > bestGain) { best = m; bestGain = g; }
    }
    if (!best) break;
    st.mods.push(asMod(best));
    best.families.forEach((f) => families.add(f));
    cur += bestGain;
    cands = cands.filter((m) => m !== best);
  }
  const r = { score: cur, mods: st.mods };
  cache.set(key, r);
  return r;
}

/** Base strength within its pool: base DPS for weapons, base defence for armour; undefined for other classes.
 *  Runeforged and demigod (not_for_sale) bases are special variants, not the bases people craft on: left out of the best. */
function baseFactor(game: Game, s: ItemState): number | undefined {
  const b = game.base(s.base);
  const val = (p = b?.props) => p?.physMax ? (p.physMin! + p.physMax) / 2 * (p.aps ?? 1)
    : p?.lifePerUse ?? p?.manaPerUse ?? (p?.armour ?? 0) + (p?.evasion ?? 0) + (p?.es ?? 0) * 4;
  const mine = val();
  if (!b || !mine) return undefined;
  const c = cacheOf(game).bestBase, key = `${b.pool}|${b.itemClass}`;
  let best = c.get(key);
  if (best === undefined) {
    best = Math.max(...game.data.bases.filter((x) => x.pool === b.pool && x.itemClass === b.itemClass && !specialBase(x)).map((x) => val(x.props)));
    c.set(key, best);
  }
  return best > 0 ? Math.min(1, mine / best) : 1;
}

/** "+(80-89) to maximum Life" -> "maximum Life"; "(36-52)% increased Spell Damage" -> "% Spell Damage"; hybrids joined by "+". */
export function modLabel(m: ModDef): string {
  return m.text.split('\n').map((l) => l.replace(/\(-?[\d.]+-+-?[\d.]+\)|[+-]?\d+(?:\.\d+)?/g, '#').replace(/^\+?#/, '#')
    .replace(/^(Adds )?# to # /, 'added ').replace(/^#% increased /, '% ').replace(/^#% to /, '').replace(/^# to /, '')
    .replace(/^#%? /, '').replace(/#/g, '').replace(/\s+/g, ' ').trim()).join(' + ');
}

const open = (n: number, w: string) => `${n} open ${w}${n > 1 ? 'es' : ''}`;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/**
 * How far the item already is toward each goal of its class: its score against that goal's ideal item (0..1), the
 * goal it leans to most first, the class default first among ties (a blank base leans to nothing).
 */
export function goalLeaning(game: Game, s: ItemState, goals?: Goal[]): { goal: Goal; ratio: number }[] {
  const qc = !!qualityCurrency(game, s);
  const idealQ = qc ? Math.max(maxQuality(game, s), s.quality ?? 0) : undefined;
  const top = Math.max(MAX_ILVL, s.ilvl);
  const atTop: ItemState = { ...s, quality: qc ? idealQ : s.quality, ilvl: top };
  const def = defaultGoal(game, s).id;
  return gradeGoals(game, s, goals).map((goal) => {
    const best = ideal(game, s, goal, top, idealQ);
    return { goal, ratio: best.score > 0 ? clamp(score(game, atTop, goal) / best.score) : 0 };
  }).sort((a, b) => (Math.abs(b.ratio - a.ratio) > 1e-9 ? b.ratio - a.ratio : (b.goal.id === def ? 1 : 0) - (a.goal.id === def ? 1 : 0)));
}

/** Grades an item for the goals that fit its class; the goal it scores best at wins. */
export function gradeItem(game: Game, s: ItemState, goals?: Goal[]): Grade {
  const dead = !!(s.corrupted || s.sanctified || s.unique); // sanctified items cannot be modified either
  // Quality is cheap and certain: compare at 20% (both sides) unless the item can no longer take it.
  const qc = !!qualityCurrency(game, s);
  const idealQ = qc ? Math.max(maxQuality(game, s), s.quality ?? 0) : undefined;
  const item: ItemState = qc && !dead ? { ...s, quality: idealQ } : s;
  const top = Math.max(MAX_ILVL, s.ilvl);
  // Against the ideal at `top`, the item is scored at `top` too: flat added attack damage is worth more at a low item
  // level (referenceHit), which must not make a level 10 ring look like an endgame one.
  const atTop: ItemState = { ...item, ilvl: top };
  const evals = gradeGoals(game, s, goals).map((goal) => {
    const best = ideal(game, s, goal, top, idealQ), atLvl = ideal(game, s, goal, Math.min(s.ilvl, top), idealQ);
    const sc = score(game, atTop, goal);
    return { goal, best, atLvl, sc, ratio: best.score > 0 ? clamp(sc / best.score) : 0, lvl: atLvl.score > 0 ? clamp(score(game, item, goal) / atLvl.score) : 0 };
  });
  // Ties (an item with nothing on it scores 0 everywhere) go to the class default: life & resistances for a white belt,
  // not spell damage because the belt pool has a mana mod.
  const def = defaultGoal(game, s).id;
  const first = evals.find((x) => x.goal.id === def) ?? evals[0];
  const e = evals.reduce((a, b) => (b.ratio > a.ratio + 1e-9 ? b : a), first);
  const { goal } = e;

  // What each explicit mod brings, against an average mod of the ideal item.
  const per = e.best.score / Math.max(1, e.best.mods.length);
  const mods = s.mods.filter((m) => m.id !== VEILED).map((im) => {
    const without = score(game, { ...atTop, mods: atTop.mods.filter((x) => x !== im) }, goal);
    const m = game.mod(im.id);
    return { im, m, q: per > 0 ? clamp((e.sc - without) / per) : 0, tier: game.tier(s.pool, im.id)?.tier };
  }).sort((a, b) => b.q - a.q);
  const veiled = s.mods.filter((m) => m.id === VEILED).length;
  // Leveling: the same, against an average mod of the ideal item at the item's own level. A magic wand with a good
  // spell damage roll for item level 14 is a keeper at level 14, even if it is nothing next to an endgame wand.
  const perLvl = e.atLvl.score / Math.max(1, e.atLvl.mods.length), scLvl = score(game, item, goal);
  const goodForLevel = perLvl > 0 && s.mods.some((im) => im.id !== VEILED
    && (scLvl - score(game, { ...item, mods: item.mods.filter((x) => x !== im) }, goal)) / perLvl >= LEVEL_MOD);

  const rc = caps({ ...s, rarity: 'rare' }), slots = rc.prefix + rc.suffix;
  // A Forgemark or Bloodmark holds its slot: the bench fills it with a random fractured modifier, not one to choose.
  const used = s.mods.length + (s.marks?.length ?? 0);
  const openFrac = clamp((slots - used + veiled * 0.5) / slots);
  const kept = mods.length ? mods.reduce((a, x) => a + x.q, 0) / mods.length : 0;
  // The ideal at the item's level, rescored at `top` like the item (see atTop).
  const atLvlTop = score(game, { base: s.base, pool: s.pool, ilvl: top, rarity: 'rare', mods: e.atLvl.mods, fixed: s.fixed, quality: idealQ }, goal);
  const ilvlF = e.best.score > 0 ? clamp(atLvlTop / e.best.score) : 0;
  const baseRel = baseFactor(game, s), baseF = baseRel ?? 1;
  const goodFrac = mods.some((x) => x.im.fractured && x.q >= 0.6);
  const potential = dead ? 0 : clamp(ilvlF * baseF * (openFrac + (1 - openFrac) * kept) + (goodFrac ? 0.1 : 0));

  const reasons: string[] = [];
  if (s.unique) reasons.push('unique');
  if (s.corrupted) reasons.push('corrupted');
  for (const x of mods.filter((x) => x.q >= 0.25).slice(0, 2))
    reasons.push(`${x.im.fractured ? 'fractured ' : ''}${x.tier ? `T${x.tier} ` : ''}${modLabel(x.m)}`);
  const levelGood = !dead && s.ilvl < 70 && goodForLevel;
  if (!s.unique && mods.length && !mods.some((x) => x.q >= 0.25)) reasons.push(levelGood ? `good rolls for ilvl ${s.ilvl}` : 'no useful modifier');
  if (!dead && s.rarity === 'rare') {
    const op = { prefix: rc.prefix - count(s, 'prefix'), suffix: rc.suffix - count(s, 'suffix') };
    const parts = [op.prefix > 0 ? open(op.prefix, 'prefix') : '', op.suffix > 0 ? open(op.suffix, 'suffix') : ''].filter(Boolean);
    if (parts.length) reasons.push(parts.join(', '));
  }
  if (!dead) {
    if (ilvlF >= 0.97) reasons.push(`ilvl ${s.ilvl}: rolls top tiers`);
    else if (ilvlF < 0.85) reasons.push(`ilvl ${s.ilvl}: no top tiers`);
    if (baseRel !== undefined && baseRel < 0.7) reasons.push('weak base');
    else if (baseRel !== undefined && baseRel >= 0.85 && s.rarity !== 'rare') reasons.push('top base');
  }

  // A flask's modifiers are percentages of its base recovery: a perfect Medium Life Flask is still a leveling flask.
  const score01 = isFlaskPool(s.pool) ? e.ratio * baseF : e.ratio, levelScore = Math.max(e.lvl, score01);
  let tier: Grade['tier'] = score01 >= GRADE_CUTS.S ? 'S' : score01 >= GRADE_CUTS.A ? 'A' : score01 >= GRADE_CUTS.B ? 'B' : 'C';
  let verdict = tier === 'S' ? 'Valuable: price check it' : tier === 'A' ? 'Good to use or sell' : tier === 'B' ? 'Usable: sell cheap or use it' : 'Vendor it';
  // Crafting bases: little on them yet, but a good base at a high item level with room to roll.
  if (tier === 'C' || tier === 'B') {
    if (!dead && potential >= 0.75 && (s.rarity !== 'rare' || openFrac >= 0.5)) { tier = 'B'; verdict = 'Good crafting base'; }
    else if (levelScore >= 0.6 && s.ilvl < 70) { tier = tier === 'C' ? 'B' : tier; verdict = 'Usable while leveling'; }
    else if (tier === 'C' && s.ilvl < 70 && (levelScore >= 0.4 || (levelScore >= 0.15 && goodForLevel))) verdict = 'Usable while leveling';
  }
  if (s.unique) verdict = 'Unique: price check it';
  return { tier, verdict, goal: { id: goal.id, label: goal.label }, score: score01, levelScore, potential, reasons: reasons.slice(0, 4) };
}
