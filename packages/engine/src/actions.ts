// Crafting actions and their exact outcome distributions (PoE2 1.0 rules, see research/01 and docs/1.0-update.md).
import type { Side, ModDef } from './data-types.ts';
import { Game } from './game.ts';
import { eligible, spawnable, totalWeight, type PoolOptions } from './pool.ts';
import { type ItemState, type ItemMod, type Bone, type Mark, type MarkTier, clone, count, caps, openSlots, stateKey, VEILED, isJewelPool, isFlaskPool, isArmourPool, hasPendingMarks } from './state.ts';

export type Strength = 'normal' | 'greater' | 'perfect';

export type OmenId =
  | 'sinistral-exaltation' | 'dextral-exaltation' | 'greater-exaltation' | 'homogenising-exaltation' | 'catalysing-exaltation'
  | 'sinistral-coronation' | 'dextral-coronation' | 'homogenising-coronation'
  | 'whittling' | 'sinistral-erasure' | 'dextral-erasure'
  | 'sinistral-annulment' | 'dextral-annulment' | 'greater-annulment' | 'light'
  | 'sinistral-crystallisation' | 'dextral-crystallisation'
  | 'sinistral-necromancy' | 'dextral-necromancy' | 'sovereign' | 'liege' | 'blackblooded' | 'abyssal-echoes'
  | 'sinistral-alchemy' | 'dextral-alchemy';

export const OMEN_NAMES: Record<OmenId, string> = {
  'sinistral-exaltation': 'Omen of Sinistral Exaltation', 'dextral-exaltation': 'Omen of Dextral Exaltation',
  'greater-exaltation': 'Omen of Greater Exaltation', 'homogenising-exaltation': 'Omen of Homogenising Exaltation',
  'catalysing-exaltation': 'Omen of Catalysing Exaltation', 'sinistral-coronation': 'Omen of Sinistral Coronation',
  'dextral-coronation': 'Omen of Dextral Coronation', 'homogenising-coronation': 'Omen of Homogenising Coronation',
  whittling: 'Omen of Whittling', 'sinistral-erasure': 'Omen of Sinistral Erasure', 'dextral-erasure': 'Omen of Dextral Erasure',
  'sinistral-annulment': 'Omen of Sinistral Annulment', 'dextral-annulment': 'Omen of Dextral Annulment',
  'greater-annulment': 'Omen of Greater Annulment', light: 'Omen of Light',
  'sinistral-crystallisation': 'Omen of Sinistral Crystallisation', 'dextral-crystallisation': 'Omen of Dextral Crystallisation',
  'sinistral-necromancy': 'Omen of Sinistral Necromancy', 'dextral-necromancy': 'Omen of Dextral Necromancy',
  sovereign: 'Omen of the Sovereign', liege: 'Omen of the Liege', blackblooded: 'Omen of the Blackblooded',
  'abyssal-echoes': 'Omen of Abyssal Echoes', 'sinistral-alchemy': 'Omen of Sinistral Alchemy', 'dextral-alchemy': 'Omen of Dextral Alchemy',
};

/** Omens that no longer drop (0.3-0.5): only offered when legacy omens are allowed. */
export const LEGACY_OMENS = new Set<OmenId>([
  'homogenising-exaltation', 'sinistral-coronation', 'dextral-coronation', 'homogenising-coronation',
  'greater-annulment', 'sinistral-alchemy', 'dextral-alchemy',
]);

export type Action =
  | { kind: 'transmute' | 'augment' | 'regal' | 'exalt' | 'chaos'; strength: Strength; omens: OmenId[] }
  | { kind: 'alchemy'; omens: OmenId[] }
  | { kind: 'annul'; omens: OmenId[] }
  | { kind: 'essence'; essence: string; omens: OmenId[] }
  | { kind: 'desecrate'; bone: Bone; omens: OmenId[] }
  | { kind: 'reveal'; omens: OmenId[] }
  | { kind: 'fracture'; omens: OmenId[] }
  | { kind: 'flux'; element: FluxElement; omens: OmenId[] }
  /** Puts these marks on the item, then reforges it at the Reforging Bench (marks already on the item included). */
  | { kind: 'reforge'; marks: MarkPlan[]; omens: OmenId[] };

/** One mark to apply: which modifier (index in the item's mods) it replaces, with which material. `what` names the
 *  modifier for the label ("Hale"). */
export interface MarkPlan { index: number; tier: MarkTier; vial?: string; what?: string }

// ---- 1.0 Reforging (Conquerors of Wraeclast) ----
// RePoE 1.0.0.4 base items: "Applies a [Forgemark|Perfect Forgemark] in place of a modifier of your choice on a Weapon or
// Quiver" (Sovereign Iron); "Applies a [Bloodmark] in place of a suffix modifier of your choice on an Armour Item"
// (Bloodvial of Eldra, "left click an armour or belt"). Game keywords: "Forgemarks are unfinished modifiers which can be
// revealed by Reforging the item in the Reforging Bench", into Fractured Modifiers; "Items can hold any number of
// Forgemarks, but not if they already have a Fractured Modifier"; "Greater / Perfect Forgemarks transform into Fractured
// Modifiers with a Minimum Modifier Level of 35 / 50". The mark placeholders are ReforgedPrefix / ReforgedSuffix mods,
// so a mark keeps the side of the modifier it replaced. Rare items only (poe2db: "on Rare Armour or Belts").
// A Bloodmark (one per item, suffixes only) becomes a Bloodforged "of Blood" suffix of its vial (RePoE domain
// "conquerors", level 65, all weight 1). Desecrated modifiers cannot be fractured, so they cannot be marked.

