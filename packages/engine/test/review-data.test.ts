// Integrity of packages/data/dist/game-data.json (PoE2 1.0, built by packages/data/src/build.ts from RePoE + poe2db).
// OMENRY_GAME_DATA=<path> checks another build (e.g. one written with OMENRY_DATA_OUT) instead of dist/.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameData, ModDef } from '../src/data-types.ts';
import { spawnable } from '../src/pool.ts';
import { Game } from '../src/game.ts';

const path = process.env.OMENRY_GAME_DATA || fileURLToPath(new URL('../../data/dist/game-data.json', import.meta.url));
const data: GameData = JSON.parse(readFileSync(path, 'utf8'));
const pools = Object.values(data.pools);
const mod = (id: string): ModDef => data.mods[id];
const basesOf = (key: string) => data.bases.filter((b) => b.pool === key);
const buckets = ['normal', 'desecrated', 'otherworldly', 'corrupted'] as const;
const reversedRange = /\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g;

describe('references', () => {
  it('every pool entry and essence names a mod that exists', () => {
    const missing: string[] = [];
    for (const p of pools) {
      for (const b of buckets) for (const e of p[b]) if (!mod(e.mod)) missing.push(`${p.key} ${b} ${e.mod}`);
      for (const e of p.essences) if (!mod(e.mod)) missing.push(`${p.key} essence ${e.essence} ${e.mod}`);
    }
    for (const e of data.essences) for (const [k, id] of Object.entries(e.mods)) {
      if (!mod(id)) missing.push(`essence ${e.name} ${k} ${id}`);
      if (!data.pools[k]) missing.push(`essence ${e.name} names unknown pool ${k}`);
    }
    expect(missing).toEqual([]);
  });

  it('every base points at a pool, every pool has bases and lists them', () => {
    expect(data.bases.filter((b) => !data.pools[b.pool]).map((b) => b.name)).toEqual([]);
    for (const p of pools) {
      const bs = basesOf(p.key);
      expect(bs.length, p.key).toBeGreaterThan(0);
      expect(new Set(p.bases), p.key).toEqual(new Set(bs.map((b) => b.name)));
    }
    expect(new Set(data.bases.map((b) => b.id)).size).toBe(data.bases.length);
  });

  it('no mod is listed twice in a bucket, and no mod is shipped unused', () => {
    const used = new Set<string>();
    for (const p of pools) {
      for (const b of buckets) {
        const ids = p[b].map((e) => e.mod);
        expect(new Set(ids).size, `${p.key} ${b}`).toBe(ids.length);
        ids.forEach((id) => used.add(id));
      }
      p.essences.forEach((e) => used.add(e.mod));
      p.bloodforged?.forEach((e) => used.add(e.mod));
    }
    expect(Object.keys(data.mods).filter((id) => !used.has(id))).toEqual([]);
  });

  it('the game loads the data', () => {
    const g = new Game(data);
    for (const p of pools) for (const e of p.normal) expect(g.tier(p.key, e.mod)?.tier, `${p.key} ${e.mod}`).toBeGreaterThan(0);
  });
});

