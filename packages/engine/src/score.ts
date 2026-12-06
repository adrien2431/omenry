// Item scoring for "improve" mode: how good is this item for what I want (weapon DPS, life & resistances...).
import type { ModDef } from './data-types.ts';
import { Game, textScales } from './game.ts';
import { type ItemState, type ItemMod, VEILED } from './state.ts';

export interface Goal {
  id: string;
  label: string;
  /** 'dps': local weapon DPS (tooltip-style) plus weighted extras. 'weights': weighted sum of stats. */
  kind: 'dps' | 'weights';
  unit: string;
  /** stat id -> score per point (average roll). For 'dps', extras are expressed in "% more damage". */
  weights: Record<string, number>;
  /** dps: count crit in the DPS figure. */
  crit?: boolean;
  description?: string;
}

const RES = { base_fire_damage_resistance_: 1.2, base_cold_damage_resistance_: 1.2, base_lightning_damage_resistance_: 1.2 };
const res = Object.fromEntries(Object.entries(RES).map(([k, v]) => [`${k}%`, v]));

export const GOALS: Goal[] = [
  {
    id: 'attack-dps', label: 'Weapon DPS', kind: 'dps', unit: 'DPS', crit: false,
    description: 'Physical + elemental damage per second shown on the weapon, plus skill levels and attack bonuses.',
    weights: {
      // "% more damage" equivalents for non-local damage mods on a weapon
      'melee_skill_gem_level_+': 10, 'projectile_skill_gem_level_+': 10, 'elemental_damage_with_attack_skills_+%': 0.5,
      'non_skill_base_all_damage_%_to_gain_as_fire': 1, 'non_skill_base_all_damage_%_to_gain_as_cold': 1, 'non_skill_base_all_damage_%_to_gain_as_lightning': 1,
      'chance_to_fire_1_additional_projectile_%_with_rollover_with_bow_attacks': 0.5,
    },
  },
  {
    id: 'spell', label: 'Spell damage', kind: 'weights', unit: '% dmg',
    description: 'Spell damage, spell levels, cast speed and crit, in "% more damage" equivalents.',
    weights: {
      'spell_damage_+%': 1, 'fire_damage_+%': 0.6, 'cold_damage_+%': 0.6, 'lightning_damage_+%': 0.6, 'chaos_damage_+%': 0.5, 'spell_physical_damage_+%': 0.4,
      'spell_skill_gem_level_+': 15, 'fire_spell_skill_gem_level_+': 9, 'cold_spell_skill_gem_level_+': 9, 'lightning_spell_skill_gem_level_+': 9,
      'chaos_spell_skill_gem_level_+': 7, 'physical_spell_skill_gem_level_+': 6, 'base_cast_speed_+%': 1.2,
      'spell_critical_strike_chance_+%': 0.25, 'base_spell_critical_strike_multiplier_+': 0.4,
      'non_skill_base_all_damage_%_to_gain_as_fire': 1, 'non_skill_base_all_damage_%_to_gain_as_cold': 1, 'non_skill_base_all_damage_%_to_gain_as_lightning': 1,
      'base_maximum_mana': 0.03, 'mana_regeneration_rate_+%': 0.05,
    },
  },
  {
    id: 'minion', label: 'Minions', kind: 'weights', unit: 'pts',
    description: 'Minion levels, minion damage and speed, Spirit.',
    weights: {
      'minion_skill_gem_level_+': 15, 'allies_in_presence_damage_+%': 1, 'allies_in_presence_attack_speed_+%': 1.2, 'allies_in_presence_cast_speed_+%': 1.2,
      'allies_in_presence_critical_strike_chance_+%': 0.25, 'allies_in_presence_critical_strike_multiplier_+': 0.4, 'local_spirit_+%': 0.6,
      'base_spirit_from_equipment': 0.4, 'minion_maximum_life_+%': 0.4, 'allies_in_presence_resist_all_elements_%': 0.5, 'presence_area_+%': 0.05,
    },
  },
  {
    id: 'life-res', label: 'Life & resistances', kind: 'weights', unit: 'pts',
    description: 'Maximum life, elemental and chaos resistances, then attributes and movement speed.',
    weights: {
      base_maximum_life: 1, 'maximum_life_+%': 8, ...res, 'base_chaos_damage_resistance_%': 1.5, 'base_resist_all_elements_%': 3.6,
      additional_strength: 0.3, additional_dexterity: 0.3, additional_intelligence: 0.3, additional_all_attributes: 0.9,
      'base_movement_velocity_+%': 6, base_maximum_energy_shield: 0.6, local_energy_shield: 0.4, base_spirit_from_equipment: 0.3,
      'damage_taken_goes_to_life_over_4_seconds_%': 1,
      base_life_regeneration_rate_per_minute: 0.3 / 60, // the stat is per minute: 0.3 per life per second
    },
  },
  {
    id: 'defences', label: 'Defences', kind: 'weights', unit: 'pts',
    description: 'Armour / evasion / energy shield of the piece, then life and resistances.',
    weights: {
      local_base_physical_damage_reduction_rating: 0.25, 'local_physical_damage_reduction_rating_+%': 1.5,
      local_base_evasion_rating: 0.25, 'local_evasion_rating_+%': 1.5, local_energy_shield: 0.8, 'local_energy_shield_+%': 1.5,
      'local_armour_and_evasion_+%': 1.5, 'local_armour_and_energy_shield_+%': 1.5, 'local_evasion_and_energy_shield_+%': 1.5,
      'local_armour_and_evasion_and_energy_shield_+%': 1.5,
      base_maximum_life: 0.7, ...res, 'base_chaos_damage_resistance_%': 1, 'base_movement_velocity_+%': 5,
    },
  },
];