export type ForgeClass = 'weapon' | 'armour' | 'jewellery' | 'jewel';
export const FORGE_MATERIALS: Record<ForgeClass, Partial<Record<Strength, string>>> = {
  weapon: { normal: 'Crimson Iron', greater: 'Sanguine Iron', perfect: 'Sovereign Iron' },
  armour: { normal: 'Scarlet Hide', greater: 'Incurable Hide', perfect: 'Undying Hide' },
  jewellery: { normal: 'Vermilion Gold', greater: 'Auric Gold', perfect: 'Eternal Gold' },
  jewel: { normal: 'Raw Bloodstone' },
};
export const FORGE_FLOORS: Record<Strength, number> = { normal: 0, greater: 35, perfect: 50 };
/** Bloodvials and the classes they go on (base item descriptions and directions). */
export const BLOODVIALS: Record<string, ForgeClass[]> = {
  'Bloodvial of Komaki': ['weapon'], 'Bloodvial of Eldra': ['armour'], 'Bloodvial of Rithva': ['jewellery'], 'Bloodvial of Sevira': ['jewellery', 'armour'],
};
const BLOODVIAL_POOLS: Record<string, RegExp> = {
  'Bloodvial of Rithva': /^(Rings|Amulets)$/, 'Bloodvial of Sevira': /^(Amulets|Belts)$/,
};

/** Which Forgemark materials an item class takes: Iron for weapons and quivers, Hide for armour and belts, Gold for
 *  amulets and rings, Raw Bloodstone for jewels; flasks and charms take none. */
export function forgeClass(pool: string): ForgeClass | null {
  if (isFlaskPool(pool)) return null;
  if (isJewelPool(pool)) return 'jewel';
  if (/^(Rings|Amulets)$/.test(pool)) return 'jewellery';
  if (pool === 'Belts' || isArmourPool(pool)) return 'armour';
  return 'weapon';
}
export function forgeMaterial(pool: string, tier: Strength): string | undefined {
  const c = forgeClass(pool);
  return c ? FORGE_MATERIALS[c][tier] : undefined;
}
/** Bloodvials that can mark this class. */
export function bloodvialsFor(pool: string): string[] {
  const c = forgeClass(pool);
  return Object.entries(BLOODVIALS).filter(([v, cs]) => c && cs.includes(c) && (!BLOODVIAL_POOLS[v] || BLOODVIAL_POOLS[v].test(pool))).map(([v]) => v);
}
const MARK_NAMES: Record<MarkTier, string> = { normal: 'Forgemark', greater: 'Greater Forgemark', perfect: 'Perfect Forgemark', blood: 'Bloodmark' };

/** Elemental Fluxes. Void Flux (to Chaos Resistance) is not modelled: chaos resistance tiers do not line up with the
 *  elemental ones, and "equivalent" is not defined for it. */
export type FluxElement = 'fire' | 'cold' | 'lightning';
export const FLUX_NAMES: Record<FluxElement, string> = { fire: 'Blazing Flux', cold: 'Chilling Flux', lightning: 'Crackling Flux' };
const RES_TYPE: Record<FluxElement, string> = { fire: 'FireResistance', cold: 'ColdResistance', lightning: 'LightningResistance' };

export const FLOORS: Record<string, Record<Strength, number>> = {
  transmute: { normal: 0, greater: 44, perfect: 70 },
  augment: { normal: 0, greater: 44, perfect: 70 },
  regal: { normal: 0, greater: 35, perfect: 50 },
  exalt: { normal: 0, greater: 35, perfect: 50 },
  chaos: { normal: 0, greater: 35, perfect: 50 },
};

export const CURRENCY_NAMES: Record<string, [string, string, string]> = {
  transmute: ['Orb of Transmutation', 'Greater Orb of Transmutation', 'Perfect Orb of Transmutation'],
  augment: ['Orb of Augmentation', 'Greater Orb of Augmentation', 'Perfect Orb of Augmentation'],
  regal: ['Regal Orb', 'Greater Regal Orb', 'Perfect Regal Orb'],
  exalt: ['Exalted Orb', 'Greater Exalted Orb', 'Perfect Exalted Orb'],
  chaos: ['Chaos Orb', 'Greater Chaos Orb', 'Perfect Chaos Orb'],
};
/** Bones that exist per class. 1.0 (poe2db Stackable_Currency): Cranium only comes as Preserved Cranium; Gnawed and
 *  Ancient exist for Jawbone, Rib and Collarbone; Altered only for Collarbone. */
export const BONE_QUALITIES: Record<string, Bone[]> = {
  Jawbone: ['gnawed', 'preserved', 'ancient'], Rib: ['gnawed', 'preserved', 'ancient'],
  Collarbone: ['gnawed', 'preserved', 'ancient', 'altered'], Cranium: ['preserved'],
};
export const BONE_CLASS = (pool: string): string | null => {
  if (/^(Rings|Amulets|Belts)$/.test(pool)) return 'Collarbone';
  if (isJewelPool(pool)) return 'Cranium';
  if (isArmourPool(pool)) return 'Rib';
  if (/^(Charms|Life_Flasks|Mana_Flasks)$/.test(pool)) return null;
  return 'Jawbone';
};
/** The bones an item can be desecrated with: those that exist for its class, Gnawed only up to item level 64. */
export function bonesFor(s: Pick<ItemState, 'pool' | 'ilvl'>): Bone[] {
  const cls = BONE_CLASS(s.pool);
  return cls ? BONE_QUALITIES[cls].filter((b) => b !== 'gnawed' || s.ilvl <= 64) : [];
}

/** Items consumed by an action (names as traded), for pricing. */
export function actionItems(a: Action, s: ItemState): string[] {
  const out: string[] = [];
  const idx = (st: Strength) => (st === 'normal' ? 0 : st === 'greater' ? 1 : 2);
  switch (a.kind) {
    case 'transmute': case 'augment': case 'regal': case 'exalt': case 'chaos':
      out.push(CURRENCY_NAMES[a.kind][idx(a.strength)]); break;
    case 'alchemy': out.push('Orb of Alchemy'); break;
    case 'annul': out.push('Orb of Annulment'); break;
    case 'essence': out.push(a.essence); break;
    case 'fracture': out.push('Fracturing Orb'); break;
    case 'flux': out.push(FLUX_NAMES[a.element]); break;
    case 'desecrate': {
      const cls = BONE_CLASS(s.pool);
      out.push(a.bone === 'altered' ? 'Altered Collarbone' : `${cap(a.bone)} ${cls ?? 'Jawbone'}`); break;
    }
    case 'reveal': break;
    case 'reforge':
      for (const m of a.marks) {
        const n = m.tier === 'blood' ? m.vial : forgeMaterial(s.pool, m.tier);
        if (n) out.push(n);
      }
      break;
  }
  for (const o of a.omens) out.push(OMEN_NAMES[o]);
  return out;
}

