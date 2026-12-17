// Item scoring for "improve" mode: how good is this item for what I want (weapon DPS, life & resistances...).
import type { ModDef, BaseDef } from './data-types.ts';
import { Game, textScales } from './game.ts';
import { type ItemState, type ItemMod, VEILED, isFlaskPool, isArmourClass, isJewelPool } from './state.ts';

export interface Goal {
  id: string;
  label: string;
  /** 'dps': local weapon DPS (tooltip-style) plus weighted extras. 'weights': weighted sum of stats. */
  kind: 'dps' | 'weights';
  unit: string;
  /** stat id -> score per point (average roll). For 'dps', extras are expressed in "% more damage". */
  weights: Record<string, number>;
  /** dps: count crit mods in the score, as "% more damage" over the base's own crit (an item without crit mods scores
   *  its tooltip DPS). */
  crit?: boolean;
  /** weights: score flat damage added to attacks (rings, quivers, gloves) as "% more damage" against a typical attack
   *  hit at the item's level, times this. */
  addedAttack?: number;
  description?: string;
  /** Custom goals: the item pool the goal was made for. It applies only to items of that pool. */
  pool?: string;
}

const RES = { base_fire_damage_resistance_: 1.2, base_cold_damage_resistance_: 1.2, base_lightning_damage_resistance_: 1.2 };
const res = Object.fromEntries(Object.entries(RES).map(([k, v]) => [`${k}%`, v]));

/** Jewels (1.0 data): damage, speed and defence stats of Rubies, Emeralds, Sapphires and Diamonds, which roll nowhere
 *  else. Each goal takes its own share below, so a jewel is graded on what it rolled. */
const PEN = { 'base_reduce_enemy_fire_resistance_%': 0.7, 'base_reduce_enemy_cold_resistance_%': 0.7, 'base_reduce_enemy_lightning_resistance_%': 0.7 };
/** Time-Lost jewels: "(16-24)% increased Effect of Notable Passive Skills in Radius" scales whatever the notables in
 *  its radius give, so every build goal values it. ~3.6 points at 24%: about one top Time-Lost damage roll. */
const NOTABLE = { 'local_jewel_notable_passive_in_radius_effect_+%': 0.15 };

/** "% more damage" per skill gem level, measured in the game files (median over released gems, levels 20 -> 23):
 *  scripts/research/gem-levels.mjs on RePoE PoE2 1.0. Attacks scale by "Attack Damage: X% of base" (melee 5.25,
 *  projectile 5.35, all attacks 5.35), the damage skills traps trigger 7.18, spells by their base damage 15.86. */
const LEVEL = { attack: 5.3, trap: 7.2, spell: 16 };

const CHARGES = {
  'local_max_charges_+%': 0.3, 'local_charges_added_+%': 0.5, 'local_charges_used_+%': -1, 'local_flask_gain_X_charges_every_minute': 2.5,
  'local_%_chance_to_gain_flask_charge_on_kill': 0.6,
};

