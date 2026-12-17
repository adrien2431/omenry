// Item state used by the engine, and conversion from a parsed clipboard item.
import type { Side } from './data-types.ts';
import { Game } from './game.ts';
import type { ParsedItem } from './parser.ts';
import { fixedStats, orderValues } from './fixed.ts';

export type Rarity = 'normal' | 'magic' | 'rare';

export const VEILED = '#veiled';

export interface ItemMod {
  id: string;              // mod id, or VEILED for an unrevealed desecrated mod
  side: Side;
  fractured?: boolean;
  desecrated?: boolean;
  unrevealed?: boolean;
  crafted?: boolean;       // essence / alloy / emotion mod (1 per item)
  values?: number[];
  /** For unrevealed mods: how it was desecrated (affects the reveal). */
  veil?: { bone: Bone; lich?: 'ulaman' | 'amanamu' | 'kurgal' };
  /** Upgrading Forgemark (Crimson Copper, Leather, Silver): the Reforging Bench raises this mod one tier. */
  upgrade?: boolean;
}

export type Bone = 'gnawed' | 'preserved' | 'ancient' | 'altered';

/** Forgemark strength (Crimson / Sanguine / Sovereign Iron...) or a Bloodvial's Bloodmark. */
export type MarkTier = 'normal' | 'greater' | 'perfect' | 'blood';

/** A Forgemark or Bloodmark waiting for the Reforging Bench. It replaced a modifier and holds its slot until then. */
export interface Mark {
  side: Side;
  tier: MarkTier;
  /** Bloodmarks: the Bloodvial, which picks the Bloodforged pool. */
  vial?: string;
}

export interface ItemState {
  base: string;            // base id
  pool: string;            // ClassPool key
  ilvl: number;
  rarity: Rarity;
  mods: ItemMod[];
  /** Forgemarks and Bloodmarks not reforged yet (each takes the slot of the modifier it replaced). */
  marks?: Mark[];
  corrupted?: boolean;
  sanctified?: boolean;
  quality?: number;
  /** Catalyst quality: mod tags boosted by Omen of Catalysing Exaltation. */
  catalyst?: string[];
  /** Extra affix slots (runes, emotions...). */
  extraCaps?: { prefix: number; suffix: number };
  /** Stats no currency changes: implicits, enchants, runes, unique mods (stat id -> value). Counted by totals(). */
  fixed?: Record<string, number>;
  /** Unique item: its mods are in `fixed`, affix crafting does not apply. */
  unique?: boolean;
}

export function isJewelPool(pool: string) { return /^(Time-Lost_)?(Ruby|Emerald|Sapphire|Diamond)$/.test(pool); }
/** Flasks and charms: Normal or Magic only (one prefix, one suffix). */
export function isFlaskPool(pool: string) { return /^(Life_Flasks|Mana_Flasks|Charms)$/.test(pool); }
/** Armour pools (Rib bones, no lich omens). 1.0 split shields into Tower Shields, Crest Shields and Targes: their pools
 *  may keep the attribute keys (Shields_str...) or take the new class names, both count. */
export function isArmourPool(pool: string) {
  return /^(Body_Armours|Helmets|Gloves|Boots|Shields|Tower_Shields|Crest_Shields|Targes|Bucklers|Foci)/.test(pool);
}
/** Armour item classes, as RePoE or the clipboard name them ("Shield" before 1.0; "Tower Shields", "Targes"... after). */
export function isArmourClass(itemClass: string) { return /Body Armour|Helmet|Gloves|Boots|Shield|Targe|Buckler/.test(itemClass); }

/** Item classes the clipboard can hold that Omenry does not craft, with what to tell the player. 1.0 names from RePoE
 *  item_classes (Augment = runes, soul cores and idols; Coin = the Shadow's Prospero's Coin; Wombgifts...). */