export function describeAction(a: Action, s?: ItemState): string {
  const om = a.omens.length ? ` + ${a.omens.map((o) => OMEN_NAMES[o].replace('Omen of ', '').replace(/^the /, '')).join(' + ')}` : '';
  switch (a.kind) {
    case 'transmute': case 'augment': case 'regal': case 'exalt': case 'chaos':
      return `${CURRENCY_NAMES[a.kind][a.strength === 'normal' ? 0 : a.strength === 'greater' ? 1 : 2]}${om}`;
    case 'alchemy': return `Orb of Alchemy${om}`;
    case 'annul': return `Orb of Annulment${om}`;
    case 'essence': return `${a.essence}${om}`;
    case 'fracture': return 'Fracturing Orb';
    case 'flux': return FLUX_NAMES[a.element];
    case 'desecrate': return `${s ? actionItems(a, s)[0] : `${a.bone} bone`}${om}`;
    case 'reveal': return `Reveal at the Well of Souls${om}`;
    case 'reforge': {
      if (!a.marks.length) return 'Reforge at the Reforging Bench';
      const parts = a.marks.map((m) => {
        const mat = m.tier === 'blood' ? m.vial : s ? forgeMaterial(s.pool, m.tier) : MARK_NAMES[m.tier];
        const mod = s?.mods[m.index];
        const on = m.what ? `"${m.what}"` : mod ? `the ${mod.side}` : 'a modifier';
        return `${mat} on ${on}`;
      });
      return `${parts.join(' + ')}, then reforge`;
    }
  }
}

const cap = (x: string) => x[0].toUpperCase() + x.slice(1);

export interface Outcome { state: ItemState; p: number; note?: string }
export interface ApplyResult {
  legal: boolean;
  reason?: string;
  outcomes: Outcome[];
  /** Reveal is a choice: each entry is a set of options the player picks from. */
  offers?: { options: ItemState[]; p: number }[];
  sampled?: boolean;
  approx?: string[];
}

const illegal = (reason: string): ApplyResult => ({ legal: false, reason, outcomes: [] });

function merge(outs: Outcome[]): Outcome[] {
  const m = new Map<string, Outcome>();
  for (const o of outs) {
    const k = stateKey(o.state);
    const e = m.get(k);
    if (e) e.p += o.p; else m.set(k, { ...o });
  }
  return [...m.values()];
}

function withMod(s: ItemState, mod: ModDef, extra: Partial<ItemMod> = {}): ItemState {
  const n = clone(s);
  n.mods.push({ id: mod.id, side: mod.side as Side, ...extra });
  return n;
}

/** One random add from the pool; returns [] if nothing can roll.
 *  With `group`, candidates with the same group key are merged into one outcome (the heaviest one represents it). */
export function addOne(game: Game, s: ItemState, o: PoolOptions, p = 1, group?: (m: ModDef) => string): Outcome[] {
  const c = eligible(game, s, o);
  const W = totalWeight(c);
  if (!W) return [];
  if (!group) return c.map((x) => ({ state: withMod(s, x.mod), p: (p * x.w) / W }));
  const g = new Map<string, { mod: ModDef; w: number; top: number }>();
  for (const x of c) {
    const k = group(x.mod);
    const e = g.get(k);
    if (!e) g.set(k, { mod: x.mod, w: x.w, top: x.w });
    else { e.w += x.w; if (x.w > e.top) { e.top = x.w; e.mod = x.mod; } }
  }
  return [...g.values()].map((e) => ({ state: withMod(s, e.mod), p: (p * e.w) / W }));
}

function removable(s: ItemState, filter: (m: ItemMod) => boolean = () => true): number[] {
  return s.mods.map((m, i) => (!m.fractured && filter(m) ? i : -1)).filter((i) => i >= 0);
}
function without(s: ItemState, i: number): ItemState {
  const n = clone(s);
  n.mods.splice(i, 1);
  return n;
}
function modLevel(game: Game, m: ItemMod) { return m.id === VEILED ? Infinity : game.mod(m.id).level; }

const sideOmen = (omens: OmenId[], left: OmenId, right: OmenId): Side[] | undefined =>
  omens.includes(left) ? ['prefix'] : omens.includes(right) ? ['suffix'] : undefined;

export interface ApplyOptions {
  /** Number of samples for actions without an exact enumeration (alchemy, reveal). */
  samples?: number;
  rng?: () => number;
  /** Merge add outcomes by this key (the planner groups by what a modifier means for the target). */
  group?: (m: ModDef) => string;
}

