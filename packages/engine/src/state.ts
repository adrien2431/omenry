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
}

export type Bone = 'gnawed' | 'preserved' | 'ancient' | 'altered';

export interface ItemState {
  base: string;            // base id
  pool: string;            // ClassPool key
  ilvl: number;
  rarity: Rarity;
  mods: ItemMod[];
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
/** Shadow's trap weapons: RePoE says "TrapTool", the game copies "Traps". */
export function isTrapClass(itemClass: string) { return /^Trap/i.test(itemClass); }

/** Item classes the clipboard can hold that Omenry does not craft, with what to tell the player. */
const NOT_CRAFTED: [RegExp, string][] = [
  [/Gems?$/i, 'Gems are levelled and socketed, not crafted with currency: Omenry analyses equipment, jewels, flasks and charms.'],
  [/^(Waystones?|Tablets?|Relics?|Map Fragments?|Logbooks?|Expedition Logbooks?|Vault Keys?|Pinnacle Keys?|Trial Coins|Inscribed Ultimatum|Socketables?|Omen|Stackable Currency|Splinters?)$/i,
    'Omenry analyses equipment, jewels, flasks and charms; this item class is not supported.'],
];

export function caps(s: ItemState): { prefix: number; suffix: number } {
  // A "rare" flask (the ideal item grade.ts builds) still has the magic cap: flasks cannot be Rare.
  const base = s.rarity === 'magic' || (s.rarity === 'rare' && isFlaskPool(s.pool)) ? 1 : s.rarity === 'rare' ? (isJewelPool(s.pool) ? 2 : 3) : 0;
  return { prefix: base + (s.extraCaps?.prefix ?? 0), suffix: base + (s.extraCaps?.suffix ?? 0) };
}
export function count(s: ItemState, side: Side) { return s.mods.filter((m) => m.side === side).length; }
export function openSlots(s: ItemState) {
  const c = caps(s);
  return { prefix: c.prefix - count(s, 'prefix'), suffix: c.suffix - count(s, 'suffix') };
}

export function stateKey(s: ItemState): string {
  const ms = s.mods.map((m) => `${m.side[0]}:${m.id}${m.fractured ? '!' : ''}${m.crafted ? '*' : ''}${m.unrevealed ? `?${m.veil?.bone ?? ''}${m.veil?.lich ?? ''}` : m.desecrated ? '~' : ''}`).sort();
  return `${s.rarity}|${s.corrupted ? 'C' : ''}${s.sanctified ? 'S' : ''}|${ms.join(',')}`;
}

export function clone(s: ItemState): ItemState {
  return { ...s, mods: s.mods.map((m) => ({ ...m })) };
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
  let moved = 0;
  for (const pm of item.mods) {
    const side = pm.kind as Side;
    if (pm.unrevealed) {
      mods.push({ id: VEILED, side, desecrated: true, unrevealed: true, veil: { bone: 'preserved' } });
      continue;
    }
    let id = game.identify(base.pool, side, pm.affix, pm.lines, pm.tier, pm.ranges);
    // Game data older than the game: a modifier that changed side (1.0 made the spell level mods of wands, staves and
    // foci prefixes) is still the same modifier, found by its text on the other side. Also when the affix name matched
    // a different mod of the copy's side (the new prefix may reuse an old prefix name). The copy's side is kept, as it
    // is what fills the slots.
    if (!id || !game.textMatches(id, pm.lines)) {
      const alt = game.identify(base.pool, side === 'prefix' ? 'suffix' : 'prefix', undefined, pm.lines, pm.tier, pm.ranges);
      if (alt) { id = alt; moved++; }
    }
    if (!id) { unmatched.push(`${pm.affix ?? ''} ${pm.lines.join(' / ')}`.trim()); continue; }
    mods.push({
      id, side, values: orderValues(game.mod(id), pm.lines, pm.values),
      ...(pm.fractured ? { fractured: true } : {}),
      ...(pm.desecrated ? { desecrated: true } : {}),
      ...(pm.crafted || (game.isEssenceMod(base.pool, id) && !game.inNormalPool(base.pool, id)) ? { crafted: true } : {}),
    });
  }
  if (unmatched.length) warnings.push(`${unmatched.length} modifier(s) not recognised; odds ignore them.`);
  if (moved) warnings.push(`${moved} modifier(s) changed side since the game data was built; odds may be off until Omenry updates.`);
  if (isFlaskPool(base.pool) && item.rarity !== 'Unique') warnings.push('Flask and charm modifier weights are not published: odds treat every modifier as equally likely.');
  const p = base.props;
  const local = !!(p?.physMax || p?.armour || p?.evasion || p?.es) || /Wand|Staff|Sceptre|Focus/.test(base.itemClass);
  const fixed = fixedStats(game, item.otherMods, local);
  return {
    state: {
      base: base.id, pool: base.pool, ilvl: item.ilvl || 1, rarity, mods,
      corrupted: item.corrupted || undefined, sanctified: item.sanctified || undefined, quality: item.quality || undefined,
      catalyst: item.qualityTags.length ? item.qualityTags : undefined,
      ...(Object.keys(fixed).length ? { fixed } : {}), ...(item.rarity === 'Unique' ? { unique: true } : {}),
    },
    warnings, unmatched,
  };
}