/** Default goal by item class / base. */
export function defaultGoal(game: Game, s: ItemState): Goal {
  const base = game.base(s.base);
  const cls = base?.itemClass ?? '';
  if (base?.props?.physMax) return GOALS[0];
  if (/Wand|Staff|Focus/.test(cls)) return GOALS[1];
  if (/Sceptre/.test(cls)) return GOALS[2];
  if (/Body Armour|Helmet|Gloves|Boots|Shield|Buckler/.test(cls)) return GOALS[4];
  return GOALS[3];
}

/** Stat values of an item mod: the rolled values when known, else the middle of the tier range. */
function statValues(m: ModDef, im?: ItemMod): Record<string, number> {
  const out: Record<string, number> = {};
  const rolled = im?.values && im.values.length === m.stats.length ? im.values : undefined;
  const k = rolled ? textScales(m) : undefined; // rolled values are text numbers (per second, %), stats may be per minute...
  m.stats.forEach((st, i) => { out[st.id] = (out[st.id] ?? 0) + (rolled ? Math.abs(rolled[i]) * k![i] * Math.sign(st.min + st.max || 1) : (st.min + st.max) / 2); });
  return out;
}

/** Stats of the item: fixed lines (implicits, runes, enchants) plus explicit mods. */
export function totals(game: Game, s: ItemState): Record<string, number> {
  const t: Record<string, number> = { ...s.fixed };
  const cat = s.quality && s.catalyst?.length ? s.catalyst : undefined;
  for (const im of s.mods) {
    if (im.id === VEILED) continue;
    const m = game.mod(im.id);
    // Catalyst quality scales the mods with its tag. Values read from the clipboard already show the boosted number
    // (the game prints the augmented value), so only mods without rolled values (hypothetical, mid-range) get it.
    const rolled = im.values?.length === m.stats.length;
    const k = cat && !rolled && m.tags.some((x) => cat.includes(x)) ? 1 + s.quality! / 100 : 1;
    for (const [id, v] of Object.entries(statValues(m, im))) t[id] = (t[id] ?? 0) + v * k;
  }
  return t;
}

export interface WeaponDps { phys: number; ele: number; aps: number; crit: number; total: number }