const NOT_CRAFTED: [RegExp, string][] = [
  [/Gems?$/i, 'Gems are levelled and socketed, not crafted with currency: Omenry analyses equipment, jewels, flasks and charms.'],
  [/^(Waystones?|Tablets?|(Small |Medium |Large |Sanctified )?Relics?|Map Fragments?|Misc Map Items|Logbooks?|Expedition Logbooks?|Vault Keys?|Pinnacle Keys?|Breachstones?|Trial Coins|Inscribed Ultimatum|Socketables?|Augments?|Runes?|Soul Cores?|Idols?|Omens?|Stackable Currency|Currency|Splinters?|Coins?|Wombgifts?|Fishing Rods?|Quest Items?|Transcendent (Arm|Leg)s?|Incubators?)$/i,
    'Omenry analyses equipment, jewels, flasks and charms; this item class is not supported.'],
];

/** Time-Lost (radius) jewel mods: the game prints "Notable Passive Skills in Radius also grant 3% increased Area of
 *  Effect", the game data (RePoE 1.0.0.2.4) only the granted stat. Without the prefix the line matches the data text. */
const RADIUS_GRANT = /^(Small|Notable) Passive Skills in Radius also grant /i;
function radiusLines(pool: string, lines: string[]): string[] | undefined {
  return isJewelPool(pool) && lines.some((l) => RADIUS_GRANT.test(l)) ? lines.map((l) => l.replace(RADIUS_GRANT, '')) : undefined;
}

/**
 * A modifier the class pool does not list (the 1.0 pools come from poe2db, partial for new classes such as Traps):
 * the mod of the data with the copy's side, affix name and text. When the copy shows tier ranges they must match too,
 * so a one-hand mod is not taken for the two-hand mod of the same name.
 */
function identifyOutsidePool(game: Game, side: Side, affix: string, lines: string[], ranges: [number, number][]): string | undefined {
  const want = ranges.flat().join(',');
  const cands = Object.values(game.data.mods).filter((m) => m.side === side && m.affix === affix && game.textMatches(m.id, lines)
    && (!ranges.length || m.stats.flatMap((s) => [Math.min(s.min, s.max), Math.max(s.min, s.max)]).join(',') === want));
  return cands.length ? cands.sort((a, b) => b.level - a.level)[0].id : undefined;
}

/** Fixed stats with the local stat where it applies: everything on a weapon, defences and block on armour (a rune's
 *  "increased Critical Hit Chance" on gloves is the global stat, its "+30 to maximum Energy Shield" the local one). */
function fixedOf(game: Game, mods: ParsedItem['otherMods'], weapon: boolean, armour: boolean): Record<string, number> {
  if (weapon || !armour) return fixedStats(game, mods, weapon);
  const DEF = /armour|evasion|energy shield|block/i;
  const part = (def: boolean) => mods.map((m) => ({ ...m, lines: m.lines.filter((l) => DEF.test(l) === def) }));
  const out = fixedStats(game, part(true), true);
  for (const [k, v] of Object.entries(fixedStats(game, part(false), false))) out[k] = (out[k] ?? 0) + v;
  return out;
}

export function caps(s: ItemState): { prefix: number; suffix: number } {
  // A "rare" flask (the ideal item grade.ts builds) still has the magic cap: flasks cannot be Rare.
  const base = s.rarity === 'magic' || (s.rarity === 'rare' && isFlaskPool(s.pool)) ? 1 : s.rarity === 'rare' ? (isJewelPool(s.pool) ? 2 : 3) : 0;
  return { prefix: base + (s.extraCaps?.prefix ?? 0), suffix: base + (s.extraCaps?.suffix ?? 0) };
}
export function count(s: ItemState, side: Side) {
  return s.mods.filter((m) => m.side === side).length + (s.marks?.filter((m) => m.side === side).length ?? 0);
}
/** Anything the Reforging Bench would change: a Forgemark, a Bloodmark or an Upgrading Forgemark. */
export function hasPendingMarks(s: ItemState) { return !!s.marks?.length || s.mods.some((m) => m.upgrade); }
export function openSlots(s: ItemState) {
  const c = caps(s);
  return { prefix: c.prefix - count(s, 'prefix'), suffix: c.suffix - count(s, 'suffix') };
}