export function apply(game: Game, s: ItemState, a: Action, opt: ApplyOptions = {}): ApplyResult {
  if (s.corrupted) return illegal('Corrupted items cannot be modified.');
  if (s.sanctified) return illegal('Sanctified items cannot be modified.');
  if (s.unique) return illegal('Unique items cannot be crafted with currency.');
  if (isFlaskPool(s.pool) && (a.kind === 'regal' || a.kind === 'alchemy' || a.kind === 'essence')) return illegal('Flasks and charms cannot be Rare.');
  if (a.kind === 'reforge') return applyReforge(game, s, a, opt);
  // Marks wait for the bench: Omenry plans the reforge first (the expert order: settle the locked mods, then craft).
  if (hasPendingMarks(s)) return illegal('Reforge the marked modifiers at the Reforging Bench first.');
  const open = openSlots(s);
  switch (a.kind) {
    case 'transmute': {
      if (s.rarity !== 'normal') return illegal('Needs a Normal item.');
      const m = { ...clone(s), rarity: 'magic' as const };
      const outs = addOne(game, m, { floor: FLOORS.transmute[a.strength] }, 1, opt.group);
      return outs.length ? { legal: true, outcomes: merge(outs) } : illegal('No modifier can roll.');
    }
    case 'augment': {
      if (s.rarity !== 'magic') return illegal('Needs a Magic item.');
      if (open.prefix + open.suffix <= 0) return illegal('No free affix slot.');
      const outs = addOne(game, s, { floor: FLOORS.augment[a.strength] }, 1, opt.group);
      return outs.length ? { legal: true, outcomes: merge(outs) } : illegal('No modifier can roll.');
    }
    case 'regal': {
      if (s.rarity !== 'magic') return illegal('Needs a Magic item.');
      const r = { ...clone(s), rarity: 'rare' as const };
      const outs = addOne(game, r, {
        floor: FLOORS.regal[a.strength],
        sides: sideOmen(a.omens, 'sinistral-coronation', 'dextral-coronation'),
        homogenise: a.omens.includes('homogenising-coronation'),
      }, 1, opt.group);
      return outs.length ? { legal: true, outcomes: merge(outs) } : illegal('No modifier can roll.');
    }
    case 'exalt': {
      if (s.rarity !== 'rare') return illegal('Needs a Rare item.');
      const sides = sideOmen(a.omens, 'sinistral-exaltation', 'dextral-exaltation');
      const free = (sides ?? ['prefix', 'suffix']).reduce((n, x) => n + Math.max(0, open[x]), 0);
      const two = a.omens.includes('greater-exaltation');
      if (free < (two ? 2 : 1)) return illegal(two ? 'Needs two free slots on the allowed side(s).' : 'No free slot on the allowed side(s).');
      const po: PoolOptions = {
        floor: FLOORS.exalt[a.strength], sides,
        homogenise: a.omens.includes('homogenising-exaltation'),
        catalystTags: a.omens.includes('catalysing-exaltation') ? s.catalyst : undefined,
        catalystQuality: s.quality,
      };
      // "Exalted Orb will consume all Catalyst Quality" (Omen of Catalysing Exaltation): the item keeps no quality.
      const from = a.omens.includes('catalysing-exaltation') ? { ...clone(s), quality: undefined, catalyst: undefined } : s;
      let outs = addOne(game, from, po, 1, opt.group);
      if (two) outs = outs.flatMap((o) => addOne(game, o.state, { ...po, catalystTags: undefined }, o.p, opt.group));
      return outs.length ? { legal: true, outcomes: merge(outs) } : illegal('No modifier can roll.');
    }
    case 'chaos': {
      if (s.rarity !== 'rare') return illegal('Needs a Rare item.');
      const sides = sideOmen(a.omens, 'sinistral-erasure', 'dextral-erasure');
      let idx = removable(s, (m) => !sides || sides.includes(m.side));
      if (a.omens.includes('whittling')) {
        const lv = Math.min(...idx.map((i) => modLevel(game, s.mods[i])));
        idx = idx.filter((i) => modLevel(game, s.mods[i]) === lv);
      }
      if (!idx.length) return illegal('No modifier can be removed.');
      const outs: Outcome[] = [];
      for (const i of idx) {
        const r = without(s, i);
        const adds = addOne(game, r, { floor: FLOORS.chaos[a.strength] }, 1 / idx.length, opt.group);
        if (adds.length) outs.push(...adds); else outs.push({ state: r, p: 1 / idx.length });
      }
      return { legal: true, outcomes: merge(outs) };
    }
    case 'annul': {
      if (s.rarity === 'normal' || !s.mods.length) return illegal('Nothing to remove.');
      const sides = sideOmen(a.omens, 'sinistral-annulment', 'dextral-annulment');
      const idx = removable(s, (m) => (!sides || sides.includes(m.side)) && (!a.omens.includes('light') || !!m.desecrated));
      if (!idx.length) return illegal('No modifier can be removed.');
      let outs = idx.map((i) => ({ state: without(s, i), p: 1 / idx.length }));
      if (a.omens.includes('greater-annulment')) {
        outs = outs.flatMap((o) => {
          const j = removable(o.state, (m) => !sides || sides.includes(m.side));
          return j.length ? j.map((k) => ({ state: without(o.state, k), p: o.p / j.length })) : [o];
        });
      }
      return { legal: true, outcomes: merge(outs) };
    }
    case 'essence': return applyEssence(game, s, a);
    case 'desecrate': return applyDesecrate(game, s, a);
    case 'reveal': return applyReveal(game, s, a, opt);
    case 'fracture': {
      if (s.rarity !== 'rare') return illegal('Needs a Rare item.');
      if (s.mods.some((m) => m.fractured)) return illegal('Already fractured.');
      // 1.0: "at least 4 Fracturable Modifiers" (was 4 modifiers); desecrated modifiers cannot be fractured.
      const idx = s.mods.map((m, i) => (m.desecrated || m.unrevealed ? -1 : i)).filter((i) => i >= 0);
      if (idx.length < 4) return illegal('Needs at least 4 modifiers that can be fractured (desecrated ones cannot).');
      return {
        legal: true,
        outcomes: merge(idx.map((i) => { const n = clone(s); n.mods[i].fractured = true; return { state: n, p: 1 / idx.length }; })),
        approx: ['Fracture target assumed uniform among non-desecrated modifiers.'],
      };
    }
    case 'alchemy': {
      if (s.rarity === 'rare') return illegal('Needs a Normal or Magic item.');
      return sampleAlchemy(game, s, a, opt);
    }
    case 'flux': return applyFlux(game, s, a);
  }
}

/** 1.0: "Chilling, Blazing, Crackling and Void Fluxes now transform a single random modifier to their corresponding
 *  type, and can no longer create multiple modifiers of the same type." poe2db: Blazing Flux "Transforms a random Cold
 *  or Lightning Resistance modifier on an item to an equivalent Fire Resistance modifier". Fractured modifiers are not
 *  transformed (0.5.1 hotfix 8). The equivalent modifier is the one with the same value range (elemental resistance
 *  ladders share their ranges tier for tier); failing that, the same rank in the ladder. */