/** Tooltip-style weapon DPS (local mods + quality). Quality is a separate "more" multiplier on physical damage:
 *  checked on a Gemini Crossbow (28-112, +24-51 flat, 18% rune, 20% quality) showing 74-231 = (28+24)*1.18*1.2. */
export function weaponDps(game: Game, s: ItemState, t = totals(game, s)): WeaponDps | undefined {
  const p = game.base(s.base)?.props;
  if (!p?.physMax || !p.aps) return undefined;
  const g = (k: string) => t[k] ?? 0;
  const inc = (1 + g('local_physical_damage_+%') / 100) * (1 + (s.quality ?? 0) / 100);
  const phys = ((p.physMin! + g('local_minimum_added_physical_damage')) + (p.physMax + g('local_maximum_added_physical_damage'))) / 2 * inc;
  let ele = 0;
  for (const e of ['fire', 'cold', 'lightning', 'chaos']) ele += (g(`local_minimum_added_${e}_damage`) + g(`local_maximum_added_${e}_damage`)) / 2;
  const aps = p.aps * (1 + g('local_attack_speed_+%') / 100);
  const crit = (p.crit ?? 5) + g('local_critical_strike_chance') / 100; // stat in hundredths of a percent
  return { phys: phys * aps, ele: ele * aps, aps, crit, total: (phys + ele) * aps };
}

export function score(game: Game, s: ItemState, goal: Goal): number {
  const t = totals(game, s);
  let extra = 0;
  for (const [k, w] of Object.entries(goal.weights)) if (t[k]) extra += w * t[k];
  if (goal.kind === 'weights') extra += defenceQuality(game, s, t, goal);
  if (goal.kind === 'dps') {
    const d = weaponDps(game, s, t);
    if (!d) return extra;
    let total = d.total;
    if (goal.crit) total *= 1 + (Math.min(100, d.crit) / 100) * (1 + (t['local_critical_strike_multiplier_+'] ?? 0) / 100);
    return total * (1 + extra / 100);
  }
  return extra;
}

const DEF = [
  // [base prop, flat stat (its weight prices a point of defence), local % stats that apply to it]
  ['armour', 'local_base_physical_damage_reduction_rating', ['local_physical_damage_reduction_rating_+%', 'local_armour_and_evasion_+%', 'local_armour_and_energy_shield_+%']],
  ['evasion', 'local_base_evasion_rating', ['local_evasion_rating_+%', 'local_armour_and_evasion_+%', 'local_evasion_and_energy_shield_+%']],
  ['es', 'local_energy_shield', ['local_energy_shield_+%', 'local_armour_and_energy_shield_+%', 'local_evasion_and_energy_shield_+%']],
] as const;

/** Armour quality is "more" defence on the piece (poe2wiki Quality: "1% more local Armour/Evasion/Energy Shield").
 *  The weight goals only price mods, so quality is priced as the defence points it adds, at the goal's flat-defence weight. */
function defenceQuality(game: Game, s: ItemState, t: Record<string, number>, goal: Goal): number {
  const p = game.base(s.base)?.props;
  if (!s.quality || !p || p.physMax) return 0;
  let pts = 0;
  for (const [prop, flat, pct] of DEF) {
    const w = goal.weights[flat];
    if (!p[prop] || !w) continue;
    const inc = [...pct, 'local_armour_and_evasion_and_energy_shield_+%'].reduce((a, k) => a + (t[k] ?? 0), 0);
    pts += w * (p[prop]! + (t[flat] ?? 0)) * (1 + inc / 100) * s.quality / 100;
  }
  return pts;
}

/** Score contribution of one mod on this item (for "why" explanations). */
export function modScore(game: Game, s: ItemState, modId: string, goal: Goal): number {
  const without = { ...s, mods: s.mods.filter((m) => m.id !== modId) };
  const withMod = s.mods.some((m) => m.id === modId) ? s : { ...s, mods: [...s.mods, { id: modId, side: game.mod(modId).side as 'prefix' }] };
  return score(game, withMod, goal) - score(game, without, goal);
}
