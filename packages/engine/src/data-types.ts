// Shape of game-data.json (built by packages/data). Shared by the data builder and the engine.

export type Side = 'prefix' | 'suffix';

export interface StatRange { id: string; min: number; max: number }

export interface ModDef {
  id: string;                 // RePoE / game mod id, e.g. "IncreasedLife7"
  affix: string;              // affix name shown in game, e.g. "Virile", "of the Brute"
  side: Side | 'corrupted';
  families: string[];         // exclusion groups: one mod per family on an item
  type: string;               // tier ladder id (ModType)
  level: number;              // modifier level (= required item level for the tier)
  tags: string[];             // mod tags (life, fire, attack...), drive Homogenising/Catalysing
  addsTags: string[];         // item tags this mod adds (gates later spawns)
  spawn: [string, number][];  // ordered spawn tag gate (first match wins), 0/1
  stats: StatRange[];
  text: string;               // template with ranges, e.g. "+(5-8) to Strength"
  domain: string;             // item | misc (jewels) | desecrated
  lich?: 'ulaman' | 'amanamu' | 'kurgal';
}

export interface PoolEntry {
  mod: string;   // ModDef id
  w: number;     // spawn weight (community estimate). Fallback value when known=false.
  known: boolean;
}

export interface ClassPool {
  key: string;            // poe2db page key, e.g. "Body_Armours_str_int", "Rings", "Sapphire"
  label: string;
  itemClass: string;      // RePoE item class
  bases: string[];        // base names using this pool
  normal: PoolEntry[];    // regular prefixes + suffixes
  desecrated: PoolEntry[];// desecrated-exclusive mods (Well of Souls), weights unknown
  otherworldly: PoolEntry[]; // breach "otherworldly" mods (Altered Collarbone)
  corrupted: PoolEntry[]; // corruption implicits (Vaal)
  essences: { essence: string; mod: string; perfect: boolean }[];
  /** 1.0 Reforging: the Bloodforged "of Blood" suffixes a Bloodvial's Bloodmark can become on this class (RePoE domain
   *  "conquerors"), with the vial that gives each. A mod can come from two vials (Unleash: Rithva and Sevira). */
  bloodforged?: { mod: string; vial: string }[];
  weightCoverage?: number;
}

export interface BaseDef {
  id: string;
  name: string;
  itemClass: string;
  pool: string;           // ClassPool key
  tags: string[];
  implicits: string[];
  dropLevel: number;
  reqLevel: number;
  /** Base numbers: physMin/physMax/aps/crit (weapons), armour/evasion/es (armour), recovery, charges and duration
   *  in seconds (flasks and charms). */
  props?: {
    physMin?: number; physMax?: number; aps?: number; crit?: number; reload?: number; armour?: number; evasion?: number; es?: number; moveSpeed?: number;
    lifePerUse?: number; manaPerUse?: number; charges?: number; chargesPerUse?: number; duration?: number;
  };
}

export interface EssenceDef {
  name: string;
  tier: 'lesser' | 'normal' | 'greater' | 'perfect' | 'corrupted' | 'alloy';
  mods: Record<string, string>; // pool key -> mod id
}

export interface GameData {
  meta: { built: string; sources: string[]; notes?: string; patch?: string };
  mods: Record<string, ModDef>;
  pools: Record<string, ClassPool>;
  bases: BaseDef[];
  essences: EssenceDef[];
}
