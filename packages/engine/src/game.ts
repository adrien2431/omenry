// Indexed view over game-data.json.
import type { GameData, ModDef, ClassPool, BaseDef, Side } from './data-types.ts';
import { templateOf } from './parser.ts';

export class Game {
  readonly data: GameData;
  private basesByName = new Map<string, BaseDef>();
  private basesById = new Map<string, BaseDef>();
  private ladderCache = new Map<string, Map<string, { tier: number; of: number; key: string }>>();
  private essenceModSet = new Map<string, Set<string>>();
  private sortedBaseNames: string[];
  private normalSets = new Map<string, Set<string>>();

  constructor(data: GameData) {
    this.data = data;
    for (const b of data.bases) {
      if (!this.basesByName.has(b.name)) this.basesByName.set(b.name, b);
      this.basesById.set(b.id, b);
    }
    this.sortedBaseNames = [...this.basesByName.keys()].sort((a, b) => b.length - a.length);
    for (const p of Object.values(data.pools)) this.essenceModSet.set(p.key, new Set(p.essences.map((e) => e.mod)));
  }

  mod(id: string): ModDef {
    const m = this.data.mods[id];
    if (!m) throw new Error(`unknown mod ${id}`);
    return m;
  }
  hasMod(id: string) { return id in this.data.mods; }
  pool(key: string): ClassPool {
    const p = this.data.pools[key];
    if (!p) throw new Error(`unknown pool ${key}`);
    return p;
  }
  base(idOrName: string): BaseDef | undefined {
    return this.basesById.get(idOrName) ?? this.basesByName.get(idOrName);
  }
  /** Finds the base type inside a magic item name ("Crackling Temple Maul of the Brute"). */
  findBaseInName(name: string): BaseDef | undefined {
    for (const n of this.sortedBaseNames) if (name.includes(n)) return this.basesByName.get(n);
    return undefined;
  }
  inNormalPool(poolKey: string, modId: string) {
    let set = this.normalSets.get(poolKey);
    if (!set) { set = new Set(this.pool(poolKey).normal.map((e) => e.mod)); this.normalSets.set(poolKey, set); }
    return set.has(modId);
  }
  isEssenceMod(poolKey: string, modId: string) { return this.essenceModSet.get(poolKey)?.has(modId) ?? false; }
  /** Bloodforged mods a Bloodvial gives on this class (all vials without `vial`). */
  bloodforged(poolKey: string, vial?: string): ModDef[] {
    const p = this.data.pools[poolKey];
    const ids = new Set((p?.bloodforged ?? []).filter((e) => !vial || e.vial === vial).map((e) => e.mod));
    return [...ids].map((id) => this.mod(id));
  }
  /** The Bloodvials whose Bloodmark can become this mod on this class. */
  vialsOf(poolKey: string, modId: string): string[] {
    return (this.data.pools[poolKey]?.bloodforged ?? []).filter((e) => e.mod === modId).map((e) => e.vial);
  }

  /** Ladder key: one tier ladder per (side, family set, mod type) inside a pool. The type matters: on wands the fire,
   *  cold, lightning, chaos and plain "+# to Level of all Spell Skills" mods share one family (one per item) but are
   *  separate tier ladders in game, as are bleed / poison / burn duration and others (44 such families in 0.5). */
  static ladderKey(m: ModDef) { return `${m.side}|${[...m.families].sort().join('+')}|${m.type}`; }

  /** Tier of a mod inside its ladder for this pool (1 = best), like the game's "(Tier: N)". */
  tier(poolKey: string, modId: string): { tier: number; of: number; key: string } | undefined {
    let cache = this.ladderCache.get(poolKey);
    if (!cache) {
      cache = new Map();
      const groups = new Map<string, ModDef[]>();
      for (const e of this.pool(poolKey).normal) {
        const m = this.mod(e.mod);
        const k = Game.ladderKey(m);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(m);
      }
      for (const [k, ms] of groups) {
        ms.sort((a, b) => b.level - a.level);
        ms.forEach((m, i) => cache!.set(m.id, { tier: i + 1, of: ms.length, key: k }));
      }
      this.ladderCache.set(poolKey, cache);
    }
    return cache.get(modId);
  }