export const GOALS: Goal[] = [
  {
    id: 'attack-dps', label: 'Weapon DPS', kind: 'dps', unit: 'DPS', crit: true,
    description: 'Physical + elemental damage per second shown on the weapon, plus crit, skill levels and attack bonuses.',
    weights: {
      // "% more damage" equivalents for non-local damage mods on a weapon. "all Attack Skills" (Perfect Essence of Battle).
      'attack_skill_gem_level_+': LEVEL.attack, 'melee_skill_gem_level_+': LEVEL.attack, 'projectile_skill_gem_level_+': LEVEL.attack,
      'elemental_damage_with_attack_skills_+%': 0.5,
      'non_skill_base_all_damage_%_to_gain_as_physical': 1, 'non_skill_base_all_damage_%_to_gain_as_fire': 1, 'non_skill_base_all_damage_%_to_gain_as_cold': 1, 'non_skill_base_all_damage_%_to_gain_as_lightning': 1,
      'chance_to_fire_1_additional_projectile_%_with_rollover_with_bow_attacks': 0.5,
      // 1.0 trap weapons (Shadow) are attack weapons: their trap levels, trap limit and trap cooldown.
      'trap_skill_gem_level_+': LEVEL.trap, base_number_of_traps_allowed: 10, 'placing_traps_cooldown_recovery_+%': 0.3,
    },
  },
  {
    id: 'spell', label: 'Spell damage', kind: 'weights', unit: '% dmg',
    description: 'Spell damage, spell levels, cast speed and crit, in "% more damage" equivalents.',
    weights: {
      // 1.0 has no "increased Spell Physical Damage" mod any more (0.5 wands, staves, foci): its weight was dead.
      'spell_damage_+%': 1, 'fire_damage_+%': 0.6, 'cold_damage_+%': 0.6, 'lightning_damage_+%': 0.6, 'chaos_damage_+%': 0.5,
      'elemental_damage_+%': 0.6, ...PEN, ...NOTABLE, // jewels
      // 1.0 wand / staff / focus prefixes: "% more Spell Damage", not diluted by other increases.
      'wand_mod_all_spell_damage_+%_final': 1.5, 'staff_mod_all_spell_damage_+%_final': 1.5, 'foci_mod_all_spell_damage_+%_final': 1.5,
      'spell_skill_gem_level_+': LEVEL.spell, 'all_skill_gem_level_+': LEVEL.spell, 'fire_spell_skill_gem_level_+': 9, 'cold_spell_skill_gem_level_+': 9, 'lightning_spell_skill_gem_level_+': 9,
      'chaos_spell_skill_gem_level_+': 7, 'physical_spell_skill_gem_level_+': 6, 'base_cast_speed_+%': 1.2,
      'spell_critical_strike_chance_+%': 0.25, 'base_spell_critical_strike_multiplier_+': 0.4,
      'non_skill_base_all_damage_%_to_gain_as_fire': 1, 'non_skill_base_all_damage_%_to_gain_as_cold': 1, 'non_skill_base_all_damage_%_to_gain_as_lightning': 1,
      'non_skill_base_all_damage_%_to_gain_as_physical': 1, 'non_skill_base_all_damage_%_to_gain_as_chaos': 1,
      // "of Elemental Damage" only: elemental spells, like "increased Elemental Damage" above.
      'non_skill_base_elemental_damage_%_to_gain_as_cold': 0.6,
      'base_maximum_mana': 0.03, 'mana_regeneration_rate_+%': 0.05,
      // 1.0 wand / staff suffix: like the bow's "chance to fire an additional arrow", for projectile spells.
      'spell_skills_fire_2_additional_projectiles_final_chance_%': 0.5,
    },
  },
  {
    id: 'minion', label: 'Minions', kind: 'weights', unit: 'pts',
    description: 'Minion levels, minion damage and speed, Spirit.',
    weights: {
      // shortcut: 15 per minion level is not measured (RePoE has no gem level -> minion level table); measure it when it does.
      'minion_skill_gem_level_+': 15, 'all_skill_gem_level_+': 15, 'allies_in_presence_damage_+%': 1, 'allies_in_presence_attack_speed_+%': 1.2, 'allies_in_presence_cast_speed_+%': 1.2,
      'allies_in_presence_critical_strike_chance_+%': 0.25, 'allies_in_presence_critical_strike_multiplier_+': 0.4, 'local_spirit_+%': 0.6,
      'base_spirit_from_equipment': 0.4, 'minion_maximum_life_+%': 0.4, 'allies_in_presence_resist_all_elements_%': 0.5, 'presence_area_+%': 0.05,
      // Sceptre "Allies in your Presence deal X to Y added Attack Damage": per point of each end, so 0.6 per point of the
      // average. A T1 fire roll (~34 average) is ~20, less than a T1 Spirit or damage prefix: it helps attacking minions only.
      ...Object.fromEntries(['physical', 'fire', 'cold', 'lightning'].flatMap((e) => ['minimum', 'maximum'].map((k) => [`allies_in_presence_attack_${k}_added_${e}_damage`, 0.3]))),
      // Jewels: the same stats as the sceptre's presence ones, for minions only; companions are minions too.
      'minion_damage_+%': 1, 'minion_attack_and_cast_speed_+%': 1.2, 'minion_critical_strike_multiplier_+': 0.4, 'companion_damage_+%': 0.5,
      ...NOTABLE,
    },
  },
  {
    id: 'life-res', label: 'Life & resistances', kind: 'weights', unit: 'pts',
    description: 'Maximum life, elemental and chaos resistances, then attributes and movement speed.',
    weights: {
      base_maximum_life: 1, 'maximum_life_+%': 8, ...res, 'base_chaos_damage_resistance_%': 1.5, 'base_resist_all_elements_%': 3.6,
      additional_strength: 0.3, additional_dexterity: 0.3, additional_intelligence: 0.3, additional_all_attributes: 0.9,
      'base_movement_velocity_+%': 6, base_maximum_energy_shield: 0.6, local_energy_shield: 0.4, base_spirit_from_equipment: 0.3,
      base_maximum_ward: 0.6, // 1.0 Runic Ward (alloys): a pool like energy shield
      'damage_taken_goes_to_life_over_4_seconds_%': 1,
      base_life_regeneration_rate_per_minute: 0.3 / 60, // the stat is per minute: 0.3 per life per second
      // Belt flask sustain (1.0 added the "Flasks gain 0.57-0.62 charges per Second" prefix; the stat is per minute):
      // a T1 roll is ~29 points, about a mid life roll, so a life + three resistances belt is no longer "perfect".
      generate_x_charges_for_any_flask_per_minute: 0.8, 'flask_life_recovery_rate_+%': 0.4, 'flask_charges_gained_+%': 0.3, 'flask_charges_used_+%': -0.4,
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
      // Jewels: global "% increased Armour / Evasion / Energy Shield" (amulets roll them too, but are not graded on defences).
      'physical_damage_reduction_rating_+%': 0.5, 'evasion_rating_+%': 0.5, 'maximum_energy_shield_+%': 0.5, ...NOTABLE,
      base_maximum_ward: 0.6, // 1.0 Runic Ward (alloys)
    },
  },
  {
    id: 'attack', label: 'Attack damage', kind: 'weights', unit: '% dmg', addedAttack: 1,
    description: 'Attack damage from jewellery, quivers, gloves and jewels: added damage, attack speed, crit, skill levels, in "% more damage" equivalents.',
    weights: {
      'attack_speed_+%': 1, 'attack_skill_gem_level_+': LEVEL.attack, 'all_skill_gem_level_+': LEVEL.attack, 'melee_skill_gem_level_+': LEVEL.attack,
      'projectile_skill_gem_level_+': LEVEL.attack, 'damage_+%_with_bow_skills': 0.5, 'trap_skill_gem_level_+': LEVEL.trap, 'trap_damage_+%': 0.5,
      'elemental_damage_with_attack_skills_+%': 0.5, 'attack_critical_strike_chance_+%': 0.15, 'critical_strike_chance_+%': 0.15,
      'attack_critical_strike_multiplier_+': 0.2, 'base_critical_strike_multiplier_+': 0.2, accuracy_rating: 0.03, 'base_chance_to_pierce_%': 0.1,
      'chance_to_fire_1_additional_projectile_%_with_rollover_with_bow_attacks': 0.5, 'non_skill_base_all_damage_%_to_gain_as_physical': 1,
      'non_skill_base_all_damage_%_to_gain_as_fire': 1, 'non_skill_base_all_damage_%_to_gain_as_cold': 1, 'non_skill_base_all_damage_%_to_gain_as_lightning': 1,
      // Jewels: "increased" attack damage is diluted by the other increases (~1/3 of a "more"), half the weight of attack
      // speed like the bow skills damage above; narrower kinds (one weapon, melee or projectile only) a little less.
      'attack_damage_+%': 0.5, 'melee_damage_+%': 0.4, 'projectile_damage_+%': 0.4, 'physical_damage_+%': 0.4, 'elemental_damage_+%': 0.4,
      'bow_damage_+%': 0.4, 'crossbow_damage_+%': 0.4, 'dagger_damage_+%': 0.4, 'mace_damage_+%': 0.4, 'quarterstaff_damage_+%': 0.4,
      'spear_damage_+%': 0.4, 'sword_damage_+%': 0.4, 'damage_+%_to_rare_and_unique_enemies': 0.3, 'empowered_attack_damage_+%': 0.25,
      ...PEN, ...NOTABLE,
    },
  },
  {
    id: 'flask', label: 'Flask', kind: 'weights', unit: 'pts',
    description: 'Life and mana flasks: more recovery, faster or instant recovery, and more charges, in "% better flask" equivalents.',
    weights: {
      'local_flask_amount_to_recover_+%': 1, 'local_flask_life_to_recover_+%': 0.8, 'local_flask_mana_to_recover_+%': 0.8,
      'local_flask_removes_%_of_life_recovery_from_mana_on_use': -1, 'local_flask_removes_%_of_mana_recovery_from_life_on_use': -1,
      'local_flask_recovery_speed_+%': 0.5, 'local_flask_recovery_amount_%_to_recover_instantly': 1, 'local_flask_recovers_instantly': 90,
      'local_flask_amount_to_recover_+%_when_on_low_life': 0.4, 'local_flask_amount_to_recover_+%_when_on_low_mana': 0.4, ...CHARGES,
    },
  },
  {
    id: 'charm', label: 'Charm', kind: 'weights', unit: 'pts',
    description: 'Charms: longer effect, life, mana or guard on use, and more charges, in "% better charm" equivalents.',
    weights: {
      'local_charm_duration_+%': 1, charm_recover_X_life_when_used: 0.1, charm_recover_X_mana_when_used: 0.08, charm_gain_X_guard_for_duration: 0.08,
      ...CHARGES,
    },
  },
];