export function stateKey(s: ItemState): string {
  const ms = s.mods.map((m) => `${m.side[0]}:${m.id}${m.fractured ? '!' : ''}${m.crafted ? '*' : ''}${m.upgrade ? '^' : ''}${m.unrevealed ? `?${m.veil?.bone ?? ''}${m.veil?.lich ?? ''}` : m.desecrated ? '~' : ''}`).sort();
  const mk = s.marks?.length ? `|${s.marks.map((m) => `${m.side[0]}${m.tier}${m.vial ?? ''}`).sort().join(',')}` : '';
  return `${s.rarity}|${s.corrupted ? 'C' : ''}${s.sanctified ? 'S' : ''}|${ms.join(',')}${mk}`;
}

export function clone(s: ItemState): ItemState {
  return { ...s, mods: s.mods.map((m) => ({ ...m })), ...(s.marks ? { marks: s.marks.map((m) => ({ ...m })) } : {}) };
}

export interface ResolveResult {
  state?: ItemState;
  warnings: string[];
  unmatched: string[];
}

/** Turns a parsed Ctrl+Alt+C item into an engine state. */
export function resolveItem(game: Game, item: ParsedItem): ResolveResult {
  const warnings: string[] = [];
  const unmatched: string[] = [];
  const base = game.base(item.baseType) ?? game.findBaseInName(item.name) ?? game.findBaseInName(item.baseType);
  if (!base) {
    const why = NOT_CRAFTED.find(([re]) => re.test(item.itemClass) || (item.rarity === 'Gem' && re.source.startsWith('Gems')));
    // A base the data does not list: new in a patch the data predates (1.0 added 120+ bases), or a non-English client.
    const patch = game.data.meta.patch ? ` (patch ${game.data.meta.patch})` : '';
    return { warnings: [why?.[1] ?? `Unknown base type "${item.baseType || item.name}": not in the game data${patch} yet, or not an English client.`], unmatched };
  }
  if (!item.advanced && item.mods.length === 0 && item.rarity !== 'Normal') {
    warnings.push('Copy the item with Ctrl+Alt+C (advanced descriptions) so modifier tiers can be read.');
  }
  const rarity: Rarity = item.rarity === 'Magic' ? 'magic' : item.rarity === 'Rare' ? 'rare' : 'normal';
  if (item.rarity === 'Unique') warnings.push('Unique items cannot be crafted with affix currency.');
  const mods: ItemMod[] = [];
  const marks: Mark[] = [];
  let moved = 0, outside = 0, upgrades = 0;
  let extraCaps: { prefix: number; suffix: number } | undefined;
  for (const pm of item.mods) {
    const side = pm.kind as Side;
    // A Forgemark or Bloodmark replaced the modifier: it holds the slot until the Reforging Bench. An Upgrading
    // Forgemark stays on its modifier (read below, flagged).
    if (pm.mark && pm.mark.tier !== 'upgrade') {
      marks.push({ side: pm.mark.tier === 'blood' ? 'suffix' : side, tier: pm.mark.tier, ...(pm.mark.vial ? { vial: pm.mark.vial } : {}) });
      continue;
    }
    if (pm.mark?.tier === 'upgrade' && !pm.lines.length) { upgrades++; continue; }
    // Ancient (Potent) Liquid Contempt on a jewel: "+1 Prefix/Suffix Modifier allowed", fractured since 1.0 (notes
    // 2936). Not in the game data: one more slot on the named side, and the mod itself keeps its own slot for good.
    const allowed = pm.lines.length === 1 ? /^\+1 (Prefix|Suffix) Modifiers? allowed$/i.exec(pm.lines[0].trim()) : null;
    if (allowed && (side === 'prefix' || side === 'suffix')) {
      extraCaps ??= { prefix: 0, suffix: 0 };
      extraCaps[allowed[1].toLowerCase() as 'prefix' | 'suffix']++;
      extraCaps[side]--;
      continue;
    }
    if (pm.unrevealed) {
      mods.push({ id: VEILED, side, desecrated: true, unrevealed: true, veil: { bone: 'preserved' } });
      continue;
    }
    let lines = pm.lines;
    let id = game.identify(base.pool, side, pm.affix, lines, pm.tier, pm.ranges);
    const radius = radiusLines(base.pool, lines);
    if (radius && (!id || !game.textMatches(id, lines))) {
      const r = game.identify(base.pool, side, pm.affix, radius, pm.tier, pm.ranges);
      if (r && game.textMatches(r, radius)) { id = r; lines = radius; }
    }
    // Game data older than the game: a modifier that changed side (1.0 made the spell level mods of wands, staves and
    // foci prefixes) is still the same modifier, found by its text on the other side. Also when the affix name matched
    // a different mod of the copy's side (the new prefix may reuse an old prefix name). The copy's side is kept, as it
    // is what fills the slots.
    if (!id || !game.textMatches(id, lines)) {
      const alt = game.identify(base.pool, side === 'prefix' ? 'suffix' : 'prefix', undefined, lines, pm.tier, pm.ranges);
      if (alt) { id = alt; moved++; }
    }
    // Not in the pool (nothing, or only a same-text essence / desecrated mod under another affix name): the named mod
    // of the data.
    if (pm.affix && (!id || (game.mod(id).affix !== pm.affix && !game.inNormalPool(base.pool, id)))) {
      const out = identifyOutsidePool(game, side, pm.affix, lines, pm.ranges);
      if (out && out !== id) { id = out; outside++; }
    }
    if (!id) { unmatched.push(`${pm.affix ?? ''} ${pm.lines.join(' / ')}`.trim()); continue; }
    mods.push({
      id, side, values: orderValues(game.mod(id), lines, pm.values),
      ...(pm.fractured ? { fractured: true } : {}),
      ...(pm.desecrated ? { desecrated: true } : {}),
      ...(pm.crafted || (game.isEssenceMod(base.pool, id) && !game.inNormalPool(base.pool, id)) ? { crafted: true } : {}),
      ...(pm.mark?.tier === 'upgrade' ? { upgrade: true } : {}),
    });
  }
  if (upgrades) warnings.push(`${upgrades} Upgrading Forgemark(s) not tied to a modifier in the copy; the reforge odds ignore them.`);
  if (marks.length) warnings.push(`${marks.length} Forgemark/Bloodmark(s) wait for the Reforging Bench: each becomes a random fractured modifier there.`);
  if (unmatched.length) warnings.push(`${unmatched.length} modifier(s) not recognised; odds ignore them.`);
  if (moved) warnings.push(`${moved} modifier(s) changed side since the game data was built; odds may be off until Omenry updates.`);
  if (outside) warnings.push(`${outside} modifier(s) are not in Omenry's modifier pool for this base yet; odds may be off until Omenry updates.`);
  if (isFlaskPool(base.pool) && item.rarity !== 'Unique') warnings.push('Flask and charm modifier weights are not published: odds treat every modifier as equally likely.');
  const p = base.props;
  const weapon = !!p?.physMax || /Wand|Staff|Sceptre/.test(base.itemClass);
  const armour = !weapon && (!!(p?.armour || p?.evasion || p?.es) || /Focus|Shield|Targe|Buckler/.test(base.itemClass));
  const fixed = fixedOf(game, item.otherMods, weapon, armour);
  return {
    state: {
      base: base.id, pool: base.pool, ilvl: item.ilvl || 1, rarity, mods,
      corrupted: item.corrupted || undefined, sanctified: item.sanctified || undefined, quality: item.quality || undefined,
      catalyst: item.qualityTags.length ? item.qualityTags : undefined,
      ...(Object.keys(fixed).length ? { fixed } : {}), ...(item.rarity === 'Unique' ? { unique: true } : {}),
      ...(extraCaps ? { extraCaps } : {}), ...(marks.length ? { marks } : {}),
    },
    warnings, unmatched,
  };
}