function applyFlux(game: Game, s: ItemState, a: Extract<Action, { kind: 'flux' }>): ApplyResult {
  if (s.rarity === 'normal') return illegal('Needs a Magic or Rare item.');
  const target = RES_TYPE[a.element];
  const present = s.mods.filter((m) => m.id !== VEILED).map((m) => game.mod(m.id));
  if (present.some((m) => m.type === target)) return illegal(`The item already has a ${cap(a.element)} Resistance modifier.`);
  const sources = Object.values(RES_TYPE).filter((t) => t !== target);
  const idx = s.mods.map((m, i) => (!m.fractured && m.id !== VEILED && sources.includes(game.mod(m.id).type) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return illegal('No resistance modifier this Flux can transform.');
  const outs: Outcome[] = [];
  for (const i of idx) {
    const to = fluxTarget(game, s.pool, game.mod(s.mods[i].id), target);
    if (!to) return illegal('No equivalent modifier in the game data.');
    const n = clone(s);
    n.mods[i] = { ...n.mods[i], id: to.id, side: to.side as Side };
    delete n.mods[i].values; // the new modifier's roll is not known
    outs.push({ state: n, p: 1 / idx.length });
  }
  return { legal: true, outcomes: merge(outs) };
}

/** The Bloodforged mods a Bloodmark of this vial can become on this item: its class pool, item level 65+ (their level),
 *  the base's spawn tags, and families still free. */
export function bloodforgedCandidates(game: Game, s: ItemState, vial: string): ModDef[] {
  const tags = new Set(game.base(s.base)?.tags ?? []);
  const present = new Set<string>();
  for (const im of s.mods) {
    if (im.id === VEILED) continue;
    const m = game.mod(im.id);
    m.families.forEach((f) => present.add(f));
    m.addsTags.forEach((t) => tags.add(t));
  }
  return game.bloodforged(s.pool, vial).filter((m) => m.level <= s.ilvl && spawnable(m.spawn, tags) && !m.families.some((f) => present.has(f)));
}

/** Upgrading Forgemark: "raise the tier of the Forgemarked modifiers by 1 level" (the next better tier of its ladder). */
function upgradeOf(game: Game, pool: string, id: string): ModDef | undefined {
  const ladder = game.ladder(pool, Game.ladderKey(game.mod(id)));
  const i = ladder.findIndex((m) => m.id === id);
  return i > 0 ? ladder[i - 1] : undefined;
}

const fractureLast = (o: Outcome): Outcome => { o.state.mods[o.state.mods.length - 1].fractured = true; return o; };

/** Marks the chosen modifiers, then reforges: every mark (new or already on the item) becomes a fractured modifier. */
function applyReforge(game: Game, s: ItemState, a: Extract<Action, { kind: 'reforge' }>, opt: ApplyOptions): ApplyResult {
  if (s.rarity !== 'rare') return illegal('Forgemarks and Bloodmarks go on Rare items.');
  const cls = forgeClass(s.pool);
  if (!cls) return illegal('Flasks and charms cannot be reforged.');
  if (a.marks.length && s.mods.some((m) => m.fractured)) return illegal('An item with a fractured modifier cannot be marked.');
  const picked = new Set<number>();
  const marks: Mark[] = (s.marks ?? []).map((m) => ({ ...m }));
  for (const m of a.marks) {
    const mod = s.mods[m.index];
    if (!mod || picked.has(m.index)) return illegal('Each mark replaces a different modifier.');
    picked.add(m.index);
    if (mod.desecrated || mod.unrevealed) return illegal('Desecrated modifiers cannot be marked: they cannot be fractured.');
    if (mod.upgrade) return illegal('This modifier already carries an Upgrading Forgemark.');
    if (m.tier === 'blood') {
      if (!m.vial || !bloodvialsFor(s.pool).includes(m.vial)) return illegal(`${m.vial ?? 'This Bloodvial'} does not go on this item class.`);
      if (mod.side !== 'suffix') return illegal('A Bloodmark replaces a suffix.');
      marks.push({ side: 'suffix', tier: 'blood', vial: m.vial });
    } else {
      if (!FORGE_MATERIALS[cls][m.tier]) return illegal(`No ${MARK_NAMES[m.tier]} material exists for this item class.`);
      marks.push({ side: mod.side, tier: m.tier });
    }
  }
  if (marks.filter((m) => m.tier === 'blood').length > 1) return illegal('An item can only have one Bloodmark.');
  if (!marks.length && !s.mods.some((m) => m.upgrade)) return illegal('Nothing is marked.');

  const start = clone(s);
  start.mods = s.mods.filter((_, i) => !picked.has(i)).map((m) => ({ ...m }));
  delete start.marks;
  for (const m of start.mods) {
    if (!m.upgrade) continue;
    const up = upgradeOf(game, s.pool, m.id);
    delete m.upgrade;
    if (up) { m.id = up.id; delete m.values; }
    m.fractured = true;
  }
  for (const m of a.marks) {
    if (m.tier === 'blood' && !bloodforgedCandidates(game, start, m.vial!).length)
      return illegal(s.ilvl < 65 ? 'Bloodforged modifiers need item level 65.' : `${m.vial} has no Bloodforged modifier for this item.`);
  }
  // Forgemarks first, the Bloodmark last; each new modifier excludes its family from the next ones.
  const order = [...marks.filter((m) => m.tier !== 'blood'), ...marks.filter((m) => m.tier === 'blood')];
  const step = (st: ItemState, mk: Mark, p: number, group?: (m: ModDef) => string): Outcome[] => {
    if (mk.tier === 'blood') {
      const c = bloodforgedCandidates(game, st, mk.vial!).map((mod) => ({ mod, w: 1, known: false }));
      return addFrom(st, c, p, group).map(fractureLast);
    }
    return addOne(game, st, { floor: FORGE_FLOORS[mk.tier], sides: [mk.side] }, p, group).map(fractureLast);
  };
  const approx = [
    'Reforging: a Forgemark rolls from the normal pool on the side of the modifier it replaced, usual weights (Greater / Perfect: minimum modifier level 35 / 50).',
    ...(marks.some((m) => m.tier === 'blood') ? ['Bloodforged modifiers: equally likely (the game data gives each weight 1).'] : []),
  ];
  // Exact unless several marks are enumerated mod by mod (a 3-mark reforge has a million leaves): sampled then.
  if (!opt.group && order.length > 2) {
    const rng = opt.rng ?? Math.random;
    const n = opt.samples ?? 2000;
    const res = new Map<string, Outcome>();
    for (let i = 0; i < n; i++) {
      let st = start;
      for (const mk of order) {
        const outs = step(st, mk, 1);
        if (!outs.length) continue;
        let r = rng();
        st = outs[outs.length - 1].state;
        for (const o of outs) { r -= o.p; if (r <= 0) { st = o.state; break; } }
      }
      const k = stateKey(st);
      const e = res.get(k);
      if (e) e.p += 1 / n; else res.set(k, { state: st, p: 1 / n });
    }
    return { legal: true, outcomes: [...res.values()], sampled: true, approx };
  }
  let outs: Outcome[] = [{ state: start, p: 1 }];
  for (const mk of order) {
    outs = merge(outs.flatMap((o) => {
      const adds = step(o.state, mk, o.p, opt.group);
      return adds.length ? adds : [o];
    }));
  }
  return { legal: true, outcomes: outs, approx };
}

/** One random add among given candidates (weights as given), grouped like addOne. */
function addFrom(s: ItemState, c: { mod: ModDef; w: number }[], p: number, group?: (m: ModDef) => string): Outcome[] {
  const W = c.reduce((x, y) => x + y.w, 0);
  if (!W) return [];
  if (!group) return c.map((x) => ({ state: withMod(s, x.mod), p: (p * x.w) / W }));
  const g = new Map<string, { mod: ModDef; w: number }>();
  for (const x of c) { const k = group(x.mod); const e = g.get(k); if (e) e.w += x.w; else g.set(k, { mod: x.mod, w: x.w }); }
  return [...g.values()].map((e) => ({ state: withMod(s, e.mod), p: (p * e.w) / W }));
}

function fluxTarget(game: Game, pool: string, from: ModDef, type: string): ModDef | undefined {
  const inPool = game.pool(pool).normal.map((e) => game.mod(e.mod)).filter((m) => m.type === type).sort((x, y) => x.level - y.level);
  const all = [...inPool, ...Object.values(game.data.mods).filter((m) => m.type === type && m.domain === from.domain && !inPool.includes(m))];
  const r = from.stats[0];
  const same = all.find((m) => m.stats.length === 1 && m.stats[0].min === r.min && m.stats[0].max === r.max);
  if (same) return same;
  const ladder = game.ladder(pool, Game.ladderKey(from)).sort((x, y) => x.level - y.level);
  const rank = ladder.findIndex((m) => m.id === from.id);
  return rank >= 0 && inPool.length ? inPool[Math.min(rank, inPool.length - 1)] : undefined;
}

function applyEssence(game: Game, s: ItemState, a: Extract<Action, { kind: 'essence' }>): ApplyResult {
  const pool = game.pool(s.pool);
  const entries = pool.essences.filter((e) => e.essence === a.essence);
  if (!entries.length) return illegal(`${a.essence} cannot be used on this item class.`);
  const present = new Set(s.mods.filter((m) => m.id !== VEILED).flatMap((m) => game.mod(m.id).families));
  // Essences with several possible modifiers (Infinite, Enhancement...) pick one uniformly among those that fit.
  const fits = essenceMods(game, s, a.essence).filter((m) => !m.families.some((f) => present.has(f)));
  if (!fits.length) return illegal('The item already has a modifier of this type.');
  const perfect = entries[0].perfect;
  const outs: Outcome[] = [];
  const reasons: string[] = [];
  for (const mod of fits) {
    const r = essenceOne(game, s, mod, perfect, a.omens, a.essence);
    if (typeof r === 'string') { reasons.push(r); continue; }
    for (const o of r) outs.push({ ...o, p: o.p / fits.length });
  }
  if (!outs.length) return illegal(reasons[0] ?? 'Cannot apply.');
  const tot = outs.reduce((x, o) => x + o.p, 0);
  return {
    legal: true, outcomes: merge(outs.map((o) => ({ ...o, p: o.p / tot }))),
    approx: fits.length > 1 ? ['Essence modifier assumed uniform among its possible modifiers.'] : undefined,
  };
}

/** The modifiers an essence can add to this base. An essence listing several (Enhancement: armour, evasion, energy
 *  shield and the hybrids) gives the one made for the base: evasion boots get "% increased Evasion Rating", never
 *  "% increased Armour". The base's spawn tags tell which; essence-only mods without such tags are all kept. */
export function essenceMods(game: Game, s: ItemState, essence: string): ModDef[] {
  const all = game.pool(s.pool).essences.filter((e) => e.essence === essence).map((e) => game.mod(e.mod));
  if (all.length < 2) return all;
  const tags = new Set(game.base(s.base)?.tags ?? []);
  const own = all.filter((m) => spawnable(m.spawn, tags));
  return own.length ? own : all;
}

function essenceOne(game: Game, s: ItemState, mod: ModDef, perfect: boolean, omens: OmenId[], essence: string): Outcome[] | string {
  const side = mod.side as Side;
  if (!perfect) {
    if (s.rarity !== 'magic') return 'Needs a Magic item (it becomes Rare).';
    const r = { ...clone(s), rarity: 'rare' as const };
    if (openSlots(r)[side] <= 0) return 'No free slot for the essence modifier.';
    return [{ state: withMod(r, mod, essenceMark(essence)), p: 1 }];
  }
  if (s.rarity !== 'rare') return 'Needs a Rare item.';
  if (s.mods.some((m) => m.crafted)) return 'The item already has a crafted modifier (limit 1).';
  const omenSides = sideOmen(omens, 'sinistral-crystallisation', 'dextral-crystallisation');
  const full = openSlots(s)[side] <= 0;
  const idx = removable(s, (m) => (!omenSides || omenSides.includes(m.side)) && (!full || m.side === side));
  if (!idx.length) return full && omenSides && !omenSides.includes(side)
    ? 'The essence side is full and the omen removes the other side.' : 'No modifier can be removed.';
  return idx.map((i) => ({ state: withMod(without(s, i), mod, essenceMark(essence)), p: 1 / idx.length }));
}

/** 1.0: "Essence of the Breach now applies +20% to Maximum Quality as a Fractured Modifier" (crafted and fractured:
 *  no currency removes it, and a fractured item takes no Fracturing Orb). */
export const FRACTURED_ESSENCES = new Set(['Essence of the Breach']);
const essenceMark = (essence: string): Partial<ItemMod> => (FRACTURED_ESSENCES.has(essence) ? { crafted: true, fractured: true } : { crafted: true });

function applyDesecrate(game: Game, s: ItemState, a: Extract<Action, { kind: 'desecrate' }>): ApplyResult {
  if (s.rarity !== 'rare') return illegal('Needs a Rare item.');
  if (s.mods.some((m) => m.desecrated || m.unrevealed)) return illegal('Items with a desecrated modifier cannot be desecrated again.');
  const boneClass = BONE_CLASS(s.pool);
  if (!boneClass) return illegal('This item class cannot be desecrated.');
  if (!BONE_QUALITIES[boneClass].includes(a.bone)) return illegal(`There is no ${cap(a.bone)} ${boneClass}.`);
  if (a.bone === 'gnawed' && s.ilvl > 64) return illegal('Gnawed bones: maximum item level 64.');
  const lich = a.omens.includes('sovereign') ? 'ulaman' : a.omens.includes('liege') ? 'amanamu' : a.omens.includes('blackblooded') ? 'kurgal' : undefined;
  if (lich && (isJewelPool(s.pool) || isArmourPool(s.pool)))
    return illegal('Lich omens only work on weapons and jewellery.');
  const veil = (side: Side): ItemMod => ({ id: VEILED, side, desecrated: true, unrevealed: true, veil: { bone: a.bone, ...(lich ? { lich } : {}) } });
  const omen = sideOmen(a.omens, 'sinistral-necromancy', 'dextral-necromancy');
  const open = openSlots(s);
  const outs: Outcome[] = [];
  const sides: Side[] = omen ?? ['prefix', 'suffix'];
  const openSides = sides.filter((x) => open[x] > 0);
  if (openSides.length) {
    for (const side of openSides) {
      const n = clone(s); n.mods.push(veil(side));
      outs.push({ state: n, p: 1 / openSides.length });
    }
    return { legal: true, outcomes: outs, approx: openSides.length > 1 ? ['Side of the desecrated modifier assumed 50/50.'] : undefined };
  }
  // Full on the allowed side(s): remove a random modifier there, the desecrated one takes its slot.
  const idx = removable(s, (m) => sides.includes(m.side));
  if (!idx.length) return illegal('No modifier can be removed.');
  for (const i of idx) {
    const n = without(s, i); n.mods.push(veil(s.mods[i].side));
    outs.push({ state: n, p: 1 / idx.length });
  }
  return { legal: true, outcomes: merge(outs) };
}

/** The Abyssal lich a desecrated modifier belongs to. RePoE 1.0 lacks the lich tag on the desecrated modifiers added in
 *  1.0 (daggers, traps, swords: e.g. AbyssModTrapUlamanSuffixTrapLimit has no ulaman_mod tag), so the mod id names it. */
export function lichOf(m: ModDef): ModDef['lich'] {
  if (m.lich) return m.lich;
  if (m.domain !== 'desecrated') return undefined;
  const x = /^AbyssMod\w*?(Ulaman|Amanamu|Kurgal)/.exec(m.id);
  return x ? (x[1].toLowerCase() as ModDef['lich']) : undefined;
}

/** CoE model of the Well of Souls offer: 1/2/3 desecrated options with 80/15/5%, the rest from the normal pool. */
const DESECRATED_COUNT = [0.8, 0.15, 0.05];

export function revealCandidates(game: Game, s: ItemState) {
  const vi = s.mods.findIndex((m) => m.unrevealed);
  if (vi < 0) return null;
  const v = s.mods[vi];
  const base = without(s, vi);
  const pool = game.pool(s.pool);
  const present = new Set(base.mods.filter((m) => m.id !== VEILED).flatMap((m) => game.mod(m.id).families));
  const exclusive = [...pool.desecrated, ...(v.veil?.bone === 'altered' ? pool.otherworldly : [])]
    .map((e) => game.mod(e.mod))
    .filter((m) => m.side === v.side && m.level <= Math.max(s.ilvl, 1) && !m.families.some((f) => present.has(f)));
  // Normal options: same side, floor 40 for Ancient bones.
  const forced: ItemState = { ...base, extraCaps: { prefix: 0, suffix: 0 } };
  const normal = eligible(game, { ...forced, rarity: 'rare' }, { sides: [v.side], floor: v.veil?.bone === 'ancient' ? 40 : 0 });
  return { base, side: v.side, veil: v.veil, exclusive, normal, index: vi };
}

function applyReveal(game: Game, s: ItemState, a: Extract<Action, { kind: 'reveal' }>, opt: ApplyOptions): ApplyResult {
  const rc = revealCandidates(game, s);
  if (!rc) return illegal('No unrevealed modifier.');
  const approx = ['Reveal offers follow the Craft of Exile model; desecrated modifier weights are unknown (uniform).'];
  const toState = (m: ModDef) => {
    const st = clone(rc.base);
    st.mods.splice(rc.index, 0, { id: m.id, side: rc.side, desecrated: true });
    return st;
  };
  if (opt.group) {
    // Exact enumeration at the level of outcome groups (what each option means for the target).
    const offers = enumerateOffers(rc, opt.group).map((o) => ({ options: o.picks.map(toState), p: o.p }));
    return { legal: true, outcomes: [], offers, approx };
  }
  const rng = opt.rng ?? Math.random;
  const n = opt.samples ?? 400;
  const offers = new Map<string, { options: ItemState[]; p: number }>();
  for (let i = 0; i < n; i++) {
    const states = sampleOffer(rc, rng).map(toState);
    const k = states.map(stateKey).sort().join('#');
    const e = offers.get(k);
    if (e) e.p += 1 / n; else offers.set(k, { options: states, p: 1 / n });
  }
  return { legal: true, outcomes: [], offers: [...offers.values()], sampled: true, approx };
}

type RC = NonNullable<ReturnType<typeof revealCandidates>>;

/** All offers, grouped: each step draws a group with its total weight among modifiers whose family is still free. */
export function enumerateOffers(rc: RC, group: (m: ModDef) => string): { picks: ModDef[]; p: number }[] {
  const des = rc.exclusive.map((m) => ({ mod: m, w: 1, g: group(m) }));
  const lich = rc.veil?.lich ? des.filter((x) => lichOf(x.mod) === rc.veil!.lich) : [];
  const norm = rc.normal.map((c) => ({ mod: c.mod, w: c.w, g: group(c.mod) }));
  const out: { picks: ModDef[]; p: number }[] = [];
  const counts = des.length ? DESECRATED_COUNT.map((p, i) => [i + 1, p] as const) : [[0, 1] as const];
  const draw = (pool: typeof des, used: Set<string>) => {
    const g = new Map<string, { w: number; rep: ModDef; top: number }>();
    let tot = 0;
    for (const x of pool) {
      if (x.mod.families.some((f) => used.has(f))) continue;
      tot += x.w;
      const e = g.get(x.g);
      if (!e) g.set(x.g, { w: x.w, rep: x.mod, top: x.w });
      else { e.w += x.w; if (x.w > e.top) { e.top = x.w; e.rep = x.mod; } }
    }
    return { tot, groups: [...g.values()] };
  };
  const rec = (step: number, nDes: number, picks: ModDef[], used: Set<string>, p: number) => {
    if (step === 3 || p < 1e-9) { out.push({ picks, p }); return; }
    let pool = step === 0 && lich.length ? lich : step < nDes ? des : norm;
    let d = draw(pool, used);
    if (!d.tot && pool !== norm) { pool = norm; d = draw(pool, used); }
    if (!d.tot) { out.push({ picks, p }); return; }
    for (const x of d.groups) {
      const u = new Set(used); x.rep.families.forEach((f) => u.add(f));
      rec(step + 1, nDes, [...picks, x.rep], u, (p * x.w) / d.tot);
    }
  };
  for (const [n, p] of counts) rec(0, lich.length ? Math.max(1, n) : n, [], new Set(), p);
  return out;
}

function sampleOffer(rc: NonNullable<ReturnType<typeof revealCandidates>>, rng: () => number): ModDef[] {
  const picks: ModDef[] = [];
  const used = new Set<string>();
  const free = (m: ModDef) => !m.families.some((f) => used.has(f));
  const take = (m: ModDef) => { picks.push(m); m.families.forEach((f) => used.add(f)); };
  let nDes = rng() < DESECRATED_COUNT[0] ? 1 : rng() < DESECRATED_COUNT[1] / (1 - DESECRATED_COUNT[0]) ? 2 : 3;
  if (!rc.exclusive.length) nDes = 0;
  const lich = rc.veil?.lich;
  if (lich) {
    const l = rc.exclusive.filter((m) => lichOf(m) === lich);
    if (l.length) { take(l[Math.floor(rng() * l.length)]); nDes = Math.max(0, nDes - 1); }
  }
  for (let i = 0; i < nDes; i++) {
    const c = rc.exclusive.filter(free);
    if (!c.length) break;
    take(c[Math.floor(rng() * c.length)]);
  }
  while (picks.length < 3) {
    const c = rc.normal.filter((x) => free(x.mod));
    const W = totalWeight(c);
    if (!W) break;
    let r = rng() * W;
    let chosen = c[c.length - 1].mod;
    for (const x of c) { r -= x.w; if (r <= 0) { chosen = x.mod; break; } }
    take(chosen);
  }
  return picks;
}

function sampleAlchemy(game: Game, s: ItemState, a: Extract<Action, { kind: 'alchemy' }>, opt: ApplyOptions): ApplyResult {
  const forced = sideOmen(a.omens, 'sinistral-alchemy', 'dextral-alchemy');
  const sidesFor = (st: ItemState) => (forced && count(st, forced[0]) < caps(st)[forced[0]] ? forced : undefined);
  if (opt.group) {
    // Exact at the level of outcome groups: 4 sequential draws, each over what is still eligible (a few hundred
    // leaves at most). A handful of random samples would misprice rare hits by several times.
    let outs: Outcome[] = [{ state: { ...clone(s), rarity: 'rare', mods: [] }, p: 1 }];
    for (let k = 0; k < 4; k++) {
      outs = merge(outs.flatMap((o) => {
        const adds = addOne(game, o.state, { sides: sidesFor(o.state) }, o.p, opt.group);
        return adds.length ? adds : [o];
      }));
    }
    return { legal: true, outcomes: outs };
  }
  const rng = opt.rng ?? Math.random;
  const n = opt.samples ?? 2000;
  const res = new Map<string, Outcome>();
  for (let i = 0; i < n; i++) {
    let st: ItemState = { ...clone(s), rarity: 'rare', mods: [] };
    for (let k = 0; k < 4; k++) {
      const sides = sidesFor(st);
      const c = eligible(game, st, { sides });
      const W = totalWeight(c);
      if (!W) break;
      let r = rng() * W;
      let chosen = c[c.length - 1].mod;
      for (const x of c) { r -= x.w; if (r <= 0) { chosen = x.mod; break; } }
      st = withMod(st, chosen);
    }
    const key = stateKey(st);
    const e = res.get(key);
    if (e) e.p += 1 / n; else res.set(key, { state: st, p: 1 / n });
  }
  return { legal: true, outcomes: [...res.values()], sampled: true };
}