const goalById = (id: string) => GOALS.find((g) => g.id === id)!;

/** What the player's attack skills are: skill levels of another kind are worth nothing to them. */
export type AttackKind = 'any' | 'projectile' | 'melee' | 'trap';
export interface BuildProfile { attack?: AttackKind }

const LEVEL_STATS = { projectile: 'projectile_skill_gem_level_+', melee: 'melee_skill_gem_level_+', trap: 'trap_skill_gem_level_+' } as const;
/** Bow-only bonuses: nothing for a melee build. */
const BOW_STATS = ['chance_to_fire_1_additional_projectile_%_with_rollover_with_bow_attacks', 'damage_+%_with_bow_skills', 'projectile_damage_+%', 'bow_damage_+%'];

/**
 * The goal for this player's build, on an item of `pool`. Attack goals value the skill levels of the build's attacks
 * only: "+3 to Level of all Trap Skills" is worth nothing to a bow build. 'any' (no build set) values projectile and
 * melee levels, and trap levels only on trap weapons: +3 trap amulets list at 1 chaos while +3 projectile ones sell for
 * 40 chaos to 2 divines (trade, 2026-12-17), so a trap level is no general attack bonus.
 */
export function profileGoal(goal: Goal, profile: BuildProfile = {}, pool?: string): Goal {
  if (goal.kind !== 'dps' && goal.id !== 'attack') return goal;
  const kind = profile.attack ?? 'any';
  const w = { ...goal.weights };
  const trapWeapon = pool === 'Traps';
  if (kind === 'any') { if (!trapWeapon) delete w[LEVEL_STATS.trap]; }
  else {
    for (const [k, stat] of Object.entries(LEVEL_STATS)) if (k !== kind && !(k === 'trap' && trapWeapon)) delete w[stat];
    if (kind === 'melee') for (const k of BOW_STATS) delete w[k];
  }
  return { ...goal, weights: w };
}