describe('pools', () => {
  it('normal pools hold prefixes and suffixes of the right mod domain, with positive weights', () => {
    const bad: string[] = [];
    for (const p of pools) {
      const domain = /^(Time-Lost_)?(Ruby|Emerald|Sapphire|Diamond)$/.test(p.key) ? 'misc' : /Flasks|Charms/.test(p.key) ? 'flask' : 'item';
      for (const e of p.normal) {
        const m = mod(e.mod);
        if (m.side !== 'prefix' && m.side !== 'suffix') bad.push(`${p.key} ${e.mod} side ${m.side}`);
        if (m.domain !== domain) bad.push(`${p.key} ${e.mod} domain ${m.domain}`);
        if (!(e.w > 0)) bad.push(`${p.key} ${e.mod} weight ${e.w}`);
        if (e.known && e.w <= 1) bad.push(`${p.key} ${e.mod} known weight ${e.w} (poe2db 1 = unknown)`);
        if (!m.text) bad.push(`${p.key} ${e.mod} has no text`);
      }
      if (!p.normal.some((e) => mod(e.mod).side === 'prefix') || !p.normal.some((e) => mod(e.mod).side === 'suffix')) bad.push(`${p.key} lacks a side`);
      for (const e of p.corrupted) if (mod(e.mod).side !== 'corrupted') bad.push(`${p.key} corrupted ${e.mod} side ${mod(e.mod).side}`);
    }
    expect(bad).toEqual([]);
  });

  it('every normal mod can roll on at least one base of its pool (possibly once another mod added its tags)', () => {
    const bad: string[] = [];
    for (const p of pools) {
      const tagSets = basesOf(p.key).map((b) => new Set(b.tags));
      const adds = p.normal.map((e) => mod(e.mod).addsTags).filter((a) => a.length);
      const variants = [...tagSets, ...tagSets.flatMap((t) => adds.map((a) => new Set([...t, ...a])))];
      for (const e of p.normal) if (!variants.some((t) => spawnable(mod(e.mod).spawn, t))) bad.push(`${p.key} ${e.mod}`);
    }
    expect(bad).toEqual([]);
  });

  it('tiers: one level per step of each ladder, so "Tier N" is well defined', () => {
    const bad: string[] = [];
    for (const p of pools) {
      const ladders = new Map<string, number[]>();
      for (const e of p.normal) {
        const k = Game.ladderKey(mod(e.mod));
        ladders.set(k, [...(ladders.get(k) ?? []), mod(e.mod).level]);
      }
      for (const [k, lv] of ladders) if (new Set(lv).size !== lv.length) bad.push(`${p.key} ${k} ${lv.join(',')}`);
    }
    expect(bad).toEqual([]);
  });

  it('every equipment class of 1.0 has a pool', () => {
    const classes = new Set(pools.map((p) => p.itemClass));
    for (const c of ['Amulet', 'Ring', 'Belt', 'Body Armour', 'Helmet', 'Gloves', 'Boots', 'Buckler', 'TowerShield', 'CrestShield',
      'Targe', 'Focus', 'Quiver', 'Wand', 'Sceptre', 'Staff', 'Bow', 'Crossbow', 'Warstaff', 'Spear', 'Talisman', 'TrapTool',
      'Claw', 'Dagger', 'Flail', 'One Hand Mace', 'Two Hand Mace', 'One Hand Axe', 'Two Hand Axe', 'One Hand Sword',
      'Two Hand Sword', 'Jewel', 'LifeFlask', 'ManaFlask', 'UtilityFlask']) expect(classes.has(c), c).toBe(true);
    for (const k of ['Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost_Ruby', 'Time-Lost_Emerald', 'Time-Lost_Sapphire', 'Time-Lost_Diamond'])
      expect(data.pools[k]?.normal.length, k).toBeGreaterThan(20);
  });

  it('Traps are weapons: physical damage, attack speed and crit roll, not only the trap mods', () => {
    const types = new Set(data.pools.Traps.normal.map((e) => mod(e.mod).type));
    for (const t of ['LocalPhysicalDamagePercent', 'LocalIncreasedAttackSpeed', 'LocalCriticalStrikeChance', 'LocalFireDamage', 'TrapGlobalLimit'])
      expect(types.has(t), t).toBe(true);
    expect(data.pools.Traps.normal.length).toBeGreaterThan(100);
  });

  it('the three 1.0 shield classes and the str/dex/int helmets, gloves and boots have pools', () => {
    for (const k of ['Tower_Shields', 'Crest_Shields', 'Targes']) {
      const p = data.pools[k];
      expect(p, k).toBeDefined();
      expect(p.normal.some((e) => mod(e.mod).type === 'LocalIncreasedBlockPercentage'), k).toBe(true);
      expect(p.normal.some((e) => mod(e.mod).type === 'IncreasedLife'), k).toBe(true);
      expect(p.essences.some((e) => e.essence === 'Essence of Hysteria'), k).toBe(true);
      expect(p.corrupted.length, k).toBeGreaterThan(0);
    }
    for (const n of ['Grand Visage', 'Grand Manchettes', 'Grand Cuisses']) expect(data.bases.some((b) => b.name === n), n).toBe(true);
  });

  it('jewel and breach pools keep their distinct mods (poe2db rows with one family and level are told apart)', () => {
    for (const k of ['Ruby', 'Emerald', 'Sapphire', 'Diamond']) expect(data.pools[k].desecrated.length, k).toBeGreaterThanOrEqual(25);
    for (const k of ['Time-Lost_Ruby', 'Time-Lost_Diamond']) expect(data.pools[k].desecrated.length, k).toBeGreaterThanOrEqual(10);
    const hybrid = data.pools.Body_Armours_str_dex_int.normal.map((e) => e.mod);
    for (const id of ['LocalBaseArmourAndEvasionRating1', 'LocalBaseEvasionRatingAndEnergyShield1', 'LocalBaseArmourAndEnergyShield1']) expect(hybrid, id).toContain(id);
    expect(data.pools.Rings.otherworldly.every((e) => mod(e.mod).domain === 'desecrated')).toBe(true);
    expect(data.pools.Boots_str.corrupted.map((e) => e.mod)).not.toContain('CorruptionJewelLightningResist1');
  });
});