  /** All normal-pool mods of a ladder, best first. */
  ladder(poolKey: string, key: string): ModDef[] {
    return this.pool(poolKey).normal.map((e) => this.mod(e.mod)).filter((m) => Game.ladderKey(m) === key)
      .sort((a, b) => b.level - a.level);
  }

  weightOf(poolKey: string, modId: string): number {
    return this.pool(poolKey).normal.find((e) => e.mod === modId)?.w ?? 0;
  }

  /** Do the copied stat lines read as this mod's text (numbers aside)? */
  textMatches(id: string, lines: string[]): boolean {
    return this.mod(id).text.split('\n').map(modTemplate).sort().join('|') === lines.map(templateOf).sort().join('|');
  }

  /** Identify a parsed mod inside the pool (normal, desecrated, otherworldly, essence). */
  identify(poolKey: string, side: Side, affix: string | undefined, lines: string[], tier?: number, ranges?: [number, number][]): string | undefined {
    const p = this.pool(poolKey);
    const ids = new Set<string>([
      ...p.normal.map((e) => e.mod), ...p.desecrated.map((e) => e.mod), ...p.otherworldly.map((e) => e.mod), ...p.essences.map((e) => e.mod),
      ...(p.bloodforged ?? []).map((e) => e.mod),
    ]);
    let cands = [...ids].map((id) => this.mod(id)).filter((m) => m.side === side);
    const byText = (ms: ModDef[]) => ms.filter((m) => this.textMatches(m.id, lines));
    if (affix) {
      const named = cands.filter((m) => m.affix === affix);
      if (named.length === 1) return named[0].id;
      if (named.length > 1) {
        const t = byText(named);
        cands = t.length ? t : named;
      } else cands = byText(cands);
    } else cands = byText(cands);
    // The copied ranges first: the game's tier number can count a different ladder than the data's (1.0 traps roll
    // the bow attack speed ladder), an exact range cannot.
    if (cands.length > 1 && ranges?.length) {
      const want = ranges.flat().join(',');
      const r = cands.filter((m) => m.stats.flatMap((s) => [Math.min(s.min, s.max), Math.max(s.min, s.max)]).join(',') === want);
      if (r.length) cands = r;
    }
    if (cands.length > 1 && tier) {
      const t = cands.filter((m) => this.tier(poolKey, m.id)?.tier === tier);
      if (t.length) cands = t;
    }
    return cands[0]?.id;
  }
}

/** "+(5-8) to Strength" -> "# to strength"; matches templateOf() on clipboard lines. */
export function modTemplate(text: string): string {
  return text.replace(/\(-?[\d.]+-+-?[\d.]+\)/g, '#').replace(/[+-]?\d+(?:\.\d+)?/g, '#').replace(/\+#/g, '#')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

const scaleCache = new WeakMap<ModDef, number[]>();
/** Per stat: stat units per number shown in the text. Mostly 1; 60 for "Life Regeneration per second" stored per minute,
 *  100 for permyriad leech... Rolled values copied from the game are text numbers, so they go through this. */
export function textScales(m: ModDef): number[] {
  let r = scaleCache.get(m);
  if (r) return r;
  const shown = [...m.text.matchAll(/\((-?[\d.]+)-+(-?[\d.]+)\)|[+-]?\d+(?:\.\d+)?/g)]
    .map((x) => x[1] !== undefined ? Math.max(Math.abs(Number(x[1])), Math.abs(Number(x[2]))) : Math.abs(Number(x[0])));
  r = m.stats.map((st, i) => {
    const big = Math.max(Math.abs(st.min), Math.abs(st.max));
    if (shown.length !== m.stats.length || !shown[i] || !big) return 1;
    const k = big / shown[i];
    // The shown range is rounded ("0.62 charges per second" for 37 per minute): snap to the real unit when close.
    return [1, 10, 60, 100, 1000].find((u) => Math.abs(k / u - 1) < 0.03) ?? k;
  });
  scaleCache.set(m, r);
  return r;
}