/** Special variants nobody crafts on, left out of "best base" figures: runeforged / runemastered and demigod
 *  (not_for_sale) bases, and unreleased placeholders ("[DNT] Banded Flail": the 1.0 data has two dozen such axes and flails). */
export function specialBase(b: BaseDef): boolean {
  return b.name.startsWith('[') || /^Rune(forged|mastered) /.test(b.name) || b.tags.some((t) => t === 'runeforged' || t === 'not_for_sale');
}

/** Default goal by item class / base. */
export function defaultGoal(game: Game, s: ItemState): Goal {
  const base = game.base(s.base);
  const cls = base?.itemClass ?? '';
  if (base?.props?.physMax) return goalById('attack-dps');
  if (s.pool === 'Charms') return goalById('charm');
  if (isFlaskPool(s.pool)) return goalById('flask');
  if (/Wand|Staff|Focus/.test(cls)) return goalById('spell');
  if (/Sceptre/.test(cls)) return goalById('minion');
  if (isArmourClass(cls)) return goalById('defences');
  if (/Quiver/.test(cls)) return goalById('attack');
  // Jewels roll no life and no resistances: Sapphires are caster jewels, the others attack jewels.
  if (isJewelPool(s.pool)) return goalById(/Sapphire/.test(s.pool) ? 'spell' : 'attack');
  return goalById('life-res');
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
  // Flat "+% to Critical Hit Chance" is in hundredths of a percent. 1.0 turned the martial weapon crit mods into
  // "% increased Critical Hit Chance" (local), which scales the base chance.
  const crit = ((p.crit ?? 5) + g('local_critical_strike_chance') / 100) * (1 + g('local_critical_strike_chance_+%') / 100);
  return { phys: phys * aps, ele: ele * aps, aps, crit, total: (phys + ele) * aps };
}