describe('essences', () => {
  it('names and tiers match 1.0', () => {
    const names = data.essences.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const e of data.essences) {
      const want = /Alloy/.test(e.name) ? 'alloy' : /^Lesser /.test(e.name) ? 'lesser' : /^Greater /.test(e.name) ? 'greater'
        : /^Perfect /.test(e.name) ? 'perfect' : /^Essence of (Hysteria|the Abyss|the Breach|Insanity|Delirium|Horror)$/.test(e.name) ? 'corrupted' : 'normal';
      expect(e.tier, e.name).toBe(want);
    }
    for (const n of ['Essence of the Body', 'Perfect Essence of Command', 'Essence of the Breach', 'The Runefather\'s Alloy']) expect(names, n).toContain(n);
  });

  it('perfect flag matches the tier, the pool list matches the essence list', () => {
    const tier = new Map(data.essences.map((e) => [e.name, e.tier]));
    for (const p of pools) for (const e of p.essences) {
      expect(tier.has(e.essence), e.essence).toBe(true);
      // "perfect" = used on a Rare, removing a modifier: Perfect, corrupted-only essences and alloys.
      expect(e.perfect, `${p.key} ${e.essence}`).toBe(['perfect', 'corrupted', 'alloy'].includes(tier.get(e.essence)!));
      expect(['prefix', 'suffix']).toContain(mod(e.mod).side);
    }
  });

  it('Essence of the Breach is the level 72 jewellery quality mod', () => {
    const e = data.essences.find((x) => x.name === 'Essence of the Breach')!;
    expect(Object.keys(e.mods).sort()).toEqual(['Amulets', 'Rings']);
    expect(mod(e.mods.Amulets).level).toBe(72);
  });
});

describe('text and meta', () => {
  it('mod texts read low-high, like the game', () => {
    const bad = Object.values(data.mods).filter((m) => [...m.text.matchAll(reversedRange)].some((x) => Number(x[1]) > Number(x[2])));
    expect(bad.map((m) => `${m.id} ${m.text}`)).toEqual([]);
  });

  it('records a 1.x patch and its sources', () => {
    expect(data.meta.patch).toMatch(/^1\./);
    expect(data.meta.sources.length).toBeGreaterThanOrEqual(2);
  });
});