export function score(game: Game, s: ItemState, goal: Goal): number {
  const t = totals(game, s);
  // A trap weapon's attacks are its trap skills: its "all Attack Skills" levels are trap levels (7.2%, not 5.3%).
  // Only for goals that value trap levels above attack levels: a custom goal on attack levels alone keeps them.
  const w = (k: string) => goal.weights[k] ?? 0;
  if (t['attack_skill_gem_level_+'] && w('trap_skill_gem_level_+') > w('attack_skill_gem_level_+') && game.base(s.base)?.tags.includes('trap')) {
    t['trap_skill_gem_level_+'] = (t['trap_skill_gem_level_+'] ?? 0) + t['attack_skill_gem_level_+'];
    delete t['attack_skill_gem_level_+'];
  }
  let extra = 0;
  const def = goal.kind === 'weights' ? localDefence(game, s, t, goal) : undefined;
  for (const [k, w] of Object.entries(goal.weights)) if (t[k] && !def?.priced.has(k)) extra += w * t[k];
  if (def) extra += def.pts;
  if (goal.addedAttack) extra += goal.addedAttack * addedAttackPct(game, s.ilvl, t);
  if (goal.kind === 'dps') {
    const d = weaponDps(game, s, t);
    if (!d) return extra;
    let total = d.total;
    // Expected hit multiplier with crit (PoE2 base Critical Damage Bonus +100%), over the base's own: 1.0 turned the
    // martial weapon crit suffix into "% increased Critical Hit Chance", worth more on a 15% dagger than a 5% mace.
    if (goal.crit) {
      const c0 = Math.min(100, game.base(s.base)?.props?.crit ?? 5) / 100;
      total *= (1 + (Math.min(100, d.crit) / 100) * (1 + (t['local_critical_strike_multiplier_+'] ?? 0) / 100)) / (1 + c0);
    }
    return total * (1 + extra / 100);
  }
  return extra;
}

const ELEMENTS = ['physical', 'fire', 'cold', 'lightning', 'chaos'];
/** Flat damage added to attacks (not local to a weapon), as "% more damage" against referenceHit(). */
export function addedAttackPct(game: Game, ilvl: number, t: Record<string, number>): number {
  let avg = 0;
  for (const e of ELEMENTS) avg += ((t[`attack_minimum_added_${e}_damage`] ?? 0) + (t[`attack_maximum_added_${e}_damage`] ?? 0)) / 2;
  return avg ? (100 * avg) / referenceHit(game, ilvl) : 0;
}

const refHits = new WeakMap<Game, Map<number, number>>();
/** Average attack hit of a typical weapon at an item level: the median, over weapon classes, of the best base's average
 *  physical damage that drops by then, doubled for the weapon's own damage mods. ~29 at ilvl 10, ~190 at 82, so the same
 *  "Adds 2 to 5 Physical Damage to Attacks" is worth a lot more on a level 10 ring than on an endgame one. */
export function referenceHit(game: Game, ilvl: number): number {
  let c = refHits.get(game);
  if (!c) refHits.set(game, c = new Map());
  const lvl = Math.max(1, Math.min(100, Math.round(ilvl)));
  let r = c.get(lvl);
  if (r === undefined) {
    const best = new Map<string, number>();
    for (const b of game.data.bases) {
      const p = b.props;
      if (!p?.physMax || b.dropLevel > lvl || specialBase(b)) continue;
      best.set(b.itemClass, Math.max(best.get(b.itemClass) ?? 0, (p.physMin! + p.physMax) / 2));
    }
    const v = [...best.values()].sort((a, b) => a - b);
    c.set(lvl, r = Math.max(5, 2 * (v[Math.floor(v.length / 2)] ?? 50)));
  }
  return r;
}

const DEF = [
  // [base prop, flat stat (its weight prices a point of defence), local % stats that apply to it]
  ['armour', 'local_base_physical_damage_reduction_rating', ['local_physical_damage_reduction_rating_+%', 'local_armour_and_evasion_+%', 'local_armour_and_energy_shield_+%']],
  ['evasion', 'local_base_evasion_rating', ['local_evasion_rating_+%', 'local_armour_and_evasion_+%', 'local_evasion_and_energy_shield_+%']],
  ['es', 'local_energy_shield', ['local_energy_shield_+%', 'local_armour_and_energy_shield_+%', 'local_evasion_and_energy_shield_+%']],
] as const;

const ALL_DEF = 'local_armour_and_evasion_and_energy_shield_+%';
const NONE = new Set<string>();

/** Armour, evasion and energy shield the mods and quality add to the piece, priced at the goal's weight for a flat
 *  point of each. "% increased Evasion" is worth the evasion it adds: +75% on a 30 evasion vest is 22 evasion, less
 *  than a life roll, and nothing on a base without evasion. Quality is "1% more local Armour/Evasion/Energy Shield"
 *  (poe2wiki Quality). The flat and % stats priced here are skipped by the plain weighted sum. */
function localDefence(game: Game, s: ItemState, t: Record<string, number>, goal: Goal): { pts: number; priced: Set<string> } {
  const p = game.base(s.base)?.props;
  if (!p || p.physMax) return { pts: 0, priced: NONE };
  let pts = 0;
  const priced = new Set<string>();
  for (const [prop, flat, pct] of DEF) {
    const w = goal.weights[flat];
    if (!w) continue;
    priced.add(flat); pct.forEach((k) => priced.add(k)); priced.add(ALL_DEF);
    const base = p[prop] ?? 0;
    if (!base && !t[flat]) continue;
    const inc = [...pct, ALL_DEF].reduce((a, k) => a + (t[k] ?? 0), 0);
    pts += w * ((base + (t[flat] ?? 0)) * (1 + inc / 100) * (1 + (s.quality ?? 0) / 100) - base);
  }
  return { pts, priced };
}

/** Score contribution of one mod on this item (for "why" explanations). */
export function modScore(game: Game, s: ItemState, modId: string, goal: Goal): number {
  const without = { ...s, mods: s.mods.filter((m) => m.id !== modId) };
  const withMod = s.mods.some((m) => m.id === modId) ? s : { ...s, mods: [...s.mods, { id: modId, side: game.mod(modId).side as 'prefix' }] };
  return score(game, withMod, goal) - score(game, without, goal);
}
